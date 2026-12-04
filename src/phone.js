'use strict';

// Malaysian phone number normalisation to E.164.
// Accepts: 0123456789, 01-23456789, 012-345 6789, +60123456789, 60123456789,
// 01112345678 (11 digits), 03-8888 8888 (landline), spaces/dashes/dots.
// Returns { ok: true, e164, masked } or { ok: false, reason }.

const MOBILE_MSISDN_RE = /^(\+?60|0)(1[0-9])[-\s.]?(\d{3,4})[-\s.]?(\d{4})$/;
const LANDLINE_MSISDN_RE = /^(\+?60|0)([2-9])[-\s.]?(\d{3,4})[-\s.]?(\d{4})$/;

function normalisePhone(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'not_a_string' };
  const compact = raw.replace(/[\s\-().]/g, '').trim();

  if (compact.length < 9 || compact.length > 13) {
    return { ok: false, reason: 'length' };
  }

  const m = compact.match(MOBILE_MSISDN_RE);
  if (m) {
    const e164 = `+60${m[2]}${m[3]}${m[4]}`;
    return { ok: true, e164, masked: mask(e164) };
  }

  const land = compact.match(LANDLINE_MSISDN_RE);
  if (land) {
    const e164 = `+60${land[2]}${land[3]}${land[4]}`;
    return { ok: true, e164, masked: mask(e164) };
  }

  return { ok: false, reason: 'invalid_malaysian_number' };
}

// +6012345678 -> +60 12-345 678   (mask middle digits for display)
function mask(e164) {
  const digits = e164.replace('+60', '');
  if (digits.length < 6) return '+60 ***';
  const head = digits.slice(0, 2);
  const tail = digits.slice(-3);
  const hidden = '*'.repeat(Math.max(digits.length - 5, 3));
  return `+60 ${head}${hidden}${tail}`;
}

// Optional patient email. Simple shape check, not full RFC validation:
// local@domain.tld, no spaces, no consecutive dots. Returns { ok, email }.
const EMAIL_RE = /^[^\s@.]+(\.[^\s@.]+)*@[^\s@.]+(\.[^\s@.]+)+$/;

function normaliseEmail(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return { ok: true, email: null }; // empty = not provided (optional)
  if (s.length > 120) return { ok: false, reason: 'too_long' };
  if (!EMAIL_RE.test(s)) return { ok: false, reason: 'invalid_format' };
  return { ok: true, email: s };
}

module.exports = { normalisePhone, mask, normaliseEmail };
