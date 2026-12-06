'use strict';

require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieSession = require('cookie-session');
const crypto = require('crypto');

const { createDb, initDb } = require('./db');
const { createSender, waMeLink } = require('./whatsapp');
const { runPass, startScheduler } = require('./reminders');
const { normalisePhone, normaliseEmail } = require('./phone');
const { render, parseReply } = require('./templates');
const t = require('./timeutil');

const ROOT = path.join(__dirname, '..');
const services = require(path.join(ROOT, 'config', 'services.json'));
const messages = require(path.join(ROOT, 'config', 'messages.json'));

const CONFIG = {
  port: Number(process.env.PORT || 3000),
  appUrl: (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, ''),
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-insecure-secret-change-me',
  staffPassword: process.env.STAFF_PASSWORD || '',
  clinicName: process.env.CLINIC_NAME || 'Klinik Anda 24 Jam Beranang',
  clinicPhone: (process.env.CLINIC_PHONE || '601200000000').replace(/\D/g, ''),
  clinicAddress: process.env.CLINIC_ADDRESS || 'Beranang, Selangor',
  dayBeforeClockTime: process.env.REMINDER_DAY_BEFORE_TIME || '09:00',
  dayOfHoursBefore: Number(process.env.REMINDER_DAY_OF_HOURS_BEFORE || 3),
  demoMode: String(process.env.DEMO_MODE || 'false') === 'true',
  demoStaffHint: String(process.env.DEMO_STAFF_HINT || 'false') === 'true',
};

if (!CONFIG.staffPassword && !CONFIG.demoMode) {
  console.warn('[startup] WARNING: STAFF_PASSWORD is empty. Staff routes are disabled until it is set.');
}

const db = createDb();
const sender = createSender(db);
const { EmailSender } = require('./email');
const emailSender = new EmailSender(db);

const app = express();
app.set('trust proxy', 1);
// Mark session cookies Secure in production (behind Render's TLS proxy) while
// keeping them functional on local http. cookie-session 2.x suppresses
// cookies entirely when its `secure` option is truthy on an insecure request,
// so we omit the option and set the flag per-response ourselves instead.
app.use((req, res, next) => {
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || req.secure === true;
  const origSetHeader = res.setHeader.bind(res);
  res.setHeader = function (name, value) {
    if (typeof name === 'string' && name.toLowerCase() === 'set-cookie' && isHttps) {
      // Append ; Secure to each cookie in the array
      const vals = Array.isArray(value) ? value : [value];
      return origSetHeader(name, vals.map((v) => (/(?:^|; )Path=\//.test(v) && !/;\s*Secure/i.test(v) ? v + '; Secure' : v)));
    }
    return origSetHeader(name, value);
  };
  next();
});
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
      },
    },
  })
);
app.use(express.urlencoded({ extended: false, limit: '64kb' }));
app.use(express.json({ limit: '64kb' }));

// ----- cron webhook (mounted FIRST: before helmet/session/CSRF/static) -----
// External services (cron-job.org) POST here every 30 min to wake the
// instance and run a reminder pass. Auth = Bearer CRON_SECRET header.
// Responses are ALWAYS empty bodies (204/202/401/500) with no session
// cookies: cron services cap total response size and previously failed on
// the cookie-header bloat ("output too large"). Never returns HTML for
// /internal/* paths.
const cronLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: false,
  legacyHeaders: false,
});

app.post('/internal/run-reminders', cronLimiter, async (req, res) => {
  const t0 = Date.now();
  let status = 500;
  let due = 0;
  let sent = 0;
  try {
    const token = (req.get('authorization') || '').replace(/^Bearer /, '');
    const expected = process.env.CRON_SECRET || '';
    if (!expected || token.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
      status = 401;
      return res.status(401).end();
    }
    const { runPassLocked, passIsRunning } = require('./reminders');
    if (passIsRunning()) {
      status = 202;
      return res.status(202).end();
    }
    const result = await runPassLocked(db, sender, {
      nowMs: Date.now(),
      clinicName: CONFIG.clinicName,
      clinicAddress: CONFIG.clinicAddress,
      templates: messages,
      dayBeforeClockTime: CONFIG.dayBeforeClockTime,
      dayOfHoursBefore: CONFIG.dayOfHoursBefore,
      lang: 'ms',
      emailSender,
    });
    if (!result) {
      status = 202;
      return res.status(202).end();
    }
    due = result.candidates;
    sent = result.sentCount;
    status = 204;
    return res.status(204).end();
  } catch (e) {
    console.error('[webhook] pass failed:', e.stack || e.message);
    status = 500;
    res.status(500).end();
  } finally {
    // One line per call: status, duration, pass counts. Never the token,
    // never patient data.
    console.log(`[webhook] run-reminders status=${status} ms=${Date.now() - t0} due=${due} sent=${sent}`);
  }
});

