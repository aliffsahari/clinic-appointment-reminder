'use strict';

// Email sending layer (optional channel). Uses SMTP via nodemailer when
// SMTP_HOST/SMTP_USER/SMTP_PASS are configured; otherwise behaves like
// dryrun (logs the attempt, no real send). Email is the clinic's own
// account, so unlike WhatsApp there is no automation-ban risk and the
// scheduler may send these automatically.

class EmailSender {
  constructor(db, env = process.env) {
    this.db = db;
    this.host = env.SMTP_HOST || '';
    this.port = Number(env.SMTP_PORT || 465);
    this.user = env.SMTP_USER || '';
    this.pass = env.SMTP_PASS || '';
    this.from = env.SMTP_FROM || this.user || 'clinic-reminder@localhost';
    this.configured = !!(this.host && this.user && this.pass);
    this._transport = null;
  }

  transport() {
    if (!this._transport) {
      const nodemailer = require('nodemailer');
      this._transport = nodemailer.createTransport({
        host: this.host,
        port: this.port,
        // Port 465 uses implicit TLS; other ports use STARTTLS. Render
        // blocks outbound port 587, so 465 is the default there.
        secure: this.port === 465,
        connectionTimeout: 20000,
        auth: { user: this.user, pass: this.pass },
      });
    }
    return this._transport;
  }

  // Returns { ok, mode: 'smtp'|'logged', error? }. Never throws.
  async send({ patientId, to, subject, text }) {
    if (!to) return { ok: false, error: 'no_email_address' };
    if (!this.configured) {
      this.db.logMessage({
        patient_id: patientId,
        template: 'email:' + subject,
        mode: 'logged',
        status: 'smtp_not_configured',
        error: null,
      });
      return { ok: true, mode: 'logged' };
    }
    try {
      await this.transport().sendMail({
        from: this.from,
        to,
        subject,
        text,
      });
      this.db.logMessage({
        patient_id: patientId,
        template: 'email:' + subject,
        mode: 'smtp',
        status: 'sent',
        error: null,
      });
      return { ok: true, mode: 'smtp' };
    } catch (e) {
      this.db.logMessage({
        patient_id: patientId,
        template: 'email:' + subject,
        mode: 'smtp',
        status: 'error',
        error: e.message,
      });
      return { ok: false, error: e.message };
    }
  }
}

module.exports = { EmailSender };
