'use strict';

// Database interface. Two adapters implement the same small API:
//  - sqlite (better-sqlite3) for local runs and demo
//  - postgres (pg) via DATABASE_URL for hosts without a persistent disk
//
// Every method is synchronous-shaped from the caller's view; the pg adapter
// is loaded lazily so local installs never require a Postgres connection.
//
// The interface intentionally mirrors exactly the queries the app needs —
// no generic ORM. Data model has NO diagnosis/symptom/IC/address fields.

const fs = require('fs');
const path = require('path');

const SCHEMA_SQLITE = `
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT,
  whatsapp_consent INTEGER NOT NULL DEFAULT 0,
  consent_at TEXT,
  opted_out INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  service TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'CONFIRMED',
  remind_day_before INTEGER NOT NULL DEFAULT 0,
  remind_day_of INTEGER NOT NULL DEFAULT 0,
  day_before_sent_at TEXT,
  day_of_sent_at TEXT,
  wa_day_before_sent_at TEXT,
  wa_day_of_sent_at TEXT,
  email_day_before_sent_at TEXT,
  email_day_of_sent_at TEXT,
  confirmed_by TEXT,
  confirmed_at TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_appt_starts ON appointments(starts_at);
CREATE INDEX IF NOT EXISTS idx_appt_status ON appointments(status);
CREATE TABLE IF NOT EXISTS message_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER,
  patient_id INTEGER,
  template TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'out',
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reminders_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  due_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE(appointment_id, kind)
);
`;

// pg returns timestamptz columns as JS Date objects; SQLite returns strings.
// Normalise at the DB boundary so every caller always receives UTC ISO
// strings (or null), on both adapters. Also converts pg booleans to 0/1 so
// row consumers see one shape everywhere.
function normaliseRow(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else if (typeof v === 'boolean') out[k] = v ? 1 : 0;
    else out[k] = v;
  }
  return out;
}

function normaliseRows(rows) {
  return (rows || []).map(normaliseRow);
}

class SqliteDb {
  constructor(file) {
    const Database = require('better-sqlite3');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(SCHEMA_SQLITE);
    // Migrations for databases created before a column existed. SQLite has
    // no ADD COLUMN IF NOT EXISTS, so check first. Safe to run repeatedly.
    const pCols = this.db.prepare('PRAGMA table_info(patients)').all().map((c) => c.name);
    if (!pCols.includes('email')) {
      this.db.exec('ALTER TABLE patients ADD COLUMN email TEXT');
    }
    const cols = this.db.prepare('PRAGMA table_info(appointments)').all().map((c) => c.name);
    for (const [col, after] of [
      ['wa_day_before_sent_at', 'day_of_sent_at'],
      ['wa_day_of_sent_at', 'wa_day_before_sent_at'],
      ['email_day_before_sent_at', 'wa_day_of_sent_at'],
      ['email_day_of_sent_at', 'email_day_before_sent_at'],
    ]) {
      if (!cols.includes(col)) {
        this.db.exec(`ALTER TABLE appointments ADD COLUMN ${col} TEXT`);
      }
    }
    // Legacy single-flag migration: copy old combined flags into the
    // per-channel flags so existing rows keep their sent state for both.
    this.db.exec(`UPDATE appointments SET
      wa_day_before_sent_at = COALESCE(wa_day_before_sent_at, day_before_sent_at),
      wa_day_of_sent_at = COALESCE(wa_day_of_sent_at, day_of_sent_at),
      email_day_before_sent_at = COALESCE(email_day_before_sent_at, day_before_sent_at),
      email_day_of_sent_at = COALESCE(email_day_of_sent_at, day_of_sent_at)`);
  }