app.use(
  cookieSession({
    name: 'clinic.sid',
    keys: [CONFIG.sessionSecret],
    maxAge: 8 * 3600 * 1000, // one working day
    sameSite: 'lax',
    httpOnly: true,
    // NOTE: no `secure` option here — see the Secure-flag middleware above.
  })
);

// CSRF: double-submit cookie token. Applied to all state-changing POSTs
// except token-authenticated public endpoints (/api/change-request), where
// the HMAC token in the request body is the credential and no session cookie
// exists to abuse — CSRF is meaningless there.
app.use((req, res, next) => {
  if (!req.session.csrf) {
    req.session.csrf = crypto.randomBytes(24).toString('hex');
  }
  // Expose the token to JS via a non-HttpOnly cookie (double-submit pattern).
  // Static pages read this cookie and echo it in the x-csrf-token header.
  // Secure is tied to the actual request protocol (trust proxy is on), so
  // local http testing works while production https stays protected.
  res.cookie('clinic.csrf', req.session.csrf, {
    sameSite: 'lax',
    httpOnly: false,
    secure: req.secure,
  });
  res.locals.csrf = req.session.csrf;
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (safeMethods.has(req.method)) return next();
  // Token-authenticated endpoints with no session cookie to abuse:
  // the patient change request (HMAC link token). The cron webhook is
  // mounted before this middleware entirely.
  if (req.path === '/api/change-request') return next();
  const token = req.body?._csrf || req.get('x-csrf-token');
  if (token && token === req.session.csrf) return next();
  res.status(403).send('CSRF token missing or invalid');
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

function requireStaff(req, res, next) {
  if (req.session && req.session.staff) return next();
  res.redirect('/staff/login');
}

// Staff pages must never be cached: UI fixes must reach staff browsers
// immediately (they rarely hard-refresh).
function sendNoCache(res, filePath) {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(filePath);
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------- static + public ----------
app.use(express.static(path.join(ROOT, 'public'), {
  setHeaders(res, filePath) {
    // HTML must always revalidate so UI fixes reach browsers immediately.
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
  },
}));

// Root: the booking page is the public front door.
app.get('/', (req, res) => res.redirect('/book'));

app.get('/health', (req, res) => {
  // 2) DB-free: answers instantly even while Neon is waking up.
  res.json({
    ok: true,
    mode: sender.mode,
    demo: CONFIG.demoMode,
    email: emailSender.configured ? emailSender.mode : 'logged',
    // Demo instances surface the email quota so judges know the cap.
    emailQuota: emailSender.quotaInfo(),
    time: new Date().toISOString(),
  });
});

app.get('/book', (req, res) => {
  sendNoCache(res, path.join(ROOT, 'public', 'book.html'));
});

app.get('/config/services', (req, res) => {
  res.json({ services: services.services.map((s) => ({ id: s.id, name: s.name_ms, name_en: s.name_en })) });
});

app.get('/config/clinic', (req, res) => {
  res.json({
    clinicName: CONFIG.clinicName,
    clinicPhone: CONFIG.clinicPhone,
    appUrl: CONFIG.appUrl,
    demo: CONFIG.demoMode,
  });
});

// ---------- staff auth ----------
app.get('/staff/login', loginLimiter, (req, res) => {
  const hint =
    CONFIG.demoStaffHint && CONFIG.demoMode
      ? `<p class="hint">Demo mode — password: <code>${esc(String(process.env.STAFF_PASSWORD || 'demo1234'))}</code></p>`
      : '';
  res.send(`<!doctype html><html lang="ms"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Log Masuk Staf</title>
<link rel="stylesheet" href="/style.css"></head>
<body class="center"><main class="card narrow">
<h1>Log Masuk Staf</h1>
${hint}
<form method="post" action="/staff/login">
<input type="hidden" name="_csrf" value="${res.locals.csrf}">
<label>Kata laluan <input type="password" name="password" required autofocus></label>
<button type="submit">Log masuk</button>
</form>
<p class="muted"><a href="/staff/login?lang=en">English</a></p>
</main></body></html>`);
});

app.post('/staff/login', loginLimiter, (req, res) => {
  const pw = String(req.body.password || '');
  if (!CONFIG.staffPassword) return res.status(503).send('STAFF_PASSWORD not configured');
  // hashed comparison
  const a = crypto.createHash('sha256').update(pw).digest();
  const b = crypto.createHash('sha256').update(CONFIG.staffPassword).digest();
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    req.session.staff = true;
    return res.redirect('/staff');
  }
  return res.status(401).send('Kata laluan salah / Wrong password');
});

app.post('/staff/logout', (req, res) => {
  req.session = null;
  res.redirect('/staff/login');
});

// ---------- staff pages ----------
app.get('/staff', requireStaff, (req, res) => {
  sendNoCache(res, path.join(ROOT, 'public', 'dashboard.html'));
});

app.get('/staff/confirm', requireStaff, (req, res) => {
  sendNoCache(res, path.join(ROOT, 'public', 'confirm.html'));
});

app.get('/change', (req, res) => {
  sendNoCache(res, path.join(ROOT, 'public', 'change.html'));
});

app.get('/staff/outbox', requireStaff, (req, res) => {
  res.sendFile(path.join(ROOT, 'public', 'outbox.html'));
});

app.get('/staff/reminders', requireStaff, (req, res) => {
  sendNoCache(res, path.join(ROOT, 'public', 'reminders.html'));
});

app.get('/staff/messages', requireStaff, (req, res) => {
  sendNoCache(res, path.join(ROOT, 'public', 'reply.html'));
});

// ---------- staff API ----------
const api = express.Router();
api.use(requireStaff);

api.get('/appointments', async (req, res, next) => {
  try {
    const tab = String(req.query.tab || 'today');
    const statuses = ['CONFIRMED', 'RESCHEDULE_REQUESTED', 'CANCELLED', 'ARRIVED', 'DONE', 'NO_SHOW'];
    const mytToday = t.mytDateStr(new Date());
    let rows;
    if (req.query.q) {
      rows = await db.searchAppointments(String(req.query.q).slice(0, 60));
    } else if (tab === 'today') {
      const from = t.mytToUtcIso(mytToday, '00:00');
      const toIso = t.mytToUtcIso(mytToday, '23:59');
      rows = await db.listAppointments({ from, to: new Date(new Date(toIso).getTime() + 60000).toISOString() });
    } else if (tab === 'tomorrow') {
      const next = new Date(new Date(t.mytToUtcIso(mytToday, '00:00')).getTime() + 24 * 3600000);
      const from = next.toISOString();
      const to = new Date(next.getTime() + 24 * 3600000).toISOString();
      rows = await db.listAppointments({ from, to });
    } else if (tab === 'calendar') {
      // Month view for the calendar grid: mytMonth=YYYY-MM
      const mm = /^(\d{4})-(\d{2})$/.exec(String(req.query.month || ''));
      const y = mm ? Number(mm[1]) : Number(mytToday.slice(0, 4));
      const m = mm ? Number(mm[2]) : Number(mytToday.slice(5, 7));
      const from = t.mytToUtcIso(`${y}-${String(m).padStart(2, '0')}`, '00:00');
      const nextY = m === 12 ? y + 1 : y;
      const nextM = m === 12 ? 1 : m + 1;
      const to = t.mytToUtcIso(`${nextY}-${String(nextM).padStart(2, '0')}`, '00:00');
      rows = await db.listAppointments({ from, to });
    } else if (tab === 'day') {
      const dd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(req.query.date || ''));
      if (dd) {
        const from = t.mytToUtcIso(`${dd[1]}-${dd[2]}-${dd[3]}`, '00:00');
        const to = new Date(new Date(from).getTime() + 24 * 3600000).toISOString();
        rows = await db.listAppointments({ from, to });
      } else {
        rows = [];
      }
    } else if (tab === 'upcoming') {
      rows = await db.listAppointments({ from: new Date().toISOString(), statuses: ['CONFIRMED', 'RESCHEDULE_REQUESTED'] });
    } else {
      rows = await db.listAppointments({ to: new Date().toISOString(), statuses: ['CONFIRMED', 'RESCHEDULE_REQUESTED', 'CANCELLED', 'ARRIVED', 'DONE', 'NO_SHOW'] });
    }
    res.json({ rows });
  } catch (e) { next(e); }
});

api.post('/appointments', async (req, res, next) => {
  try {
    const b = req.body || {};
    const phone = normalisePhone(String(b.phone || ''));
    if (!phone.ok) return res.status(400).json({ error: `Nombor telefon tidak sah (${phone.reason})` });
    if (!b.name || String(b.name).length > 80) return res.status(400).json({ error: 'Nama tidak sah' });
    const startsAt = t.mytToUtcIso(String(b.date || ''), String(b.time || ''));
    if (!startsAt) return res.status(400).json({ error: 'Tarikh/masa tidak sah' });
    const overlap = await db.hasOverlap(startsAt);
    const patientId = await db.upsertPatient({
      name: String(b.name).trim(),
      phone: phone.e164,
      email: emailOf(b),
      whatsapp_consent: !!b.consent,
    });
    const id = await db.insertAppointment({
      patient_id: patientId,
      service: String(b.service || services.services[0]?.id || 'konsultasi'),
      starts_at: startsAt,
      remind_day_before: !!b.remind_day_before,
      remind_day_of: !!b.remind_day_of,
      confirmed_by: 'staff',
      notes: String(b.notes || '').slice(0, 200),
    });
    res.json({ ok: true, id, overlap: !!overlap, phone: phone.masked });
  } catch (e) { next(e); }
});

// helper: validated optional email from body (no throw)
function emailOf(b) {
  const e = normaliseEmail(b.email);
  return e.ok ? e.email : null;
}

api.post('/appointments/:id/status', async (req, res, next) => {
  try {
    const appt = await db.getAppointment(Number(req.params.id));
    if (!appt) return res.status(404).json({ error: 'not_found' });
    const status = String(req.body.status || '');
    const allowed = ['CONFIRMED', 'RESCHEDULE_REQUESTED', 'CANCELLED', 'ARRIVED', 'DONE', 'NO_SHOW'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'bad_status' });
    await db.updateAppointmentFields(appt.id, { status });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

api.post('/appointments/:id/reschedule', async (req, res, next) => {
  try {
    const appt = await db.getAppointment(Number(req.params.id));
    if (!appt) return res.status(404).json({ error: 'not_found' });
    const startsAt = t.mytToUtcIso(String(req.body.date || ''), String(req.body.time || ''));
    if (!startsAt) return res.status(400).json({ error: 'bad_datetime' });
    const overlap = await db.hasOverlap(startsAt, appt.id);
    await db.updateAppointmentFields(appt.id, { starts_at: startsAt, status: 'CONFIRMED' });
    // Editing date/time resets sent-reminder flags.
    await db.clearReminderFlags(appt.id);
    res.json({ ok: true, overlap: !!overlap });
  } catch (e) { next(e); }
});

api.get('/appointments/:id/reminders/relink', async (req, res, next) => {
  try {
    const appt = await db.getAppointment(Number(req.params.id));
    if (!appt) return res.status(404).json({ error: 'not_found' });
    const { time: hm } = t.utcIsoToMyt(appt.starts_at);
    const msg = render(messages.reminder_day_before.ms, {
      name: appt.name, clinic: CONFIG.clinicName, service: appt.service,
      date: t.formatMytDate(appt.starts_at, 'ms'), time: hm,
    });
    res.json({ wa: waMeLink(appt.phone, msg) });
  } catch (e) { next(e); }
});

api.get('/export.csv', async (req, res, next) => {
  try {
    const rows = await db.listAppointments({ statuses: ['CONFIRMED', 'RESCHEDULE_REQUESTED', 'CANCELLED', 'ARRIVED', 'DONE', 'NO_SHOW'] });
    const head = 'id,date_myt,time_myt,name,phone_masked,service,status,remind_day_before,remind_day_of,confirmed_at';
    const lines = rows.map((r) => {
      const { date, time } = t.utcIsoToMyt(r.starts_at);
      const masked = normalisePhone(r.phone).masked || '***';
      return [r.id, date, time, `"${String(r.name).replace(/"/g, '""')}"`, masked, r.service, r.status, r.remind_day_before ? 'Y' : 'N', r.remind_day_of ? 'Y' : 'N', r.confirmed_at].join(',');
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="appointments.csv"');
    res.send(head + '\n' + lines.join('\n') + '\n');
  } catch (e) { next(e); }
});

// Confirm endpoint used by the confirm page (base64url #data payload or manual).
api.post('/confirm', async (req, res, next) => {
  try {
  const b = req.body || {};
  const phone = normalisePhone(String(b.phone || ''));
  if (!phone.ok) return res.status(400).json({ error: `Nombor telefon tidak sah (${phone.reason})` });
  const email = normaliseEmail(b.email);
  if (!email.ok) return res.status(400).json({ error: `Emel tidak sah (${email.reason})` });
  if (!b.name || String(b.name).length > 80) return res.status(400).json({ error: 'Nama tidak sah' });
  const startsAt = t.mytToUtcIso(String(b.date || ''), String(b.time || ''));
  if (!startsAt) return res.status(400).json({ error: 'Tarikh/masa tidak sah' });
  const overlap = await db.hasOverlap(startsAt);
  if (b.force !== true && overlap) {
    return res.status(409).json({ error: 'overlap', message: 'Waktu ini bertindih dengan temujanji lain. Tekan sahkan sekali lagi untuk teruskan.' });
  }
  const patientId = await db.upsertPatient({
    name: String(b.name).trim(),
    phone: phone.e164,
    email: email.email,
    whatsapp_consent: !!b.consent,
  });
  const id = await db.insertAppointment({
    patient_id: patientId,
    service: String(b.service || ''),
    starts_at: startsAt,
    remind_day_before: !!b.remind_day_before,
    remind_day_of: !!b.remind_day_of,
    confirmed_by: 'staff',
    notes: String(b.notes || '').slice(0, 200),
  });
  const appt = await db.getAppointment(id);
  const { time: hm } = t.utcIsoToMyt(appt.starts_at);
  const msg = render(messages.confirmation.ms, {
    name: appt.name, service: appt.service, clinic: CONFIG.clinicName,
    day: null, date: t.formatMytDate(appt.starts_at, 'ms'), time: hm,
    remind_before: appt.remind_day_before ? 'Ya' : 'Tidak',
    remind_day_of: appt.remind_day_of ? 'Ya' : 'Tidak',
    ubah_link: changeLink(id, 'ubah'),
    batal_link: changeLink(id, 'batal'),
  });
  // Confirmation is always offered as a wa.me link (works in every mode;
  // staff press send in their normal WhatsApp).
  res.json({ ok: true, id, phone: phone.masked, wa: waMeLink(appt.phone, msg) });
  } catch (e) { next(e); }
});

// ---------- patient self-service change links ----------
// A per-appointment token lets the patient's own link view/act on that
// appointment only. Token = HMAC(appSecret, apptId) — no DB storage needed
// and links stay valid; cancel/UBAH via link is exactly what the patient
// was told they could do when they consented.
function appointmentToken(id) {
  return crypto.createHmac('sha256', CONFIG.sessionSecret).update('appt-change:' + id).digest('hex').slice(0, 32);
}

// Links are wrapped in parentheses in the WhatsApp message: "...&action=ubah)"
// so clients often include the trailing ')' in the URL. End the message line
// with a separator after the link instead.
function changeLink(id, action) {
  const base = CONFIG.appUrl + '/change?appt=' + id + '&t=' + appointmentToken(id);
  return action ? base + '&action=' + action : base;
}

function validToken(id, token) {
  const expected = appointmentToken(id);
  // WhatsApp link detection grabs trailing punctuation into URLs (e.g. the
  // ")" closing the message line). Strip anything after the hex token.
  const given = String(token || '').match(/^[a-f0-9]{32}/);
  if (!given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given[0]);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Public patient endpoints (NOT behind staff auth): the token in the URL is
// the authentication — it authorises action on exactly one appointment.
app.get('/api/change-lookup', async (req, res, next) => {
  try {
    const id = Number(req.query.appt);
    const token = String(req.query.t || '');
    if (!id || !validToken(id, token)) return res.json({ ok: false });
    const appt = await db.getAppointment(id);
    if (!appt) return res.json({ ok: false });
    return res.json({
      ok: true,
      appointment_id: appt.id,
      service: appt.service,
      starts_at: appt.starts_at,
      status: appt.status,
    });
  } catch (e) { next(e); }
});

app.post('/api/change-request', async (req, res, next) => {
  try {
    const b = req.body || {};
    const id = Number(b.appt);
    const token = String(b.t || '');
    if (!id || !validToken(id, token)) return res.status(403).json({ ok: false, error: 'pautan tidak sah' });
    const appt = await db.getAppointment(id);
    if (!appt) return res.status(404).json({ ok: false, error: 'not_found' });

    if (b.cancel === true) {
      await db.updateAppointmentFields(appt.id, { status: 'CANCELLED' });
      await db.logMessage({ appointment_id: appt.id, patient_id: appt.patient_id, template: 'cancel_ack', direction: 'in', mode: 'patient_link', status: 'cancelled_by_patient' });
      return res.json({ ok: true, cancelled: true });
    }

    const startsAt = t.mytToUtcIso(String(b.date || ''), String(b.time || ''));
    if (!startsAt) return res.status(400).json({ ok: false, error: 'Tarikh/masa tidak sah' });
    if (new Date(startsAt).getTime() <= Date.now()) {
      return res.status(400).json({ ok: false, error: 'Pilih masa yang akan datang.' });
    }
    const overlap = await db.hasOverlap(startsAt, appt.id);
    // Patient preference does NOT auto-reschedule: staff must confirm it.
    // Store the request on the appointment as RESCHEDULE_REQUESTED + notes.
    const note = `Pesakit minta tukar ke ${b.date} ${b.time}${overlap ? ' (BERTINDIH)' : ''}`;
    await db.updateAppointmentFields(appt.id, {
      status: 'RESCHEDULE_REQUESTED',
      notes: note.slice(0, 200),
    });
    await db.logMessage({ appointment_id: appt.id, patient_id: appt.patient_id, template: 'reschedule_ack', direction: 'in', mode: 'patient_link', status: 'requested:' + b.date + ' ' + b.time });
    res.json({ ok: true, overlap: !!overlap });
  } catch (e) { next(e); }
});

// ---------- replies (simulated in dryrun; webhook later for cloudapi) ----------
api.post('/replies/simulate', async (req, res, next) => {
  try {
    if (sender.mode === 'cloudapi') {
      return res.status(400).json({ error: 'use real webhook in cloudapi mode' });
    }
    const text = String(req.body.text || '').slice(0, 200);
    const phoneRaw = String(req.body.phone || '');
    const phone = normalisePhone(phoneRaw);
    const intent = parseReply(text);
    await db.logMessage({ template: 'incoming_reply', direction: 'in', mode: sender.mode, status: intent ? 'parsed:' + intent : 'unparsed' });
    if (!intent) return res.json({ ok: true, intent: null });
    if (intent === 'optout') {
      if (phone.ok) await db.setPatientOptedOut(phone.e164, true);
      await db.logMessage({ template: 'optout_ack', mode: sender.mode, status: 'logged' });
      return res.json({ ok: true, intent, ack: messages.optout_ack.ms });
    }
    // Find the patient's next future confirmed appointment.
    let appt = null;
    if (phone.ok) {
      const patient = await db.getPatientByPhone(phone.e164);
      if (patient) {
        const rows = await db.listAppointments({ from: new Date().toISOString(), statuses: ['CONFIRMED', 'RESCHEDULE_REQUESTED'] });
        appt = rows.reverse().find((r) => r.patient_id === patient.id) || null;
      }
    }
    if (!appt) return res.json({ ok: true, intent, matched: false });
    if (intent === 'confirm') {
      await db.updateAppointmentFields(appt.id, { status: 'CONFIRMED' });
    } else if (intent === 'reschedule') {
      await db.updateAppointmentFields(appt.id, { status: 'RESCHEDULE_REQUESTED' });
    } else if (intent === 'cancel') {
      await db.updateAppointmentFields(appt.id, { status: 'CANCELLED' });
    }
    await db.logMessage({ appointment_id: appt.id, patient_id: appt.patient_id, template: intent + '_ack', mode: sender.mode, status: 'logged' });
    res.json({ ok: true, intent, matched: true, appointmentId: appt.id, status: intent === 'confirm' ? 'CONFIRMED' : intent === 'reschedule' ? 'RESCHEDULE_REQUESTED' : 'CANCELLED' });
  } catch (e) { next(e); }
});

api.get('/reminders/pending', async (req, res, next) => {
  try {
    // "To remind" list for click mode: appointments whose reminders are due now,
    // with the exact message and a wa.me link. Sending happens when staff tap
    // the button and press Send in their own WhatsApp, then mark it sent here.
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const candidates = await db.listCandidates(nowIso);
    const out = [];
    for (const appt of candidates) {
      // Per-row guard: one bad row must never break the whole list.
      try {
        if (new Date(appt.starts_at).getTime() <= nowMs) continue; // overdue guard
        const dues = require('./reminders').computeDueReminders(appt, {
          nowMs,
          clinicName: CONFIG.clinicName,
          clinicAddress: CONFIG.clinicAddress,
          templates: messages,
          dayBeforeClockTime: CONFIG.dayBeforeClockTime,
          dayOfHoursBefore: CONFIG.dayOfHoursBefore,
          lang: 'ms',
        });
        for (const d of dues) {
          // Only WhatsApp-pending items appear in the staff list; the email
          // channel is automatic and does not need staff action.
          if (!d.channels.includes('wa')) continue;
          out.push({
            appointment_id: appt.id,
            kind: d.kind,
            patient: appt.name,
            phone_masked: normalisePhone(appt.phone).masked,
            message: d.message,
            wa: waMeLink(appt.phone, d.message),
            email_done: !d.channels.includes('email'),
          });
        }
      } catch (rowErr) {
        console.error(`[pending] appointment ${appt?.id} skipped:`, rowErr.message);
      }
    }
    res.json({ rows: out });
  } catch (e) { next(e); }
});

api.post('/reminders/:id/:kind/sent', async (req, res, next) => {
  try {
    const appt = await db.getAppointment(Number(req.params.id));
    if (!appt) return res.status(404).json({ error: 'not_found' });
    const kind = String(req.params.kind);
    if (!['day_before', 'day_of'].includes(kind)) return res.status(400).json({ error: 'bad_kind' });
    // Marks the WHATSAPP channel only — the email channel has its own flag.
    if (db.reminderSentAt(appt, kind, 'wa')) return res.json({ ok: true, already: true });
    await db.markReminderSent(appt.id, kind, 'wa');
    await db.logMessage({
      appointment_id: appt.id,
      patient_id: appt.patient_id,
      template: kind === 'day_before' ? 'reminder_day_before' : 'reminder_day_of',
      mode: 'click',
      status: 'sent_via_click',
    });
    // Email fallback: if the automatic path never fired (e.g. instance slept
    // through the due window and staff act first), send it here too. Its own
    // flag keeps this idempotent.
    if (appt.email && !db.reminderSentAt(appt, kind, 'email')) {
      try {
        const dues = require('./reminders').computeDueReminders({ ...appt, remind_day_before: kind === 'day_before', remind_day_of: kind === 'day_of' }, {
          nowMs: Date.now(),
          clinicName: CONFIG.clinicName,
          clinicAddress: CONFIG.clinicAddress,
          templates: messages,
          dayBeforeClockTime: CONFIG.dayBeforeClockTime,
          dayOfHoursBefore: CONFIG.dayOfHoursBefore,
          lang: 'ms',
        });
        const d = dues.find((x) => x.kind === kind && x.channels.includes('email'));
        if (d) {
          const em = await emailSender.send({
            patientId: appt.patient_id,
            to: appt.email,
            subject: 'Peringatan temujanji — ' + CONFIG.clinicName,
            text: d.message,
          });
          if (em.ok) await db.markReminderSent(appt.id, kind, 'email');
        }
      } catch (e) { /* logged inside EmailSender */ }
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

api.get('/messages', async (req, res, next) => {
  try {
    const rows = await db.listMessageLog(Number(req.query.limit || 200));
    res.json({ rows });
  } catch (e) { next(e); }
});

// ---------- scheduler controls ----------
api.post('/scheduler/run-now', async (req, res, next) => {
  try {
    const offsetMin = Number(req.body.nowOffsetMin || 0);
    const nowMs = Date.now() + offsetMin * 60000;
    const result = await runPass(db, sender, {
    nowMs,
    clinicName: CONFIG.clinicName,
    clinicAddress: CONFIG.clinicAddress,
    templates: messages,
    dayBeforeClockTime: CONFIG.dayBeforeClockTime,
    dayOfHoursBefore: CONFIG.dayOfHoursBefore,
    lang: 'ms',
    emailSender,
  });
  res.json({ ok: true, ...result });
  } catch (e) { next(e); }
});

// Demo fast-forward: shift "now" ahead so a judge can watch reminders fire.
// body: { hours: 1..48 }
// Notes: 24h overshoots appointments happening tomorrow, so the demo UI
// offers smaller steps too; the overdue rule still applies (appointments in
// the past never get reminders).
api.post('/demo/fast-forward', async (req, res, next) => {
  try {
    if (!CONFIG.demoMode) return res.status(403).json({ error: 'demo only' });
    const hours = Math.min(Math.max(Number(req.body.hours || 24), 1), 48);
    const result = await runPass(db, sender, {
      nowMs: Date.now() + hours * 3600000,
      clinicName: CONFIG.clinicName,
      clinicAddress: CONFIG.clinicAddress,
      templates: messages,
      dayBeforeClockTime: CONFIG.dayBeforeClockTime,
      dayOfHoursBefore: CONFIG.dayOfHoursBefore,
      lang: 'ms',
      emailSender,
    });
    res.json({ ok: true, fastForwardedHours: hours, ...result });
  } catch (e) { next(e); }
});

app.use('/api', api);

app.use((req, res) => res.status(404).send('Not found'));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // /internal/* paths (cron webhook) NEVER get HTML: cron services cap
  // response sizes; empty-body status codes only.
  if (req.path.startsWith('/internal/')) {
    console.error('[internal-error]', err.stack || err.message);
    return res.status(500).end();
  }
  const isDbError = /connection|terminated|timeout|ECONN|idle client/i.test(err?.message || '') ||
    ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ENOTFOUND'].includes(err?.code);
  if (isDbError) {
    // 3) Friendly retry page, never a crash and never a raw 500.
    console.warn('[db-error]', err.message);
    if (req.path.startsWith('/api/')) {
      return res.status(503).json({ error: 'Pangkalan data sedang bangun. Sila cuba semula sebentar lagi.' });
    }
    return res.status(503).send(
      `<!doctype html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>Sila tunggu</title><link rel="stylesheet" href="/style.css"></head><body class="center"><main class="card narrow">` +
      `<h1>Sila tunggu sebentar</h1><p>Server sedang menyambung ke pangkalan data. Muat semula muka surat ini selepas ~15 saat.</p>` +
      `<button onclick="location.reload()" class="primary">Muat semula</button></main></body></html>`
    );
  }
  console.error('[error]', err.stack || err.message);
  if (req.path.startsWith('/api/')) {
    return res.status(500).json({ error: 'Ralat server. Sila cuba semula.' });
  }
  res.status(500).send(
    `<!doctype html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>Ralat</title><link rel="stylesheet" href="/style.css"></head><body class="center"><main class="card narrow">` +
    `<h1>Ada masalah</h1><p>Permintaan ini gagal. Sila muat semula dan cuba lagi.</p>` +
    `<button onclick="location.reload()" class="primary">Muat semula</button></main></body></html>`
  );
});

// Last-resort process-level guards: a bug in one request must never kill the
// process (Render restarts would cascade). Log and keep serving.
process.on('uncaughtException', (e) => {
  console.error('[uncaught]', e.stack || e.message);
});
process.on('unhandledRejection', (e) => {
  console.error('[unhandledRejection]', (e && (e.stack || e.message)) || e);
});

function start() {
  const server = app.listen(CONFIG.port, () => {
    console.log(`[server] listening on ${CONFIG.appUrl} (mode=${sender.mode}, demo=${CONFIG.demoMode})`);
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`[server] Port ${CONFIG.port} is already in use.`);
      console.error('[server] Another server instance is still running. Close it first:');
      console.error('[server]   - find the window running "npm start" and press Ctrl+C there, or');
      console.error('[server]   - run:  taskkill /f /im node.exe   then start again.');
      process.exit(1);
    }
    throw e;
  });
  if (!process.env.NO_CRON) {
    startScheduler(db, sender, {
      clinicName: CONFIG.clinicName,
      clinicAddress: CONFIG.clinicAddress,
      templates: messages,
      dayBeforeClockTime: CONFIG.dayBeforeClockTime,
      dayOfHoursBefore: CONFIG.dayOfHoursBefore,
      lang: 'ms',
      emailSender,
    });
  }
  return server;
}

if (require.main === module) {
  // 1) LISTEN FIRST: bind the port before any DB work so Render's gateway
  // always has a target (no 502 while Neon wakes). /health answers without
  // touching the DB. DB init, warm-up and demo seed happen in the background.
  start();
  (async () => {
    try {
      await initDb(db);
      console.log('[startup] database ready:', process.env.DATABASE_URL ? 'postgres' : 'sqlite');
    } catch (e) {
      // Never crash the process: queries will retry via the wrapper, and a
      // still-unavailable DB surfaces as 503 pages instead of a dead app.
      console.error('[startup] DB init failed (will retry per query):', e.message);
      return;
    }
    // 4) Background warm-up query: non-blocking, warms the Neon connection.
    try {
      db.countAll();
      console.log('[startup] DB warm-up ok');
    } catch (e) { /* per-query retry handles it */ }
    // 6) Demo instances auto-seed on boot (only when empty) so a judge
    // always sees sample data. SQLite path; Postgres seeds too when empty.
    if (CONFIG.demoMode) {
      try {
        await require(path.join(ROOT, 'scripts', 'seed.js'));
        console.log('[startup] demo seed ensured');
      } catch (e) {
        console.error('[startup] demo seed failed:', e.message);
      }
    }
  })();
}

module.exports = { app, CONFIG, start };
