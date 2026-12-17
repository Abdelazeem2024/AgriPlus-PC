/**
 * قيمة `null` في السجل المشترك ما بتغطيش تاريخاً حقيقياً في ملف الحساب (قارئ K).
 * المقيس على 1.7.30: الدمج `{...personal, ...shared}` كان بيرجّع `firstDifferedAt: null`
 * فالمهلة ١٤ يوم بترجع من الأول.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const rec = require(path.join(ROOT, 'electron', 'licenseRecord.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-rec-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

test('١) null في المشترك ما بيمسحش تاريخاً حقيقياً في الشخصي', () => {
  const personal = mk(), shared = mk();
  fs.writeFileSync(path.join(personal, 'license-record.json'), JSON.stringify({ firstDifferedAt: '2026-12-01T00:00:00.000Z', licenseCode: 'C1' }));
  fs.writeFileSync(path.join(shared, 'license-record.json'), JSON.stringify({ firstDifferedAt: null, licenseCode: '' }));
  const r = rec.read(personal, shared);
  assert.equal(r.firstDifferedAt, '2026-12-01T00:00:00.000Z', 'الختم اتمسح: ' + String(r.firstDifferedAt));
  assert.equal(r.licenseCode, 'C1', 'الكود اتمسح بقيمة فاضية');
});

test('٢) ضابط: قيمة حقيقية في المشترك بتغلب الشخصي', () => {
  const personal = mk(), shared = mk();
  fs.writeFileSync(path.join(personal, 'license-record.json'), JSON.stringify({ licenseCode: 'OLD' }));
  fs.writeFileSync(path.join(shared, 'license-record.json'), JSON.stringify({ licenseCode: 'NEW' }));
  assert.equal(rec.read(personal, shared).licenseCode, 'NEW');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
