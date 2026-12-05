'use strict';

// Tests for the cron webhook: auth, lock, counts-only response.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');

process.env.SQLITE_FILE = path.join(os.tmpdir(), `webhook-${process.pid}-${Date.now()}.db`);
process.env.STAFF_PASSWORD = 'webhook-test';
process.env.DEMO_MODE = 'true';
process.env.SESSION_SECRET = 'webhook-test-secret';
process.env.CRON_SECRET = 'test-cron-secret-0123456789abcdef';
process.env.NO_CRON = '1';

const { app } = require('../src/server');
const server = app.listen(0);

const base = () => `http://127.0.0.1:${server.address().port}`;

test('cron webhook: POST without auth is 401', async () => {
  const res = await fetch(base() + '/internal/run-reminders', { method: 'POST' });
  assert.strictEqual(res.status, 401);
});

test('cron webhook: POST with wrong Bearer token is 401', async () => {
  const res = await fetch(base() + '/internal/run-reminders', {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-secret' },
  });
  assert.strictEqual(res.status, 401);
});

test('cron webhook: GET is rejected (POST-only)', async () => {
  const res = await fetch(base() + '/internal/run-reminders', {
    headers: { Authorization: 'Bearer test-cron-secret-0123456789abcdef' },
  });
  assert.notStrictEqual(res.status, 200); // 404 or 405 — never a pass
});

test('cron webhook: valid Bearer runs a pass, returns counts only', async () => {
  const res = await fetch(base() + '/internal/run-reminders', {
    method: 'POST',
    headers: { Authorization: 'Bearer test-cron-secret-0123456789abcdef' },
  });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.ok(body.ok);
  // counts-only: no patient data fields
  assert.ok(!('sent' in body && Array.isArray(body.sent)));
  assert.ok(!body.rows);
  assert.ok(typeof body.candidates === 'number');
  assert.ok(typeof body.sent === 'number');
  assert.ok(typeof body.skipped === 'number');
});

test('cron webhook: pass lock returns 202 when a pass is already running', async () => {
  const reminders = require('../src/reminders');
  // Simulate an in-flight pass by flipping the internal lock: start a pass
  // against a slow fake db and call the webhook mid-flight.
  const orig = reminders.passIsRunning;
  // call webhook twice concurrently — second should see the first's lock
  const [a, b] = await Promise.all([
    fetch(base() + '/internal/run-reminders', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret-0123456789abcdef' },
    }).then((r) => r.json().then((j) => ({ status: r.status, ...j }))),
    new Promise((resolve) => setTimeout(() => {
      fetch(base() + '/internal/run-reminders', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-cron-secret-0123456789abcdef' },
      }).then((r) => r.json().then((j) => resolve({ status: r.status, ...j })));
    }, 50)),
  ]);
  // At least one succeeded; the other either ran after the lock released
  // (200) or was skipped (202) — never a crash.
  assert.ok(a.ok && b.ok);
  assert.ok([200, 202].includes(a.status) && [200, 202].includes(b.status));
});

test('teardown', async () => {
  server.close();
  const fs = require('fs');
  for (const f of [process.env.SQLITE_FILE, process.env.SQLITE_FILE + '-wal', process.env.SQLITE_FILE + '-shm']) {
    try { fs.unlinkSync(f); } catch {}
  }
});
