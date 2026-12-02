'use strict';

// Integration test: booking link data -> staff confirm -> appointment stored
// -> scheduler sends reminders (dryrun) -> reply "2" flags reschedule request.
// Uses the real Express app against a temp SQLite database, real HTTP via
// node's fetch. No real WhatsApp sends anywhere.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.SQLITE_FILE = path.join(os.tmpdir(), `clinic-test-${process.pid}-${Date.now()}.db`);
process.env.STAFF_PASSWORD = 'integration-test-pass';
process.env.DEMO_MODE = 'true';
process.env.WHATSAPP_MODE = 'dryrun';
process.env.SESSION_SECRET = 'integration-test-secret';
process.env.NO_CRON = '1';
process.env.PORT = '0'; // ephemeral

const { app, CONFIG } = require('../src/server');

const server = app.listen(0);

async function req(method, urlPath, { body, headers = {}, redirect = 'manual', form } = {}) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${urlPath}`, {
    method,
    headers: form ? { 'Content-Type': 'application/x-www-form-urlencoded', ...headers } : headers,
    body: form || (body ? JSON.stringify(body) : undefined),
    redirect,
  });
  return res;
}

// Overwrite: simpler form login
async function login() {
  const page = await req('GET', '/staff/login');
  const jar = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const html = await page.text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(html)[1];
  const res = await req('POST', '/staff/login', {
    form: `password=integration-test-pass&_csrf=${csrf}`,
    headers: { Cookie: jar },
  });
  const more = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { jar: [jar, more].filter(Boolean).join('; ') };
}

// Merge Set-Cookie headers into a name=value jar (later cookies win).
function mergeCookies(...groups) {
  const map = {};
  for (const group of groups) {
    for (const pair of String(group || '').split(';')) {
      const idx = pair.indexOf('=');
      if (idx > 0) map[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
    }
  }
  return Object.entries(map).map(([k, v]) => `${k}=${v}`).join('; ');
}

// Login and return API headers incl. a fresh CSRF token from the session.
async function loginApi() {
  const page = await req('GET', '/staff/login');
  let jar = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const html = await page.text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(html)[1];
  const res = await req('POST', '/staff/login', {
    form: `password=integration-test-pass&_csrf=${csrf}`,
    headers: { Cookie: jar },
  });
  // The login POST supersedes the session cookie; merge with later-wins.
  jar = mergeCookies(jar, res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '));
  const page2 = await req('GET', '/staff/login', { headers: { Cookie: jar } });
  jar = mergeCookies(jar, page2.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '));
  const html2 = await page2.text();
  const csrf2 = /name="_csrf" value="([^"]+)"/.exec(html2)[1];
  return { jar, apiHeaders: { Cookie: jar, 'Content-Type': 'application/json', 'x-csrf-token': csrf2 } };
}

test('full booking -> confirm -> reminder -> reply flow', async (t) => {
  // 1. Public pages load; /staff redirects to login
  const book = await req('GET', '/book');
  assert.strictEqual(book.status, 200);
  const staffRedirect = await req('GET', '/staff');
  assert.strictEqual(staffRedirect.status, 302);
  const health = await req('GET', '/health');
  const healthBody = await health.json();
  assert.strictEqual(healthBody.ok, true);
  assert.strictEqual(healthBody.mode, 'dryrun');

  // 2. Login and get API headers
  const { apiHeaders } = await loginApi();

  // 3. Confirm an appointment (simulating staff acting on a booking-link payload)
  const confirmRes = await req('POST', '/api/confirm', {
    headers: apiHeaders,
    body: {
      name: 'Pesakit Integrasi',
      phone: '0123456789',
      service: 'Konsultasi Am',
      date: '2026-12-06',
      time: '10:30',
      remind_day_before: true,
      remind_day_of: true,
      consent: true,
    },
  });
  const confirm = await confirmRes.json();
  assert.strictEqual(confirm.ok, true);
  assert.ok(confirm.wa.startsWith('https://wa.me/60123456789'));
  const apptId = confirm.id;

  // 4. Appointment is stored and visible on dashboard API
  const list = await (await req('GET', '/api/appointments?tab=upcoming', { headers: apiHeaders })).json();
  const row = list.rows.find((r) => r.id === apptId);
  assert.ok(row);
  assert.strictEqual(row.status, 'CONFIRMED');

  // 5. Fast-forward: run scheduler with now = day-after 09:30 MYT
  //    appt 10:30 MYT 6 Dec -> due day-before 09:00 MYT 5 Dec (01:00Z) and
  //    day-of 07:30 MYT (23:30Z on 5 Dec). Use now = 2026-12-06T00:00:00Z.
  const runRes = await req('POST', '/api/scheduler/run-now', {
    headers: apiHeaders,
    body: { nowOffsetMin: Math.round((Date.parse('2026-12-06T00:00:00Z') - Date.now()) / 60000) },
  });
  const run = await runRes.json();
  assert.strictEqual(run.sentCount, 2);
  assert.ok(run.sent.some((s) => s.kind === 'day_before'));
  assert.ok(run.sent.some((s) => s.kind === 'day_of'));

  // 6. Idempotent: second run sends nothing
  const run2 = await (await req('POST', '/api/scheduler/run-now', {
    headers: apiHeaders,
    body: { nowOffsetMin: Math.round((Date.parse('2026-12-06T00:00:00Z') - Date.now()) / 60000) },
  })).json();
  assert.strictEqual(run2.sentCount, 0);

  // 7. Reply "2" flags reschedule request
  const reply = await (await req('POST', '/api/replies/simulate', {
    headers: apiHeaders,
    body: { phone: '+60123456789', text: '2' },
  })).json();
  assert.strictEqual(reply.ok, true);
  assert.strictEqual(reply.intent, 'reschedule');
  assert.strictEqual(reply.status, 'RESCHEDULE_REQUESTED');

  // 8. Cancelled appointments stop reminders
  const cancelled = await (await req('POST', '/api/appointments/' + apptId + '/status', {
    headers: apiHeaders,
    body: { status: 'CANCELLED' },
  })).json();
  assert.strictEqual(cancelled.ok, true);

  // 9. Outbox has entries; no real sends happened (dryrun only)
  const log = await (await req('GET', '/api/messages', { headers: apiHeaders })).json();
  assert.ok(log.rows.length >= 2);
  assert.ok(log.rows.every((r) => r.mode === 'dryrun'));
});

test('phone normalisation on confirm API', async () => {
  const { apiHeaders } = await loginApi();
  const res = await req('POST', '/api/confirm', {
    headers: apiHeaders,
    body: { name: 'Ujian Format', phone: '012-345 6789', date: '2026-12-06', time: '09:00', consent: true, service: 'Vaksinasi' },
  });
  const j = await res.json();
  assert.strictEqual(j.ok, true);
  assert.strictEqual(j.phone, '+60 12****789');
});

test('unauthenticated API is rejected', async () => {
  const res = await req('GET', '/api/appointments');
  assert.strictEqual(res.status, 302); // redirect to login
});

test('CSRF is enforced on POSTs', async () => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'password=x',
  });
  assert.strictEqual(res.status, 403);
});

test('teardown', async () => {
  server.close();
  try { fs.unlinkSync(process.env.SQLITE_FILE); } catch {}
});
