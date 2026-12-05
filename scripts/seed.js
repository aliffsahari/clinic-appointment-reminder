'use strict';

// Seed script. Creates obviously-fake sample data for the demo instance.
// NEVER load real patient data here. Names are "Pesakit Contoh N" and phones
// are in the reserved 6012-000-00xx range.
//
// Usage:
//   node scripts/seed.js          # add seed rows (idempotent: skips existing)
//   node scripts/seed.js --reset  # empty tables first (demo only), then seed
//
// Safe to run repeatedly on BOTH adapters (SQLite local, Postgres via
// DATABASE_URL). Server startup calls this for demo instances when the
// database is empty, so judges always see data after an ephemeral reset.

const path = require('path');

const ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });

const { createDb, initDb } = require(path.join(ROOT, 'src', 'db'));
const t = require(path.join(ROOT, 'src', 'timeutil'));

const RESET_SENTINEL = process.argv.includes('--reset');

async function main() {
  if (RESET_SENTINEL) {
    if (process.env.DEMO_MODE !== 'true' && !process.argv.includes('--force')) {
      console.error('Refusing to reset without DEMO_MODE=true (or --force).');
      process.exit(1);
    }
  }

  const db = createDb();
  await initDb(db); // Postgres: schema created; SQLite: immediate

  if (RESET_SENTINEL) {
    if (db.constructor.name === 'PostgresDb') {
      await db.pool.query('DELETE FROM message_log; DELETE FROM appointments; DELETE FROM patients;');
    } else {
      db.db.exec('DELETE FROM message_log; DELETE FROM appointments; DELETE FROM patients;');
    }
    console.log('[seed] tables emptied');
  }

  // Demo instances re-seed when empty (startup calls this script without
  // --reset; only fill when there are no appointments at all).
  const counts = await Promise.resolve(db.countAll());
  if (counts.appointments === 0 && !process.argv.includes('--no-seed')) {
    await seed(db);
  } else if (!RESET_SENTINEL) {
    console.log(`[seed] skipped: database already has ${counts.appointments} appointments`);
  }
}

async function seed(db) {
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
    const existing = await Promise.resolve(db.getPatientByPhone(s.phone));
    if (existing) continue;
    const pid = await Promise.resolve(db.upsertPatient({ name: s.name, phone: s.phone, whatsapp_consent: true }));
    const startsAt = t.mytToUtcIso(s.date, s.time);
    const id = await Promise.resolve(db.insertAppointment({
      patient_id: pid,
      service: s.service,
      starts_at: startsAt,
      remind_day_before: !!s.rb,
      remind_day_of: !!s.rd,
      status: s.status,
      confirmed_by: 'seed',
    }));
    if (s.status === 'DONE') await Promise.resolve(db.updateAppointmentFields(id, { status: 'DONE' }));
    added++;
  }

  const counts = await Promise.resolve(db.countAll());
  console.log(`[seed] added ${added} rows. totals: patients=${counts.patients} appointments=${counts.appointments}`);
}

// Support both `node scripts/seed.js` (run directly) and require() from the
// server startup (which awaits the returned promise).
module.exports = main().catch((e) => {
  console.error('[seed] failed:', e.message);
  if (require.main === module) process.exit(1);
  throw e;
});
if (require.main === module) {
  module.exports.then(() => process.exit(0)).catch(() => process.exit(1));
}
