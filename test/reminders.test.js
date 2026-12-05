'use strict';

// Unit tests for the reminder engine core (pure functions) using a fake
// in-memory db that implements the same interface as the real adapters.

const test = require('node:test');
const assert = require('node:assert');
const { computeDueReminders, runPass } = require('../src/reminders');

const templates = require('../config/messages.json');

function fakeOpts(overrides = {}) {
  return {
    nowMs: Date.parse('2026-12-05T01:30:00Z'), // 09:30 MYT 5 Dec
    clinicName: 'Klinik Ujian',
    clinicAddress: 'Beranang',
    templates,
    dayBeforeClockTime: '09:00',
    dayOfHoursBefore: 3,
    lang: 'ms',
    ...overrides,
  };
}

function makeAppt(overrides = {}) {
  return {
    id: 1,
    patient_id: 1,
    name: 'Pesakit Contoh',
    phone: '+601200000001',
    email: 'contoh@example.com',
    service: 'Konsultasi Am',
    status: 'CONFIRMED',
    opted_out: 0,
    whatsapp_consent: 1,
    remind_day_before: 1,
    remind_day_of: 1,
    day_before_sent_at: null,
    day_of_sent_at: null,
    wa_day_before_sent_at: null,
    wa_day_of_sent_at: null,
    email_day_before_sent_at: null,
    email_day_of_sent_at: null,
    starts_at: '2026-12-06T02:30:00.000Z', // 10:30 MYT 6 Dec
    ...overrides,
  };
}

// In-memory db implementing the interface subset the engine uses.
// Channel-aware flags like the real adapters.
function fakeDb(appointments) {
  const rows = appointments;
  const log = [];
  return {
    log: log,
    listCandidates() { return rows.filter((a) => a.status === 'CONFIRMED' && !a.opted_out && a.whatsapp_consent); },
    getAppointment(id) { return rows.find((a) => a.id === id); },
    reminderSentAt(a, kind, channel) {
      if (channel === 'wa' || channel === 'email') {
        return a[`${channel}_${kind}_sent_at`] || null;
      }
      return kind === 'day_before' ? a.day_before_sent_at : a.day_of_sent_at;
    },
    markReminderSent(id, kind, channel) {
      const a = rows.find((x) => x.id === id);
      const ch = channel === 'email' ? 'email' : 'wa';
      a[`${ch}_${kind}_sent_at`] = new Date().toISOString();
      // Combined flag when both channels done (email not needed => done).
      const waDone = !!a[`wa_${kind}_sent_at`];
      const emailDone = a.email ? !!a[`email_${kind}_sent_at`] : true;
      if (waDone && emailDone) a[`${kind}_sent_at`] = new Date().toISOString();
    },
    logMessage(m) { log.push(m); },
  };
}

function fakeSender() {
  const sends = [];
  return {
    sends,
    mode: 'dryrun',
    async send(o) { sends.push(o); return { ok: true, mode: 'dryrun' }; },
  };
}

test('both reminders due once day-of window reached (3h before start)', () => {
  const appt = makeAppt();
  // now = 2.5h before start => day_before due (09:00 MYT passed) and day_of due
  const dues = computeDueReminders(appt, fakeOpts({ nowMs: Date.parse('2026-12-06T00:00:00Z') }));
  const kinds = dues.map((d) => d.kind).sort();
  assert.deepStrictEqual(kinds, ['day_before', 'day_of']);
});

test('no reminder before due times', () => {
  const dues = computeDueReminders(makeAppt(), fakeOpts({ nowMs: Date.parse('2026-12-04T00:00:00Z') }));
  assert.strictEqual(dues.length, 0);
});

test('day-of only fires within window (3h default)', () => {
  // now = 2.5h before start: day-of due, day-before sent already (both channels)
  const appt = makeAppt({
    wa_day_before_sent_at: '2026-12-05T01:00:00.000Z',
    email_day_before_sent_at: '2026-12-05T01:00:00.000Z',
    day_before_sent_at: '2026-12-05T01:00:00.000Z',
  });
  const dues = computeDueReminders(appt, fakeOpts({ nowMs: Date.parse('2026-12-05T23:59:59Z') }));
  assert.deepStrictEqual(dues.map((d) => d.kind), ['day_of']);
});

test('no day-of reminder more than 3h ahead', () => {
  const dues = computeDueReminders(makeAppt(), fakeOpts({ nowMs: Date.parse('2026-12-05T22:00:00Z') }));
  assert.deepStrictEqual(dues.map((d) => d.kind), ['day_before']);
});

