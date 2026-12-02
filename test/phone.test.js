'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { normalisePhone, mask } = require('../src/phone');

test('mobile 01x numbers normalise to +601x', () => {
  assert.strictEqual(normalisePhone('0123456789').e164, '+60123456789');
  assert.strictEqual(normalisePhone('012-345 6789').e164, '+60123456789');
  assert.strictEqual(normalisePhone('012.345.6789').e164, '+60123456789');
  assert.strictEqual(normalisePhone('+60123456789').e164, '+60123456789');
  assert.strictEqual(normalisePhone('60123456789').e164, '+60123456789');
  assert.strictEqual(normalisePhone('012 345 6789').e164, '+60123456789');
});

test('11-digit mobile (011x) normalises', () => {
  assert.strictEqual(normalisePhone('01112345678').e164, '+60111234567 8'.replace(' ', ''));
  assert.strictEqual(normalisePhone('011-1234 5678').e164, '+601112345678');
});

test('landline normalises', () => {
  assert.strictEqual(normalisePhone('03-8888 8888').e164, '+60388888888');
});

test('rejects junk', () => {
  assert.strictEqual(normalisePhone('').ok, false);
  assert.strictEqual(normalisePhone('abc').ok, false);
  assert.strictEqual(normalisePhone('12345').ok, false);
  assert.strictEqual(normalisePhone('00').ok, false);
  assert.strictEqual(normalisePhone(null).ok, false);
});

test('masking hides middle digits', () => {
  const m = mask('+60123456789');
  assert.ok(m.startsWith('+60 12'));
  assert.ok(m.includes('*'));
  assert.ok(m.endsWith('789'));
  assert.ok(!m.includes('3456'));
});
