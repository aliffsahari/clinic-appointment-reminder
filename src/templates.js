'use strict';

// Template rendering from config/messages.json. Placeholder values are
// substituted via plain string replace; values are pre-escaped by callers
// where needed. Only whitelisted keys are allowed (privacy rule).

const ALLOWED_KEYS = new Set([
  'name', 'clinic', 'service', 'date', 'time', 'day', 'address',
  'window', 'remind_before', 'remind_day_of', 'booking_url', 'services',
  'ubah_link', 'batal_link',
]);

function render(templateStr, vars) {
  let out = String(templateStr || '');
  for (const [key, value] of Object.entries(vars || {})) {
    if (!ALLOWED_KEYS.has(key)) continue;
    out = out.split(`{${key}}`).join(String(value ?? ''));
  }
  return out;
}

// Reply parsing for incoming WhatsApp messages.
// 1 = confirm, 2 = reschedule request, 3 = cancel
// UBAH = reschedule, BATAL = cancel, BERHENTI/STOP = opt out.
function parseReply(text) {
  const t = String(text || '').trim().toUpperCase();
  if (!t) return null;
  const word = t.split(/\s+/)[0].replace(/[^A-Z0-9]/g, '');
  if (word === '1') return 'confirm';
  if (word === '2') return 'reschedule';
  if (word === '3') return 'cancel';
  if (word === 'UBAH') return 'reschedule';
  if (word === 'BATAL') return 'cancel';
  if (word === 'BERHENTI' || word === 'STOP') return 'optout';
  return null;
}

module.exports = { render, parseReply, ALLOWED_KEYS };
