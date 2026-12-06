'use strict';

// Reminder engine. Pure, testable core + cron wiring.
//
// Rules (P0):
//  - day-before reminder at 09:00 MYT the previous day (configurable)
//  - day-of reminder N hours before the appointment (default 3, configurable)
//  - send only if: opted in (remind_day_before/day_of), consent given,
//    not opted out, status CONFIRMED, not already sent
//  - idempotent: sent flags in DB prevent double sends
//  - overdue after downtime: send only if the appointment is still in the future

const { dayBeforeDueIso, dayOfDueIso, isDue, utcIsoToMyt } = require('./timeutil');
const { render } = require('./templates');

// Compute which reminders are due for one appointment row at time nowMs.
// Pure function; no I/O. Returns [{ kind, message, channels }] where channels
// lists which channels still need sending: ['wa', 'email'] (email only when
// the patient has an address). A channel drops out once its per-channel flag
// is set, so e.g. after the email fires automatically the WhatsApp reminder
// stays in the staff "To remind" list until staff tap it.
function computeDueReminders(appointment, opts) {
  const out = [];
  const now = opts.nowMs;
  const t = require('./timeutil');
  const { date, time } = utcIsoToMyt(appointment.starts_at) || {};

  const common = {
    name: appointment.name,
    clinic: opts.clinicName,
    address: opts.clinicAddress,
    service: appointment.service,
    date: t.formatMytDate(appointment.starts_at, opts.lang || 'ms'),
    time,
    day: null,
  };

  const pendingChannels = (kind) => {
    const channels = [];
    if (!appointment[`wa_${kind}_sent_at`]) channels.push('wa');
    if (appointment.email && !appointment[`email_${kind}_sent_at`]) channels.push('email');
    return channels;
  };

  if (appointment.remind_day_before) {
    const channels = pendingChannels('day_before');
    if (channels.length) {
      const due = dayBeforeDueIso(appointment.starts_at, opts.dayBeforeClockTime);
      if (isDue(due, now)) {
        out.push({
          kind: 'day_before',
          template: 'reminder_day_before',
          channels,
          message: render(opts.templates.reminder_day_before[opts.lang || 'ms'], common),
        });
      }
    }
  }

  if (appointment.remind_day_of) {
    const channels = pendingChannels('day_of');
    if (channels.length) {
      const due = dayOfDueIso(appointment.starts_at, opts.dayOfHoursBefore);
      if (isDue(due, now)) {
        out.push({
          kind: 'day_of',
          template: 'reminder_day_of',
          channels,
          message: render(opts.templates.reminder_day_of[opts.lang || 'ms'], common),
        });
      }
    }
  }

  return out;
}

