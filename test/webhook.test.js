'use strict';

// Tests for the cron webhook: auth, lock, EMPTY bodies (204/202/401/500),
// and never HTML regardless of Accept header.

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
const AUTH = { Authorization: 'Bearer test-cron-secret-0123456789abcdef' };

test('cron webhook: POST without auth is 401 with EMPTY body', async () => {
  const res = await fetch(base() + '/internal/run-reminders', { method: 'POST' });
  assert.strictEqual(res.status, 401);
  const body = await res.text();
  assert.strictEqual(body.length, 0, `expected empty body, got "${body.slice(0, 50)}"`);
});

test('cron webhook: wrong Bearer token is 401 with EMPTY body', async () => {
  const res = await fetch(base() + '/internal/run-reminders', {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-secret' },
  });
  assert.strictEqual(res.status, 401);
  assert.strictEqual((await res.text()).length, 0);
});

test('cron webhook: GET is 404 (never triggers a pass)', async () => {
  const res = await fetch(base() + '/internal/run-reminders', { headers: AUTH });
  assert.strictEqual(res.status, 404);
});

test('cron webhook: valid Bearer returns 204 with EMPTY body', async () => {
  const res = await fetch(base() + '/internal/run-reminders', {
    method: 'POST',
    headers: { ...AUTH, Accept: 'text/html' }, // browser-like Accept must NOT get HTML
  });
  assert.strictEqual(res.status, 204);
  const body = await res.text();
  assert.strictEqual(body.length, 0);
  assert.ok(!/<html/i.test(body));
});

test('cron webhook: no session cookies are set on the response', async () => {
  const res = await fetch(base() + '/internal/run-reminders', { method: 'POST' });
  const cookies = res.headers.getSetCookie();
  // 401 path should mint NO cookies at all (route is before session mw).
  assert.strictEqual(cookies.length, 0);
});

test('cron webhook: concurrent calls resolve fine (204/202 or 429 rate-limit), never crash', async () => {
  const [a, b] = await Promise.all([
    fetch(base() + '/internal/run-reminders', { method: 'POST', headers: AUTH }),
    new Promise((resolve) => setTimeout(() => {
      fetch(base() + '/internal/run-reminders', { method: 'POST', headers: AUTH })
        .then(resolve);
    }, 30)),
  ]);
  // First: pass ran (204) or lock-skip (202). Second: same, or 429 if the
  // rate limiter (5/min) counts both — all acceptable, never a 500.
  assert.ok([204, 202].includes(a.status), 'first: ' + a.status);
  assert.ok([204, 202, 429].includes(b.status), 'second: ' + b.status);
});

test('teardown', async () => {
  server.close();
  const fs = require('fs');
  for (const f of [process.env.SQLITE_FILE, process.env.SQLITE_FILE + '-wal', process.env.SQLITE_FILE + '-shm']) {
    try { fs.unlinkSync(f); } catch {}
  }
});