  // NOTE: all methods are async so both adapters expose the IDENTICAL
  // interface — call sites always await, on SQLite and Postgres alike.
  async upsertPatient({ name, phone, whatsapp_consent, email }) {
    const now = new Date().toISOString();
    const emailNorm = email ? String(email).trim().toLowerCase() : null;
    const row = this.db
      .prepare('SELECT id FROM patients WHERE phone = ?')
      .get(phone);
    if (row) {
      if (whatsapp_consent) {
        this.db
          .prepare(
            'UPDATE patients SET name = ?, email = COALESCE(?, email), whatsapp_consent = 1, consent_at = COALESCE(consent_at, ?) WHERE id = ?'
          )
          .run(name, emailNorm, now, row.id);
      } else {
        this.db.prepare('UPDATE patients SET name = ?, email = COALESCE(?, email) WHERE id = ?').run(name, emailNorm, row.id);
      }
      return row.id;
    }
    const ins = this.db
      .prepare(
        'INSERT INTO patients (name, phone, email, whatsapp_consent, consent_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(name, phone, emailNorm, whatsapp_consent ? 1 : 0, whatsapp_consent ? now : null, now);
    return ins.lastInsertRowid;
  }

  async getPatientByPhone(phone) {
    return normaliseRow(this.db.prepare('SELECT * FROM patients WHERE phone = ?').get(phone)) || null;
  }

  async setPatientOptedOut(phone, optedOut) {
    this.db.prepare('UPDATE patients SET opted_out = ? WHERE phone = ?').run(optedOut ? 1 : 0, phone);
  }

  async insertAppointment(a) {
    const ins = this.db
      .prepare(
        `INSERT INTO appointments
         (patient_id, service, starts_at, status, remind_day_before, remind_day_of, confirmed_by, confirmed_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        a.patient_id, a.service, a.starts_at, a.status || 'CONFIRMED',
        a.remind_day_before ? 1 : 0, a.remind_day_of ? 1 : 0,
        a.confirmed_by || 'staff', a.confirmed_at || new Date().toISOString(), a.notes || null
      );
    return ins.lastInsertRowid;
  }

  async getAppointment(id) {
    return normaliseRow(
      this.db
        .prepare(
          `SELECT a.*, p.name, p.phone, p.email, p.opted_out, p.whatsapp_consent
           FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`
        )
        .get(id)
    ) || null;
  }

  async updateAppointmentFields(id, fields) {
    const allowed = ['starts_at', 'status', 'remind_day_before', 'remind_day_of', 'day_before_sent_at', 'day_of_sent_at', 'notes', 'service'];
    const sets = [];
    const vals = [];
    for (const k of allowed) {
      if (k in fields) {
        sets.push(`${k} = ?`);
        vals.push(typeof fields[k] === 'boolean' ? (fields[k] ? 1 : 0) : fields[k]);
      }
    }
    if (!sets.length) return;
    vals.push(id);
    this.db.prepare(`UPDATE appointments SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }

  // Rows the scheduler may act on now. All filtering happens in SQL except
  // due-time math which is done in JS (timezone logic lives in timeutil).
  async listCandidates(nowIso) {
    return normaliseRows(
      this.db
        .prepare(
          `SELECT a.*, p.name, p.phone, p.email, p.opted_out, p.whatsapp_consent
           FROM appointments a JOIN patients p ON p.id = a.patient_id
           WHERE a.status = 'CONFIRMED'
             AND p.opted_out = 0
             AND p.whatsapp_consent = 1
             AND a.starts_at > ?
             AND (a.remind_day_before = 1 OR a.remind_day_of = 1)`
        )
        .all(nowIso)
    );
  }

  async listAppointments({ from, to, statuses }) {
    let sql = `SELECT a.*, p.name, p.phone, p.email, p.opted_out
               FROM appointments a JOIN patients p ON p.id = a.patient_id`;
    const conds = [];
    const vals = [];
    if (from) { conds.push('a.starts_at >= ?'); vals.push(from); }
    if (to) { conds.push('a.starts_at < ?'); vals.push(to); }
    if (statuses && statuses.length) {
      conds.push(`a.status IN (${statuses.map(() => '?').join(',')})`);
      vals.push(...statuses);
    }
    if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
    sql += ' ORDER BY a.starts_at ASC';
    return normaliseRows(this.db.prepare(sql).all(...vals));
  }

  async searchAppointments(q) {
    const like = `%${q}%`;
    return normaliseRows(
      this.db
        .prepare(
          `SELECT a.*, p.name, p.phone, p.email, p.opted_out
           FROM appointments a JOIN patients p ON p.id = a.patient_id
           WHERE p.name LIKE ? OR p.phone LIKE ?
           ORDER BY a.starts_at DESC LIMIT 50`
        )
        .all(like, like)
    );
  }

  async hasOverlap(startsAtIso, excludeId) {
    // A 30-minute slot guard: any CONFIRMED appointment within [start, start+30min)
    const end = new Date(new Date(startsAtIso).getTime() + 30 * 60000).toISOString();
    const row = excludeId
      ? this.db.prepare(`SELECT id FROM appointments WHERE status='CONFIRMED' AND starts_at >= ? AND starts_at < ? AND id != ?`).get(startsAtIso, end, excludeId)
      : this.db.prepare(`SELECT id FROM appointments WHERE status='CONFIRMED' AND starts_at >= ? AND starts_at < ?`).get(startsAtIso, end);
    return !!row;
  }

  async logMessage({ appointment_id, patient_id, template, direction = 'out', mode, status, error }) {
    const ins = this.db
      .prepare(
        'INSERT INTO message_log (appointment_id, patient_id, template, direction, mode, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(appointment_id || null, patient_id || null, template, direction, mode, status, error || null, new Date().toISOString());
    return ins.lastInsertRowid;
  }

  async listMessageLog(limit = 200) {
    return normaliseRows(
      this.db
        .prepare(
          `SELECT m.*, p.name, p.phone, p.email AS patient_email FROM message_log m
           LEFT JOIN patients p ON p.id = m.patient_id
           ORDER BY m.created_at DESC LIMIT ?`
        )
        .all(limit)
    );
  }

  // Channel-aware flags: 'wa' and 'email' track each channel independently;
  // the legacy combined flag is set when BOTH channels for that kind are done
  // (or when only one channel applies, e.g. no email address).
  async markReminderSent(appointmentId, kind, channel) {
    const now = new Date().toISOString();
    const ch = channel === 'email' ? 'email' : 'wa';
    const chCol = `${ch}_${kind}_sent_at`;
    if (ch === 'wa') {
      // WhatsApp side is always applicable.
      this.db.prepare(`UPDATE appointments SET ${chCol} = ? WHERE id = ?`).run(now, appointmentId);
    } else {
      this.db.prepare(`UPDATE appointments SET ${chCol} = ? WHERE id = ?`).run(now, appointmentId);
    }
    // Update combined flag if BOTH channels are done (or email not needed).
    const row = this.db.prepare('SELECT email IS NOT NULL AS has_email FROM patients WHERE id = (SELECT patient_id FROM appointments WHERE id = ?)').get(appointmentId);
    const appt = this.db.prepare(`SELECT wa_${kind}_sent_at, email_${kind}_sent_at FROM appointments WHERE id = ?`).get(appointmentId);
    const waDone = !!appt[`wa_${kind}_sent_at`];
    const emailDone = row && row.has_email ? !!appt[`email_${kind}_sent_at`] : true;
    if (waDone && emailDone) {
      const combined = kind === 'day_before' ? 'day_before_sent_at' : 'day_of_sent_at';
      this.db.prepare(`UPDATE appointments SET ${combined} = ? WHERE id = ?`).run(now, appointmentId);
    }
  }

  reminderSentAt(appointment, kind, channel) {
    if (channel === 'wa' || channel === 'email') {
      return appointment[`${channel}_${kind}_sent_at`] || null;
    }
    return kind === 'day_before' ? appointment.day_before_sent_at : appointment.day_of_sent_at;
  }

  async clearReminderFlags(appointmentId) {
    this.db
      .prepare(`UPDATE appointments SET
        day_before_sent_at = NULL, day_of_sent_at = NULL,
        wa_day_before_sent_at = NULL, wa_day_of_sent_at = NULL,
        email_day_before_sent_at = NULL, email_day_of_sent_at = NULL
        WHERE id = ?`)
      .run(appointmentId);
  }

  async countAll() {
    const p = this.db.prepare('SELECT COUNT(*) AS c FROM patients').get().c;
    const a = this.db.prepare('SELECT COUNT(*) AS c FROM appointments').get().c;
    return { patients: p, appointments: a };
  }
}

class PostgresDb {
  constructor(databaseUrl) {
    const { Pool } = require('pg');
    // Neon free tier suspends idle compute; the first connection after a
    // pause can take several seconds (or hiccup). Tune the pool for that:
    // generous connection timeout (fits inside the ~12s retry budget),
    // statement timeout guard, and keep-alive pings via an idle timeout just
    // under Neon's 5-minute suspend window.
    this.pool = new Pool({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 240000,
      max: 5,
      statement_timeout: 15000,
    });
    // Idle clients can be severed server-side (Neon suspend); make the pool
    // drop them instead of handing broken clients to queries.
    this.pool.on('error', (e) => {
      console.warn('[db] idle client error:', e.message);
    });
    // Retry schema init a few times: on a cold Neon the very first query can
    // fail while compute wakes up. The server must not crash-loop on that.
    this.ready = this._initWithRetry();
  }

  // Runtime query wrapper: retried on connection-class errors with
  // exponential backoff (~12s total) so a waking Neon turns into a slow
  // request instead of a 502. Handles idle-client errors too.
  async #q(text, params = []) {
    await this.ready.catch?.(() => {}); // init failure: queries still try
    const RETRYABLE = new Set([
      'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ENOTFOUND',
      'ConnectionTerminated', 'ConnectionError', 'TimeoutError',
    ]);
    const DELAYS = [1000, 2000, 4000, 5000]; // ~12s total with query time
    for (let attempt = 0; attempt <= DELAYS.length; attempt++) {
      try {
        return await this.pool.query(text, params);
      } catch (e) {
        const retryable = RETRYABLE.has(e.code) || RETRYABLE.has(e.constructor?.name) ||
          /connection|terminated|timeout|ECONN|idle client/i.test(e.message || '');
        if (!retryable || attempt === DELAYS.length) throw e;
        console.warn(`[db] query retry ${attempt + 1}/${DELAYS.length}: ${(e.message || '').slice(0, 80)}`);
        await new Promise((r) => setTimeout(r, DELAYS[attempt]));
      }
    }
  }

  // Exposed for unit tests: is this error connection-class (retryable)?
  _isRetryableError(e) {
    const RETRYABLE = new Set([
      'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ENOTFOUND',
      'ConnectionTerminated', 'ConnectionError', 'TimeoutError',
    ]);
    return RETRYABLE.has(e.code) || RETRYABLE.has(e.constructor?.name) ||
      /connection|terminated|timeout|ECONN|idle client/i.test(e.message || '');
  }

  // Exposed for unit tests: run a function through the retry policy with
  // injectable sleep; verifies recovery after simulated failures.
  async _withRetry(fn, sleep = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5)))) {
    const DELAYS = [1000, 2000, 4000, 5000];
    for (let attempt = 0; attempt <= DELAYS.length; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (!this._isRetryableError(e) || attempt === DELAYS.length) throw e;
        await sleep(DELAYS[attempt]);
      }
    }
  }

  async _initWithRetry(attempts = 5) {
    let lastErr;
    for (let i = 1; i <= attempts; i++) {
      try {
        await this._init();
        if (i > 1) console.log(`[db] connected after ${i} attempt(s)`);
        return;
      } catch (e) {
        lastErr = e;
        console.warn(`[db] init attempt ${i}/${attempts} failed: ${e.message}; retrying in 2s...`);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    throw lastErr;
  }

  async _init() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS patients (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
      email TEXT,
      whatsapp_consent BOOLEAN NOT NULL DEFAULT FALSE, consent_at TIMESTAMPTZ,
      opted_out BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL)`);
    // Migration for databases created before the email column existed.
    await this.pool.query('ALTER TABLE patients ADD COLUMN IF NOT EXISTS email TEXT').catch(() => {});
    await this.pool.query(`CREATE TABLE IF NOT EXISTS appointments (
      id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id),
      service TEXT NOT NULL, starts_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'CONFIRMED',
      remind_day_before BOOLEAN NOT NULL DEFAULT FALSE,
      remind_day_of BOOLEAN NOT NULL DEFAULT FALSE,
      day_before_sent_at TIMESTAMPTZ, day_of_sent_at TIMESTAMPTZ,
      wa_day_before_sent_at TIMESTAMPTZ, wa_day_of_sent_at TIMESTAMPTZ,
      email_day_before_sent_at TIMESTAMPTZ, email_day_of_sent_at TIMESTAMPTZ,
      confirmed_by TEXT, confirmed_at TIMESTAMPTZ, notes TEXT)`);
    // Migrations: per-channel flags on pre-existing tables, plus backfill
    // from the legacy combined flags so old rows keep their sent state.
    for (const col of ['wa_day_before_sent_at', 'wa_day_of_sent_at', 'email_day_before_sent_at', 'email_day_of_sent_at']) {
      await this.pool.query(`ALTER TABLE appointments ADD COLUMN IF NOT EXISTS ${col} TIMESTAMPTZ`).catch(() => {});
    }
    await this.pool.query(`UPDATE appointments SET
      wa_day_before_sent_at = COALESCE(wa_day_before_sent_at, day_before_sent_at),
      wa_day_of_sent_at = COALESCE(wa_day_of_sent_at, day_of_sent_at),
      email_day_before_sent_at = COALESCE(email_day_before_sent_at, day_before_sent_at),
      email_day_of_sent_at = COALESCE(email_day_of_sent_at, day_of_sent_at)`).catch(() => {});
    await this.pool.query('CREATE INDEX IF NOT EXISTS idx_appt_starts ON appointments(starts_at)');
    await this.pool.query(`CREATE TABLE IF NOT EXISTS message_log (
      id SERIAL PRIMARY KEY, appointment_id INTEGER, patient_id INTEGER,
      template TEXT NOT NULL, direction TEXT NOT NULL DEFAULT 'out', mode TEXT NOT NULL,
      status TEXT NOT NULL, error TEXT, created_at TIMESTAMPTZ NOT NULL)`);
  }

  async upsertPatient({ name, phone, whatsapp_consent, email }) {
    const now = new Date().toISOString();
    const emailNorm = email ? String(email).trim().toLowerCase() : null;
    const r = await this.#q(
      `INSERT INTO patients (name, phone, email, whatsapp_consent, consent_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (phone) DO UPDATE SET
         name = EXCLUDED.name,
         email = COALESCE(EXCLUDED.email, patients.email),
         whatsapp_consent = patients.whatsapp_consent OR EXCLUDED.whatsapp_consent,
         consent_at = COALESCE(patients.consent_at, EXCLUDED.consent_at)
       RETURNING id`,
      [name, phone, emailNorm, !!whatsapp_consent, whatsapp_consent ? now : null, now]
    );
    return r.rows[0].id;
  }

  async getPatientByPhone(phone) {
    const r = await this.#q('SELECT * FROM patients WHERE phone = $1', [phone]);
    return normaliseRow(r.rows[0]) || null;
  }

  async setPatientOptedOut(phone, optedOut) {
    await this.#q('UPDATE patients SET opted_out = $1 WHERE phone = $2', [optedOut, phone]);
  }

  async insertAppointment(a) {
    const r = await this.#q(
      `INSERT INTO appointments (patient_id, service, starts_at, status, remind_day_before,
        remind_day_of, confirmed_by, confirmed_at, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [a.patient_id, a.service, a.starts_at, a.status || 'CONFIRMED', !!a.remind_day_before,
       !!a.remind_day_of, a.confirmed_by || 'staff', a.confirmed_at || new Date().toISOString(), a.notes || null]
    );
    return r.rows[0].id;
  }

  async getAppointment(id) {
    const r = await this.#q(
      `SELECT a.*, p.name, p.phone, p.email, p.opted_out, p.whatsapp_consent
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1`, [id]);
    return normaliseRow(r.rows[0]) || null;
  }

  async updateAppointmentFields(id, fields) {
    const allowed = ['starts_at', 'status', 'remind_day_before', 'remind_day_of', 'day_before_sent_at', 'day_of_sent_at', 'notes', 'service'];
    const sets = [];
    const vals = [];
    let i = 1;
    for (const k of allowed) {
      if (k in fields) { sets.push(`${k} = $${i++}`); vals.push(fields[k]); }
    }
    if (!sets.length) return;
    vals.push(id);
    await this.#q(`UPDATE appointments SET ${sets.join(', ')} WHERE id = $${i}`, vals);
  }

  async listCandidates(nowIso) {
    const r = await this.#q(
      `SELECT a.*, p.name, p.phone, p.email, p.opted_out, p.whatsapp_consent
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.status = 'CONFIRMED' AND p.opted_out = FALSE AND p.whatsapp_consent = TRUE
         AND a.starts_at > $1 AND (a.remind_day_before = TRUE OR a.remind_day_of = TRUE)`,
      [nowIso]);
    return normaliseRows(r.rows);
  }

  async listAppointments({ from, to, statuses }) {
    const conds = [];
    const vals = [];
    let i = 1;
    if (from) { conds.push(`a.starts_at >= $${i++}`); vals.push(from); }
    if (to) { conds.push(`a.starts_at < $${i++}`); vals.push(to); }
    if (statuses && statuses.length) {
      conds.push(`a.status = ANY($${i++})`);
      vals.push(statuses);
    }
    let sql = `SELECT a.*, p.name, p.phone, p.opted_out
               FROM appointments a JOIN patients p ON p.id = a.patient_id`;
    if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
    sql += ' ORDER BY a.starts_at ASC';
    const r = await this.#q(sql, vals);
    return normaliseRows(r.rows);
  }

  async searchAppointments(q) {
    const r = await this.#q(
      `SELECT a.*, p.name, p.phone, p.opted_out
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE p.name ILIKE $1 OR p.phone ILIKE $1
       ORDER BY a.starts_at DESC LIMIT 50`, [`%${q}%`]);
    return normaliseRows(r.rows);
  }

  async hasOverlap(startsAtIso, excludeId) {
    const end = new Date(new Date(startsAtIso).getTime() + 30 * 60000).toISOString();
    const r = excludeId
      ? await this.#q(`SELECT id FROM appointments WHERE status='CONFIRMED' AND starts_at >= $1 AND starts_at < $2 AND id != $3`, [startsAtIso, end, excludeId])
      : await this.#q(`SELECT id FROM appointments WHERE status='CONFIRMED' AND starts_at >= $1 AND starts_at < $2`, [startsAtIso, end]);
    return r.rows.length > 0;
  }

  async logMessage(m) {
    const r = await this.#q(
      `INSERT INTO message_log (appointment_id, patient_id, template, direction, mode, status, error, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [m.appointment_id || null, m.patient_id || null, m.template, m.direction || 'out', m.mode, m.status, m.error || null, new Date().toISOString()]);
    return r.rows[0].id;
  }

  async listMessageLog(limit = 200) {
    const r = await this.#q(
      `SELECT m.*, p.name, p.phone, p.email AS patient_email FROM message_log m
       LEFT JOIN patients p ON p.id = m.patient_id
       ORDER BY m.created_at DESC LIMIT $1`, [limit]);
    return normaliseRows(r.rows);
  }

  async markReminderSent(appointmentId, kind, channel) {
    const now = new Date().toISOString();
    const ch = channel === 'email' ? 'email' : 'wa';
    const chCol = `${ch}_${kind}_sent_at`;
    await this.#q(`UPDATE appointments SET ${chCol} = $1 WHERE id = $2`, [now, appointmentId]);
    // Combined flag when BOTH channels are done (or email not needed).
    const r = await this.#q(
      `SELECT a.wa_day_before_sent_at, a.wa_day_of_sent_at,
              a.email_day_before_sent_at, a.email_day_of_sent_at, p.email IS NOT NULL AS has_email
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1`, [appointmentId]);
    const row = r.rows[0];
    const waDone = row ? !!row[`wa_${kind}_sent_at`] : false;
    const emailDone = row ? (row.has_email ? !!row[`email_${kind}_sent_at`] : true) : false;
    if (waDone && emailDone) {
      const combined = kind === 'day_before' ? 'day_before_sent_at' : 'day_of_sent_at';
      await this.#q(`UPDATE appointments SET ${combined} = $1 WHERE id = $2`, [now, appointmentId]);
    }
  }

  reminderSentAt(appointment, kind, channel) {
    if (channel === 'wa' || channel === 'email') {
      return appointment[`${channel}_${kind}_sent_at`] || null;
    }
    return kind === 'day_before' ? appointment.day_before_sent_at : appointment.day_of_sent_at;
  }

  async clearReminderFlags(appointmentId) {
    await this.#q(`UPDATE appointments SET
      day_before_sent_at = NULL, day_of_sent_at = NULL,
      wa_day_before_sent_at = NULL, wa_day_of_sent_at = NULL,
      email_day_before_sent_at = NULL, email_day_of_sent_at = NULL
      WHERE id = $1`, [appointmentId]);
  }

  async countAll() {
    const p = await this.#q('SELECT COUNT(*) AS c FROM patients');
    const a = await this.#q('SELECT COUNT(*) AS c FROM appointments');
    return { patients: Number(p.rows[0].c), appointments: Number(a.rows[0].c) };
  }
}

function createDb(opts = {}) {
  if (process.env.DATABASE_URL) {
    return new PostgresDb(process.env.DATABASE_URL);
  }
  const file = opts.sqliteFile || process.env.SQLITE_FILE || path.join(process.cwd(), 'data', 'clinic.db');
  return new SqliteDb(file);
}

// Startup helper: awaits async adapters (Postgres) so the schema exists
// before the server accepts requests. SQLite resolves immediately.
async function initDb(db) {
  if (db && typeof db.ready === 'object' && typeof db.ready.then === 'function') {
    await db.ready;
  }
  return db;
}

module.exports = { createDb, initDb, SqliteDb, PostgresDb };
