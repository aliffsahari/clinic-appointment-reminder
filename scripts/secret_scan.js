'use strict';
// Secret scan over all git-trackable files. Looks for token/password shapes,
// real-looking phone numbers, and known bad patterns. Exits 1 on findings.

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const files = execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8' })
  .split('\n').filter(Boolean)
  .filter((f) => !/scripts[\\/]secret_scan\.js$/.test(f)); // this file contains the patterns themselves

const patterns = [
  [/sk-[a-zA-Z0-9]{20,}/, 'API key shape (sk-...)'],
  [/ghp_[A-Za-z0-9]{20,}/, 'GitHub token'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'GitHub fine-grained token'],
  [/AIza[A-Za-z0-9\-_]{30,}/, 'Google API key'],
  [/EAAG[A-Za-z0-9]{20,}/, 'Meta access token shape'],
  [/xox[baprs]-/, 'Slack token'],
  [/-----BEGIN (RSA |EC )?PRIVATE KEY-----/, 'private key'],
  [/\bpassword\s*[:=]\s*['"][^'"]{6,}['"]/i, 'hardcoded password literal'],
];

// Real-looking Malaysian mobile numbers: NOT the reserved example ranges
// (012/011-3456789 sequences and 6012-0000-xxx seeds are obviously fake).
const phonePattern = /(?:\+?60|0)1[0-9]-?[1-9][0-9]{2,3}\s?[0-9]{4}/g;
const reservedOk = /0?1[0-9]-?0000|6012000000[0-9]{2}|0?1[12]-?345 ?6?789|01112345678|60111234567|601112345678|0123456789|60123456789|011-2345 ?6789|011-1234 ?5678|60121234567/;

let findings = 0;
for (const f of files) {
  const full = path.join(process.cwd(), f);
  let content;
  try { content = fs.readFileSync(full, 'utf8'); } catch { continue; }
  const lines = content.split('\n');
  lines.forEach((line, i) => {
    for (const [re, label] of patterns) {
      if (re.test(line)) {
        console.log(`[${label}] ${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
        findings++;
      }
    }
    const phones = line.match(phonePattern) || [];
    for (const p of phones) {
      if (!reservedOk.test(p) && !/PLACEHOLDER|contoh|example|ujian/i.test(line)) {
        console.log(`[phone-like] ${f}:${i + 1}: ${p}`);
        findings++;
      }
    }
  });
}

console.log(files.length + ' files scanned, ' + findings + ' findings');
process.exit(findings > 0 ? 1 : 0);
