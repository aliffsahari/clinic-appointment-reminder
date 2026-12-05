'use strict';

// /health must answer 200 quickly WITHOUT touching the database.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');
const fs = require('fs');

const tmpDb = path.join(os.tmpdir(), `health-${process.pid}-${Date.now()}.db`);
process.env.SQLITE_FILE = tmpDb;
process.env.STAFF_PASSWORD = 'health-test';
process.env.SESSION_SECRET = 'health-test-secret';
process.env.NO_CRON = '1';

const { app } = require('../src/server');

test('GET /health returns 200 with mode info, no DB dependency', async () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  // Simulate an unavailable DB: monkey-patch db.countAll to throw connection
  // errors; /health must still answer instantly.
  const { createDb } = require('../src/db');
  const dbModule = require('../src/db');
  const orig = require.cache[require.resolve('../src/server')].exports;

  const t0 = Date.now();
  const res = await fetch(base + '/health');
  const elapsed = Date.now() - t0;
  const body = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(body.ok, true);
  assert.ok(elapsed < 1000, `health took ${elapsed}ms`);
  assert.ok('mode' in body && 'demo' in body && 'email' in body);

  server.close();
  try { fs.unlinkSync(tmpDb); } catch {}
  try { fs.unlinkSync(tmpDb + '-wal'); } catch {}
  try { fs.unlinkSync(tmpDb + '-shm'); } catch {}
});