// Run one scheduler pass over all candidates. Returns a summary.
// Per-row isolation: one bad appointment row can never break the whole pass.
// Channels are independent: email sends here automatically; WhatsApp in
// click mode is queued for staff (its flag only sets when staff act).
// `reasonCounts` aggregates why due items were NOT sent (no personal data):
// awaiting_staff_click / no_email / already_sent / not_due / provider_error.
async function runPass(db, sender, opts) {
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const candidates = await db.listCandidates(nowIso);
  const sent = [];
  const skipped = [];
  const reasonCounts = {};

  const bump = (reason) => { reasonCounts[reason] = (reasonCounts[reason] || 0) + 1; };

  for (const appt of candidates) {
    try {
      // Overdue guard: only send if the appointment is still in the future.
      if (new Date(appt.starts_at).getTime() <= nowMs) {
        skipped.push({ id: appt.id, reason: 'appointment_in_past' });
        bump('appointment_in_past');
        continue;
      }
      const dues = computeDueReminders(appt, opts);
      if (dues.length === 0) {
        // Candidate with nothing pending: all channel flags set (e.g.
        // WhatsApp sent + email sent) — expected, logged for visibility.
        bump('all_channels_done');
      }
      for (const d of dues) {
        // EMAIL channel: automatic. Idempotency: re-check flag before marking.
        if (d.channels.includes('email') && opts.emailSender && appt.email) {
          const fresh = await db.getAppointment(appt.id);
          if (!db.reminderSentAt(fresh, d.kind, 'email')) {
            const em = await opts.emailSender.send({
              patientId: appt.patient_id,
              to: appt.email,
              subject: 'Peringatan temujanji — ' + (opts.clinicName || 'Klinik'),
              text: d.message,
            });
            if (em.ok) {
              await db.markReminderSent(appt.id, d.kind, 'email');
              sent.push({ id: appt.id, kind: d.kind, channel: 'email', mode: em.mode });
            } else {
              skipped.push({ id: appt.id, kind: d.kind, channel: 'email', reason: em.error });
              bump('provider_error');
            }
          } else {
            skipped.push({ id: appt.id, kind: d.kind, channel: 'email', reason: 'already_sent' });
            bump('already_sent');
          }
        }

        // WHATSAPP channel: dryrun logs it and marks the WA flag; click mode
        // only queues it for staff (the pending list / "Tanda dihantar"
        // button sets the flag). cloudapi sends directly.
        if (d.channels.includes('wa')) {
          const fresh = await db.getAppointment(appt.id);
          if (db.reminderSentAt(fresh, d.kind, 'wa')) {
            skipped.push({ id: appt.id, kind: d.kind, channel: 'wa', reason: 'already_sent' });
            bump('already_sent');
            continue;
          }
          if (sender.mode === 'click') {
            // Queued for staff: log the queue event; the flag is NOT set —
            // the item stays in "Peringatan perlu dihantar" until staff act.
            await db.logMessage({
              appointment_id: appt.id,
              patient_id: appt.patient_id,
              template: d.template,
              mode: 'click',
              status: 'queued_for_click',
            });
            sent.push({ id: appt.id, kind: d.kind, channel: 'wa', mode: 'click', queued: true });
            bump('awaiting_staff_click');
          } else {
            const result = await sender.send({
              appointmentId: appt.id,
              patientId: appt.patient_id,
              phone: appt.phone,
              message: d.message,
              template: d.template,
            });
            if (result.ok) {
              await db.markReminderSent(appt.id, d.kind, 'wa');
              sent.push({ id: appt.id, kind: d.kind, channel: 'wa', mode: result.mode });
            } else {
              await db.logMessage({
                appointment_id: appt.id,
                patient_id: appt.patient_id,
                template: d.template,
                mode: sender.mode,
                status: 'error',
                error: result.error,
              });
              skipped.push({ id: appt.id, kind: d.kind, channel: 'wa', reason: result.error });
              bump('provider_error');
            }
          }
        }
      }
    } catch (rowErr) {
      console.error(`[scheduler] appointment ${appt?.id} failed, continuing:`, rowErr.message);
      skipped.push({ id: appt?.id, reason: 'row_error: ' + rowErr.message });
      bump('row_error');
    }
  }

  return { candidates: candidates.length, sentCount: sent.length, sent, skipped, reasonCounts };
}

// In-process pass lock: boot catch-up, cron ticks, and the external webhook
// can all fire within seconds of each other (every cold wake triggers the
// boot pass AND the webhook request that caused the wake). Without a lock,
// concurrent passes can both pass the "not sent" check before either marks
// it — duplicate emails on many wakes. WEB_CONCURRENCY=1 means one process,
// so a module-level flag is sufficient. Skipped passes return null.
let _passRunning = false;

function passIsRunning() {
  return _passRunning;
}

async function runPassLocked(db, sender, opts) {
  if (_passRunning) return null;
  _passRunning = true;
  try {
    const result = await runPass(db, sender, opts);
    // Reason counts make "due=3 sent=0" self-explanatory in the logs —
    // e.g. all_channels_done (nothing left), awaiting_staff_click (WA queue).
    const reasons = Object.entries(result.reasonCounts || {})
      .map(([k, v]) => `${k}=${v}`).join(' ');
    console.log(`[reminders] pass ok due=${result.candidates} sent=${result.sentCount} skipped=${result.skipped.length}${reasons ? ' (' + reasons + ')' : ''}`);
    return result;
  } finally {
    _passRunning = false;
  }
}

function startScheduler(db, sender, opts) {
  const cron = require('node-cron');
  // Interval configurable via SCHEDULER_MINUTES. Default 15 so Neon free
  // tier can suspend between runs (a 5-min cron would keep it always-on).
  // Correctness is unaffected: reminders are due-time based and idempotent,
  // so a 15-min cadence just means dues fire within 15 min of their time.
  const minutes = Math.max(1, Math.min(59, Number(process.env.SCHEDULER_MINUTES || 15)));
  const expr = `*/${minutes} * * * *`;
  const task = cron.schedule(expr, () => {
    runPassLocked(db, sender, opts).catch((e) => console.error('[scheduler] pass failed:', e.message));
  });
  // Boot catch-up: run one pass immediately so reminders due while the
  // instance was asleep are sent on wake, not at the next cron tick.
  runPassLocked(db, sender, opts).catch((e) => console.error('[scheduler] boot pass failed:', e.message));
  console.log(`[scheduler] running every ${minutes} min (SCHEDULER_MINUTES) + boot catch-up pass`);
  return task;
}

module.exports = { computeDueReminders, runPass, runPassLocked, passIsRunning, startScheduler };
