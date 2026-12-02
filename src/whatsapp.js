'use strict';

// WhatsApp sending layer. One interface, three modes:
//  - dryrun:   write the exact message to message_log + outbox. No real sends.
//  - click:    queue a "to remind" item; staff tap a wa.me link in the UI and
//              the send is marked when they press it. Uses the clinic's normal
//              WhatsApp. No API needed.
//  - cloudapi: Meta WhatsApp Cloud API (P2). NOT tested against the live API.
//              Unit-tested with mocked HTTP only. See README honesty note.

const crypto = require('crypto');

class DryRunSender {
  constructor(db) {
    this.mode = 'dryrun';
    this.db = db;
  }

  async send({ appointmentId, patientId, phone, message, template }) {
    this.db.logMessage({
      appointment_id: appointmentId,
      patient_id: patientId,
      template,
      mode: this.mode,
      status: 'logged',
    });
    return { ok: true, mode: this.mode, simulated: true };
  }
}

class ClickModeSender {
  // click mode does NOT auto-send. It enqueues items that staff act on.
  constructor(db) {
    this.mode = 'click';
    this.db = db;
  }

  async send({ appointmentId, patientId, phone, message, template }) {
    this.db.logMessage({
      appointment_id: appointmentId,
      patient_id: patientId,
      template,
      mode: this.mode,
      status: 'queued_for_click',
    });
    return { ok: true, mode: this.mode, queued: true };
  }
}

class CloudApiSender {
  constructor(db, opts = {}) {
    this.mode = 'cloudapi';
    this.db = db;
    this.token = opts.token || '';
    this.phoneNumberId = opts.phoneNumberId || '';
    this.appSecret = opts.appSecret || '';
    this.apiBase = opts.apiBase || 'https://graph.facebook.com/v20.0';
    // Injectable fetch for tests (mocked HTTP). Never a real send in tests.
    this._fetch = opts.fetchImpl || globalThis.fetch.bind(globalThis);
  }

  async send({ appointmentId, patientId, phone, message, template }) {
    if (!this.token || !this.phoneNumberId) {
      const err = 'cloudapi not configured: missing WHATSAPP_TOKEN or WHATSAPP_PHONE_NUMBER_ID';
      this.db.logMessage({ appointment_id: appointmentId, patient_id: patientId, template, mode: this.mode, status: 'error', error: err });
      return { ok: false, error: err };
    }
    try {
      const res = await this._fetch(`${this.apiBase}/${this.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone.replace('+', ''),
          type: 'text',
          text: { body: message },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
      this.db.logMessage({ appointment_id: appointmentId, patient_id: patientId, template, mode: this.mode, status: 'sent' });
      return { ok: true, mode: this.mode };
    } catch (e) {
      this.db.logMessage({ appointment_id: appointmentId, patient_id: patientId, template, mode: this.mode, status: 'error', error: e.message });
      return { ok: false, error: e.message };
    }
  }

  // Webhook signature verification (X-Hub-Signature-256).
  verifySignature(rawBody, signatureHeader) {
    if (!this.appSecret || typeof rawBody !== 'string') return false;
    if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
    const expected =
      'sha256=' +
      crypto.createHmac('sha256', this.appSecret).update(rawBody, 'utf8').digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(signatureHeader);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

function createSender(db, env = process.env) {
  const mode = env.WHATSAPP_MODE || 'dryrun';
  if (mode === 'cloudapi') return new CloudApiSender(db, {
    token: env.WHATSAPP_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    appSecret: env.META_APP_SECRET,
  });
  if (mode === 'click') return new ClickModeSender(db);
  return new DryRunSender(db);
}

function waMeLink(phone, message) {
  const digits = String(phone || '').replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

module.exports = { createSender, DryRunSender, ClickModeSender, CloudApiSender, waMeLink };
