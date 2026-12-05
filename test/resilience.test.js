'use strict';

// Point-7 tests: retry helper with simulated connection failures, scheduler
// interval config, and DB-free /health. No real DB, no real sends.

const test = require('node:test');
const assert = require('node:assert');
const { PostgresDb } = require('../src/db');

function makePgDb() {
  // Construct without a real connection; we only use the retry helpers.
  const db = Object.create(PostgresDb.prototype);
  return db;
}

test('retry helper: recovers after simulated connection failures', async () => {
  const db = makePgDb();
  let calls = 0;
  const fn = async () => {
    calls++;
    if (calls < 3) {
      const e = new Error('Connection terminated unexpectedly');
      e.code = 'ECONNRESET';
      throw e;
    }
    return 'ok';
  };
  const sleeps = [];
  const result = await db._withRetry(fn, (ms) => { sleeps.push(ms); });
  assert.strictEqual(result, 'ok');
  assert.strictEqual(calls, 3);
  assert.deepStrictEqual(sleeps, [1000, 2000]); // backoff between the 3 calls
});

test('retry helper: exhausts retries and throws after persistent failure', async () => {
  const db = makePgDb();
  let calls = 0;
  const fn = async () => {
    calls++;
    const e = new Error('connection timeout');
    throw e;
  };
  await assert.rejects(() => db._withRetry(fn, () => {}));
  assert.strictEqual(calls, 5); // 1 initial + 4 retries
});

test('retry helper: non-connection errors are NOT retried', async () => {
  const db = makePgDb();
  let calls = 0;
  const fn = async () => {
    calls++;
    const e = new Error('syntax error in SQL');
    throw e;
  };
  await assert.rejects(() => db._withRetry(fn, () => {}));
  assert.strictEqual(calls, 1); // failed once, no retry
});

test('retry helper: idle client errors are retryable', async () => {
  const db = makePgDb();
  let calls = 0;
  const fn = async () => {
    calls++;
    if (calls === 1) throw new Error('Idle client cannot be used for another request');
    return 'ok';
  };
  const result = await db._withRetry(fn, () => {});
  assert.strictEqual(result, 'ok');
});

test('scheduler interval: SCHEDULER_MINUTES honoured (15 default, clamped)', () => {
  const { startScheduler } = require('../src/reminders');
  // node-cron validates the expression; we assert the generated cadence
  // by intercepting cron.schedule.
  const cron = require('node-cron');
  const seen = [];
  const origSchedule = cron.schedule;
  cron.schedule = (expr) => { seen.push(expr); return { stop() {} }; };
  try {
    const fakeDb = { listCandidates: () => [] };
    const fakeSender = { mode: 'dryrun', send: async () => ({ ok: true }) };
    delete process.env.SCHEDULER_MINUTES;
    startScheduler(fakeDb, fakeSender, {});
    process.env.SCHEDULER_MINUTES = '20';
    startScheduler(fakeDb, fakeSender, {});
    process.env.SCHEDULER_MINUTES = '0'; // clamp to 1
    startScheduler(fakeDb, fakeSender, {});
    delete process.env.SCHEDULER_MINUTES;
  } finally {
    cron.schedule = origSchedule;
  }
  assert.deepStrictEqual(seen, ['*/15 * * * *', '*/20 * * * *', '*/1 * * * *']);
});

test('due-time logic stays correct with 15-minute cadence', () => {
  const { computeDueReminders } = require('../src/reminders');
  const templates = require('../config/messages.json');
  // Appointment 6 Dec 10:30 MYT -> day-before due 5 Dec 09:00 MYT = 01:00Z.
  // Scheduler passes at 00:45 (before due) send nothing; at 01:15 (after
  // due) the reminder sends — a 15-min cadence only delays within one cycle.
  const appt = {
    id: 1, patient_id: 1, name: 'Pesakit Ujian', phone: '+601200000001',
    status: 'CONFIRMED', opted_out: 0, whatsapp_consent: 1,
    remind_day_before: 1, remind_day_of: 0,
    day_before_sent_at: null, day_of_sent_at: null,
    starts_at: '2026-12-06T02:30:00.000Z',
  };
  const opts = {
    clinicName: 'K', clinicAddress: 'A', templates,
    dayBeforeClockTime: '09:00', dayOfHoursBefore: 3, lang: 'ms',
  };
  opts.nowMs = Date.parse('2026-12-05T00:45:00Z');
  assert.strictEqual(computeDueReminders(appt, opts).length, 0); // not due yet at 00:45
  opts.nowMs = Date.parse('2026-12-05T01:15:00Z');
  assert.strictEqual(computeDueReminders(appt, opts).length, 1); // due at the 01:15 pass
});
