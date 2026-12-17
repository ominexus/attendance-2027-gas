const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

test('S8 public repo hygiene: no clasp credentials, real emails, phone numbers, or real Google file IDs', () => {
  const files = walk(ROOT);
  const forbiddenNames = new Set(['.clasp.json', '.clasp.test.json', '.clasprc.json']);

  for (const file of files) {
    const base = path.basename(file);
    assert.equal(forbiddenNames.has(base), false, `Forbidden secret/binding file present: ${base}`);
    if (file === __filename) continue;

    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);

    // Block real personal email domains (allow example.com placeholders only)
    const emailMatches = text.match(/[A-Za-z0-9._%+-]+@(gmail|naver|daum|hanmail|kakao)\.com/gi) || [];
    assert.equal(emailMatches.length, 0, `Real email found in ${rel}: ${emailMatches.join(', ')}`);

    // Block Korean mobile phone numbers
    const phoneMatches = text.match(/010-\d{3,4}-\d{4}/g) || [];
    assert.equal(phoneMatches.length, 0, `Phone number found in ${rel}: ${phoneMatches.join(', ')}`);

    // Block real Apps Script / Google Drive IDs (40+ char IDs in config/urls)
    const driveUrlId = text.match(/spreadsheets\/d\/[A-Za-z0-9_-]{25,}/g) || [];
    assert.equal(driveUrlId.length, 0, `Real Spreadsheet URL ID found in ${rel}`);
  }
});
