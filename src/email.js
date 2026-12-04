'use strict';

// Email sending layer (optional channel). Two transports:
//  - SMTP via nodemailer when SMTP_HOST/SMTP_USER/SMTP_PASS are configured.
//    NOTE: Render's free tier blocks ALL outbound SMTP ports, so SMTP only
//    works on SMTP-permitting hosts (local, VPS, paid plans).
//  - Brevo HTTP API when BREVO_API_KEY is configured. Works anywhere HTTPS
//    works, including Render free. 300 emails/day on the free tier.
// Preference: Brevo API if configured (host-portable), else SMTP, else
// dryrun (logs the attempt to the outbox, no real send).
// Email is the clinic's own account, so unlike WhatsApp there is no
// automation-ban risk and the scheduler may send these automatically.

class EmailSender {
  constructor(db, env = process.env) {
    this.db = db;
    this.host = env.SMTP_HOST || '';
    this.port = Number(env.SMTP_PORT || 465);
    this.user = env.SMTP_USER || '';
    this.pass = env.SMTP_PASS || '';
    this.from = env.SMTP_FROM || this.user || 'clinic-reminder@localhost';
    this.brevoKey = env.BREVO_API_KEY || '';
    this.brevoUrl = 'https://api.brevo.com/v3/smtp/email';
    this.configured = !!((this.host && this.user && this.pass) || this.brevoKey);
    this.mode = this.brevoKey ? 'brevo' : 'smtp';
    this._transport = null;
    // Injectable fetch for tests (mocked HTTP). Never a real send in tests.
    this._fetch = env.__testFetch || globalThis.fetch.bind(globalThis);
  }

  transport() {
    if (!this._transport) {
      const nodemailer = require('nodemailer');
      this._transport = nodemailer.createTransport({
        host: this.host,
        port: this.port,
        // Port 465 uses implicit TLS; other ports use STARTTLS.
        secure: this.port === 465,
        connectionTimeout: 20000,
        auth: { user: this.user, pass: this.pass },
      });
    }
    return this._transport;
  }

  async sendBrevo({ patientId, to, subject, text }) {
    const res = await this._fetch(this.brevoUrl, {
      method: 'POST',
      headers: {
        'api-key': this.brevoKey,
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: this.from, name: 'Klinik Anda 24 Jam Beranang' },
        to: [{ email: to }],
        subject,
        textContent: text,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
    return body;
  }

  // Returns { ok, mode: 'brevo'|'smtp'|'logged', error? }. Never throws.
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
      if (this.mode === 'brevo') {
        await this.sendBrevo({ patientId, to, subject, text });
        this.db.logMessage({
          patient_id: patientId,
          template: 'email:' + subject,
          mode: 'brevo',
          status: 'sent',
          error: null,
        });
        return { ok: true, mode: 'brevo' };
      }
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
        mode: this.mode,
        status: 'error',
        error: e.message,
      });
      return { ok: false, error: e.message };
    }
  }
}

module.exports = { EmailSender };
