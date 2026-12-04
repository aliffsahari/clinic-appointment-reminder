'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { normaliseEmail } = require('../src/phone');
const { EmailSender } = require('../src/email');

test('email normalisation: valid addresses pass and lowercase', () => {
  assert.strictEqual(normaliseEmail('Ali@Example.COM').email, 'ali@example.com');
  assert.strictEqual(normaliseEmail('  a.b+c@sub.domain.my  ').email, 'a.b+c@sub.domain.my');
});

test('email normalisation: empty is allowed (optional field)', () => {
  assert.strictEqual(normaliseEmail('').ok, true);
  assert.strictEqual(normaliseEmail('').email, null);
  assert.strictEqual(normaliseEmail(null).ok, true);
  assert.strictEqual(normaliseEmail(undefined).email, null);
});

test('email normalisation: rejects junk', () => {
  assert.strictEqual(normaliseEmail('not-an-email').ok, false);
  assert.strictEqual(normaliseEmail('a@b').ok, false);
  assert.strictEqual(normaliseEmail('a b@c.com').ok, false);
  assert.strictEqual(normaliseEmail('a@b..com').ok, false);
  assert.strictEqual(normaliseEmail('x'.repeat(130) + '@a.com').ok, false);
});

function fakeDb() {
  const log = [];
  return { log, logMessage(m) { log.push(m); return log.length; } };
}

test('email sender: unconfigured logs to outbox, never throws', async () => {
  const db = fakeDb();
  const sender = new EmailSender(db, {});
  assert.strictEqual(sender.configured, false);
  const r = await sender.send({ patientId: 1, to: 'a@b.com', subject: 'Peringatan', text: 'x' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.mode, 'logged');
  assert.strictEqual(db.log[0].status, 'smtp_not_configured');
});

test('email sender: no address is a soft no-op', async () => {
  const db = fakeDb();
  const sender = new EmailSender(db, {});
  const r = await sender.send({ patientId: 1, to: null, subject: 'S', text: 'x' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'no_email_address');
  assert.strictEqual(db.log.length, 0); // nothing to log
});

test('email sender: configured sends via injected transport shape', async () => {
  const db = fakeDb();
  const sender = new EmailSender(db, {
    SMTP_HOST: 'smtp.test', SMTP_PORT: '587',
    SMTP_USER: 'clinic@test', SMTP_PASS: 'secret-pass',
    SMTP_FROM: 'clinic@test',
  });
  assert.strictEqual(sender.configured, true);
  // Stub the transport instead of hitting real SMTP.
  const calls = [];
  sender._transport = { sendMail: async (mail) => { calls.push(mail); return {}; } };
  const r = await sender.send({ patientId: 7, to: 'p@x.com', subject: 'Peringatan temujanji — Klinik', text: 'Hello' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.mode, 'smtp');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].to, 'p@x.com');
  assert.strictEqual(calls[0].from, 'clinic@test');
  assert.strictEqual(db.log[0].status, 'sent');
});

test('email sender: SMTP failure is logged, not thrown', async () => {
  const db = fakeDb();
  const sender = new EmailSender(db, {
    SMTP_HOST: 'smtp.test', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p',
  });
  sender._transport = { sendMail: async () => { throw new Error('connection refused'); } };
  const r = await sender.send({ patientId: 1, to: 'a@b.com', subject: 'S', text: 'x' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'connection refused');
  assert.strictEqual(db.log[0].status, 'error');
});

test('email sender: Brevo API path sends via HTTPS with mocked fetch', async () => {
  const db = fakeDb();
  const calls = [];
  const sender = new EmailSender(db, {
    BREVO_API_KEY: 'xkeysib-test',
    SMTP_FROM: 'clinic@test',
    __testFetch: async (url, opts) => {
      calls.push({ url, opts });
      return { ok: true, json: async () => ({ messageId: 'brevo-1' }) };
    },
  });
  assert.strictEqual(sender.mode, 'brevo');
  const r = await sender.send({ patientId: 3, to: 'p@x.com', subject: 'Peringatan', text: 'Hello' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.mode, 'brevo');
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].url.includes('api.brevo.com'));
  assert.strictEqual(calls[0].opts.headers['api-key'], 'xkeysib-test');
  const body = JSON.parse(calls[0].opts.body);
  assert.strictEqual(body.to[0].email, 'p@x.com');
  assert.strictEqual(body.subject, 'Peringatan');
  assert.strictEqual(body.textContent, 'Hello');
  assert.strictEqual(db.log[0].status, 'sent');
  assert.strictEqual(db.log[0].mode, 'brevo');
});

test('email sender: Brevo API failure is logged with HTTP status', async () => {
  const db = fakeDb();
  const sender = new EmailSender(db, {
    BREVO_API_KEY: 'xkeysib-bad',
    __testFetch: async () => ({ ok: false, status: 401, json: async () => ({ message: 'invalid key' }) }),
  });
  const r = await sender.send({ patientId: 1, to: 'a@b.com', subject: 'S', text: 'x' });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error.includes('401'));
  assert.strictEqual(db.log[0].status, 'error');
});

test('email sender: Brevo takes precedence over SMTP when both configured', async () => {
  const db = fakeDb();
  const sender = new EmailSender(db, {
    BREVO_API_KEY: 'xkeysib-both',
    SMTP_HOST: 'smtp.test', SMTP_USER: 'u', SMTP_PASS: 'p',
    __testFetch: async () => ({ ok: true, json: async () => ({}) }),
  });
  assert.strictEqual(sender.mode, 'brevo');
  const r = await sender.send({ patientId: 1, to: 'a@b.com', subject: 'S', text: 'x' });
  assert.strictEqual(r.mode, 'brevo');
});
