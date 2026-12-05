'use strict';

// All scheduling and display times are Asia/Kuala_Lumpur (MYT, UTC+8, no DST).
// Storage is UTC ISO-8601 strings. This module is the single place where the
// timezone offset is applied, so tests can pin behavior across day boundaries.

const MYT_OFFSET_MINUTES = 480; // UTC+8

function mytParts(date = new Date()) {
  const shifted = new Date(date.getTime() + MYT_OFFSET_MINUTES * 60000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay(), // 0=Sun .. 6=Sat
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

// 'YYYY-MM-DD' for a Date in MYT
function mytDateStr(date = new Date()) {
  const p = mytParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

// 'YYYY-MM-DD' + 'HH:MM' in MYT -> UTC ISO string
function mytToUtcIso(dateStr, timeStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  const t = /^(\d{1,2}):(\d{2})$/.exec(timeStr || '');
  if (!m || !t) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const hh = Number(t[1]), mm = Number(t[2]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, hh, mm) - MYT_OFFSET_MINUTES * 60000;
  return new Date(ms).toISOString();
}

// UTC ISO (or Date) -> 'YYYY-MM-DD' and 'HH:MM' in MYT. Throws with the bad
// value on invalid input so bugs surface loudly instead of null-crashing
// downstream (learned the hard way with pg Date columns).
function utcIsoToMyt(iso) {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`utcIsoToMyt: invalid time value: ${JSON.stringify(String(iso)).slice(0, 80)}`);
  }
  const p = mytParts(d);
  return { date: `${p.year}-${pad2(p.month)}-${pad2(p.day)}`, time: `${pad2(p.hour)}:${pad2(p.minute)}` };
}

const DAY_NAMES_MS = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'];
const DAY_NAMES_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Human date 'Hari, 3 Dis 2026'
function formatMytDate(iso, lang = 'ms') {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`formatMytDate: invalid time value: ${JSON.stringify(String(iso)).slice(0, 80)}`);
  }
  const p = mytParts(d);
  const months = lang === 'ms' ? MONTHS_MS : MONTHS_EN;
  const days = lang === 'ms' ? DAY_NAMES_MS : DAY_NAMES_EN;
  return `${days[p.weekday]}, ${p.day} ${months[p.month - 1]} ${p.year}`;
}

const MONTHS_MS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Due-time calculation for the day-before reminder: at the configured MYT
// clock time (e.g. 09:00) on the calendar day before the appointment (MYT).
function dayBeforeDueIso(appointmentStartIso, reminderClockTime) {
  const start = utcIsoToMyt(appointmentStartIso); // throws loudly on bad input
  // Construct the previous MYT calendar day at reminderClockTime.
  const [y, mo, d] = start.date.split('-').map(Number);
  const prevDayMs = Date.UTC(y, mo - 1, d - 1);
  const p = mytParts(new Date(prevDayMs));
  return mytToUtcIso(`${p.year}-${pad2(p.month)}-${pad2(p.day)}`, reminderClockTime);
}

// Day-of reminder: N hours before the appointment start.
function dayOfDueIso(appointmentStartIso, hoursBefore) {
  const t = new Date(appointmentStartIso).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t - hoursBefore * 3600000).toISOString();
}

// For demo fast-forward: pretend "now" is this instant when computing dues.
function isDue(dueIso, nowMs) {
  if (!dueIso) return false;
  return new Date(dueIso).getTime() <= nowMs;
}

module.exports = {
  MYT_OFFSET_MINUTES,
  mytParts,
  mytDateStr,
  mytToUtcIso,
  utcIsoToMyt,
  formatMytDate,
  dayBeforeDueIso,
  dayOfDueIso,
  isDue,
  pad2,
};
