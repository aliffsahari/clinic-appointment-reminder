'use strict';

const test = require('node:test');
const assert = require('node:assert');
const t = require('../src/timeutil');

test('mytToUtcIso converts MYT to UTC (+8 offset)', () => {
  // 2026-12-05 10:30 MYT == 2026-12-05 02:30 UTC
  assert.strictEqual(t.mytToUtcIso('2026-12-05', '10:30'), '2026-12-05T02:30:00.000Z');
});

test('utcIsoToMyt round-trips', () => {
  const iso = t.mytToUtcIso('2026-12-05', '10:30');
  const back = t.utcIsoToMyt(iso);
  assert.strictEqual(back.date, '2026-12-05');
  assert.strictEqual(back.time, '10:30');
});

test('appointment just after midnight MYT', () => {
  // 00:15 MYT on 2026-12-06 == 16:15 UTC on 2026-12-05
  const iso = t.mytToUtcIso('2026-12-06', '00:15');
  assert.strictEqual(iso, '2026-12-05T16:15:00.000Z');
  const back = t.utcIsoToMyt(iso);
  assert.strictEqual(back.date, '2026-12-06');
  assert.strictEqual(back.time, '00:15');
});

test('day-before due: appointment on 6 Dec MYT -> reminder due 5 Dec 09:00 MYT', () => {
  const appt = t.mytToUtcIso('2026-12-06', '00:15'); // just after midnight
  const due = t.dayBeforeDueIso(appt, '09:00');
  // 5 Dec 09:00 MYT == 5 Dec 01:00 UTC
  assert.strictEqual(due, '2026-12-05T01:00:00.000Z');
});

test('day-before due across month boundary', () => {
  const appt = t.mytToUtcIso('2026-12-01', '09:00');
  const due = t.dayBeforeDueIso(appt, '09:00');
  assert.strictEqual(due, '2026-11-30T01:00:00.000Z');
});

test('day-before due across year boundary', () => {
  const appt = t.mytToUtcIso('2027-01-01', '00:15');
  const due = t.dayBeforeDueIso(appt, '09:00');
  assert.strictEqual(due, '2026-12-31T01:00:00.000Z');
});

test('day-of due: N hours before', () => {
  const appt = t.mytToUtcIso('2026-12-06', '10:30'); // 02:30 UTC
  const due = t.dayOfDueIso(appt, 3);
  assert.strictEqual(new Date(due).getTime(), new Date(appt).getTime() - 3 * 3600000);
});

test('isDue comparisons', () => {
  const due = '2026-12-05T01:00:00.000Z';
  assert.strictEqual(t.isDue(due, Date.parse('2026-12-05T00:59:59Z')), false);
  assert.strictEqual(t.isDue(due, Date.parse('2026-12-05T01:00:00Z')), true);
  assert.strictEqual(t.isDue(due, Date.parse('2026-12-06T01:00:00Z')), true);
  assert.strictEqual(t.isDue(null, Date.now()), false);
});
