'use strict';

// WhatsApp sending layer unit tests. Cloud API is tested with mocked HTTP
// ONLY — it has never been run against the live Meta API.

const test = require('node:test');
const assert = require('node:assert');
const { CloudApiSender, waMeLink } = require('../src/whatsapp');

function fakeDb() {
  const log = [];
  return {
    log,
    logMessage(m) { log.push(m); return log.length; },
  };
}

test('cloudapi sender posts to Graph API with mocked fetch', async () => {
  const db = fakeDb();
  const calls = [];
  const sender = new CloudApiSender(db, {
    token: 'test-token',
    phoneNumberId: '12345',
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return { ok: true, json: async () => ({ messages: [{ id: 'wamid.X' }] }) };
    },
  });
  const result = await sender.send({
    appointmentId: 1, patientId: 1, phone: '+60123456789',
    message: 'Test reminder', template: 'reminder_day_before',
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].url.includes('/12345/messages'));
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer test-token');
  const body = JSON.parse(calls[0].opts.body);
  assert.strictEqual(body.to, '60123456789');
  assert.strictEqual(body.text.body, 'Test reminder');
  assert.strictEqual(db.log[0].status, 'sent');
});

test('cloudapi sender logs error on HTTP failure', async () => {
  const db = fakeDb();
  const sender = new CloudApiSender(db, {
    token: 'test-token',
    phoneNumberId: '12345',
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({ error: 'boom' }) }),
  });
  const result = await sender.send({ phone: '+60123456789', message: 'x', template: 't' });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(db.log[0].status, 'error');
});

test('cloudapi sender refuses when unconfigured', async () => {
  const db = fakeDb();
  const sender = new CloudApiSender(db, { token: '', phoneNumberId: '' });
  const result = await sender.send({ phone: '+60123456789', message: 'x', template: 't' });
  assert.strictEqual(result.ok, false);
  assert.ok(result.error.includes('not configured'));
});

test('webhook signature verification', async () => {
  const crypto = require('crypto');
  const secret = 'meta-app-secret';
  const db = fakeDb();
  const sender = new CloudApiSender(db, { token: 't', phoneNumberId: '1', appSecret: secret });
  const raw = JSON.stringify({ field: 'messages' });
  const goodSig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  assert.strictEqual(sender.verifySignature(raw, goodSig), true);
  assert.strictEqual(sender.verifySignature(raw, 'sha256=deadbeef'), false);
  assert.strictEqual(sender.verifySignature(raw, ''), false);
  const badSender = new CloudApiSender(db, { token: 't', phoneNumberId: '1', appSecret: '' });
  assert.strictEqual(badSender.verifySignature(raw, goodSig), false);
});

test('wa.me link builds correctly', () => {
  const link = waMeLink('+60123456789', 'Salam');
  assert.ok(link.startsWith('https://wa.me/60123456789?text='));
  assert.ok(link.includes(encodeURIComponent('Salam')));
});