test('already-sent flags prevent re-computation (both channels done)', () => {
  const appt = makeAppt({
    wa_day_before_sent_at: '2026-12-05T01:00:00.000Z',
    email_day_before_sent_at: '2026-12-05T01:00:00.000Z',
    wa_day_of_sent_at: '2026-12-06T00:00:00.000Z',
    email_day_of_sent_at: '2026-12-06T00:00:00.000Z',
    day_before_sent_at: '2026-12-05T01:00:00.000Z',
    day_of_sent_at: '2026-12-06T00:00:00.000Z',
  });
  const dues = computeDueReminders(appt, fakeOpts());
  assert.strictEqual(dues.length, 0);
});

test('channel independence: email sent, WhatsApp still pending', () => {
  // Email fired automatically; WA flag unset -> reminder still due for WA only.
  // now = 2026-12-06T00:00:00Z: day-before due AND day-of due (within 3h).
  const appt = makeAppt({
    email_day_before_sent_at: '2026-12-05T01:05:00.000Z',
    email_day_of_sent_at: '2026-12-06T00:00:00.000Z',
  });
  const dues = computeDueReminders(appt, fakeOpts({ nowMs: Date.parse('2026-12-06T00:00:00Z') }));
  assert.strictEqual(dues.length, 2);
  for (const d of dues) {
    assert.deepStrictEqual(d.channels, ['wa']); // email done, WA pending
  }
});

test('channel independence: WhatsApp sent, email still pending', () => {
  const appt = makeAppt({
    wa_day_before_sent_at: '2026-12-05T01:05:00.000Z',
    wa_day_of_sent_at: '2026-12-06T00:00:00.000Z',
  });
  const dues = computeDueReminders(appt, fakeOpts({ nowMs: Date.parse('2026-12-06T00:00:00Z') }));
  assert.strictEqual(dues.length, 2);
  for (const d of dues) {
    assert.deepStrictEqual(d.channels, ['email']);
  }
});

test('no email channel when patient has no email address', () => {
  const dues = computeDueReminders(makeAppt({ email: null }), fakeOpts({ nowMs: Date.parse('2026-12-06T00:00:00Z') }));
  assert.strictEqual(dues.length, 2);
  for (const d of dues) {
    assert.deepStrictEqual(d.channels, ['wa']);
  }
});

test('opted-out / no-consent / cancelled rows are skipped by runPass', async () => {
  const rows = [
    makeAppt({ id: 1 }),
    makeAppt({ id: 2, opted_out: 1 }),
    makeAppt({ id: 3, whatsapp_consent: 0 }),
    makeAppt({ id: 4, status: 'CANCELLED' }),
    makeAppt({ id: 5, remind_day_before: 0, remind_day_of: 0 }),
  ];
  const db = fakeDb(rows);
  const sender = fakeSender();
  const res = await runPass(db, sender, fakeOpts({ nowMs: Date.parse('2026-12-06T00:00:00Z') }));
  assert.strictEqual(res.sentCount, 2); // only appt 1 (two kinds)
  assert.strictEqual(sender.sends.length, 2);
});

test('no double sends across passes (idempotency)', async () => {
  const rows = [makeAppt()];
  const db = fakeDb(rows);
  const sender = fakeSender();
  const opts = fakeOpts({ nowMs: Date.parse('2026-12-06T00:00:00Z') });
  await runPass(db, sender, opts);
  const res2 = await runPass(db, sender, opts);
  assert.strictEqual(sender.sends.length, 2);
  assert.strictEqual(res2.sentCount, 0);
});

test('past appointments are never sent (overdue after downtime)', async () => {
  const rows = [makeAppt({ starts_at: '2026-12-05T01:00:00.000Z' })]; // already past now
  const db = fakeDb(rows);
  const sender = fakeSender();
  const res = await runPass(db, sender, fakeOpts());
  assert.strictEqual(res.sentCount, 0);
  assert.ok(res.skipped.some((s) => s.reason === 'appointment_in_past'));
});

test('reminder message contains only allowed content', async () => {
  const rows = [makeAppt()];
  const db = fakeDb(rows);
  const sender = fakeSender();
  await runPass(db, sender, fakeOpts());
  const msg = sender.sends[0].message;
  assert.ok(msg.includes('Pesakit Contoh'));
  assert.ok(msg.includes('esok') || msg.includes('hari ini') || msg.includes('Peringatan'));
  assert.ok(!msg.toLowerCase().includes('simptom'));
});
