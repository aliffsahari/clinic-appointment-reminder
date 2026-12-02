'use strict';

// Seed script. Creates obviously-fake sample data for the demo instance.
// NEVER load real patient data here. Names are "Pesakit Contoh N" and phones
// are in the reserved 6012-000-00xx range.
//
// Usage:
//   node scripts/seed.js          # add seed rows (idempotent-ish)
//   node scripts/seed.js --reset  # delete the database file first (demo only)

const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });

const dataDir = path.join(ROOT, 'data');
const dbFile = process.env.SQLITE_FILE || path.join(dataDir, 'clinic.db');

if (process.argv.includes('--reset')) {
  if (process.env.DEMO_MODE !== 'true' && !process.argv.includes('--force')) {
    console.error('Refusing to reset without DEMO_MODE=true (or --force).');
    process.exit(1);
  }
  // Empty the tables via SQL instead of deleting the file: deleting fails
  // with EBUSY when the server is running and holding the file open.
  const Database = require('better-sqlite3');
  const con = new Database(dbFile);
  con.pragma('journal_mode = WAL');
  con.exec('DELETE FROM message_log; DELETE FROM appointments; DELETE FROM patients;');
  con.close();
  console.log('[seed] tables emptied (server may keep running)');
}

const { createDb } = require(path.join(ROOT, 'src', 'db'));
const t = require(path.join(ROOT, 'src', 'timeutil'));

const db = createDb({ sqliteFile: dbFile });

// Seed: appointments spread relative to "now" so the demo shows Today,
// Tomorrow and fast-forwardable reminders.
const mytNow = new Date(Date.now() + 8 * 3600000);
const todayStr = t.mytDateStr(new Date());
const tomorrow = new Date(new Date(t.mytToUtcIso(todayStr, '00:00')).getTime() + 24 * 3600000);
const tomorrowStr = t.mytDateStr(new Date(tomorrow.getTime() + 8 * 3600000));
const dayAfter = new Date(new Date(t.mytToUtcIso(todayStr, '00:00')).getTime() + 48 * 3600000);
const dayAfterStr = t.mytDateStr(new Date(dayAfter.getTime() + 8 * 3600000));

const SEED = [
  { name: 'Pesakit Contoh 1', phone: '+601200000001', service: 'Konsultasi Am', date: todayStr, time: '10:00', rb: 0, rd: 1, status: 'CONFIRMED' },
  { name: 'Pesakit Contoh 2', phone: '+601200000002', service: 'Vaksinasi', date: todayStr, time: '14:30', rb: 0, rd: 0, status: 'CONFIRMED' },
  { name: 'Pesakit Contoh 3', phone: '+601200000003', service: 'Rawatan Susulan', date: tomorrowStr, time: '09:15', rb: 1, rd: 1, status: 'CONFIRMED' },
  { name: 'Pesakit Contoh 4', phone: '+601200000004', service: 'Konsultasi Am', date: tomorrowStr, time: '20:45', rb: 1, rd: 0, status: 'CONFIRMED' },
  { name: 'Pesakit Contoh 5', phone: '+601200000005', service: 'Vaksinasi', date: dayAfterStr, time: '11:00', rb: 0, rd: 1, status: 'CONFIRMED' },
  { name: 'Pesakit Contoh 6', phone: '+601200000006', service: 'Konsultasi Am', date: todayStr, time: '08:00', rb: 0, rd: 0, status: 'DONE' },
];

let added = 0;
for (const s of SEED) {
  const existing = db.getPatientByPhone(s.phone);
  if (existing) continue;
  const pid = db.upsertPatient({ name: s.name, phone: s.phone, whatsapp_consent: true });
  const startsAt = t.mytToUtcIso(s.date, s.time);
  const id = db.insertAppointment({
    patient_id: pid,
    service: s.service,
    starts_at: startsAt,
    remind_day_before: !!s.rb,
    remind_day_of: !!s.rd,
    status: s.status,
    confirmed_by: 'seed',
  });
  if (s.status === 'DONE') db.updateAppointmentFields(id, { status: 'DONE' });
  added++;
}

const counts = db.countAll();
console.log(`[seed] added ${added} rows. totals: patients=${counts.patients} appointments=${counts.appointments}`);
