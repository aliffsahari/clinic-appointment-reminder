'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { render, parseReply } = require('../src/templates');

test('render substitutes whitelisted vars', () => {
  const out = render('Salam {name}. Klinik {clinic} jam {time}.', { name: 'Ali', clinic: 'K', time: '10:00' });
  assert.strictEqual(out, 'Salam Ali. Klinik K jam 10:00.');
});

test('render ignores non-whitelisted keys', () => {
  const out = render('Hello {name} {diagnosis}', { name: 'A', diagnosis: 'flu' });
  assert.strictEqual(out, 'Hello A {diagnosis}');
});

test('parseReply mapping', () => {
  assert.strictEqual(parseReply('1'), 'confirm');
  assert.strictEqual(parseReply(' 2 '), 'reschedule');
  assert.strictEqual(parseReply('3'), 'cancel');
  assert.strictEqual(parseReply('ubah'), 'reschedule');
  assert.strictEqual(parseReply('UBAH'), 'reschedule');
  assert.strictEqual(parseReply('batal'), 'cancel');
  assert.strictEqual(parseReply('BERHENTI'), 'optout');
  assert.strictEqual(parseReply('STOP'), 'optout');
  assert.strictEqual(parseReply('hello'), null);
  assert.strictEqual(parseReply(''), null);
});
