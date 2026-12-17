/**
 * LIC-03 — إعادة بناء صف الترخيص من السجل: تاريخ التفعيل مرساة المدة، والانتهاء المدفوع بيتحفظ.
 *
 * العَرَض: السجل كان بيتكتب فيه تاريخ التفعيل، لكن **الصف** اللي بيتكتب وقت التفعيل كان
 * بياخد `activated_at = NULL` (main.cjs كان بيبعت `null`)، وإعادة البناء من السجل كانت بتعدّي
 * تاريخ غائب فتُحسب المدة من «الآن» — يعني كود اتولّد قبل شهور بياخد مهلة جديدة مجاناً.
 *
 * الحارس بيقيس على محرك القاعدة الحقيقي (db.cjs عبر node:sqlite):
 *   ١) السجل بلا تاريخ ⇒ الإعادة ترفض بسبب مسمّى، والصف ما بيتغيّرش.
 *   ٢) السجل بتاريخ + انتهاء ⇒ الصف بياخد التاريخ ده، والانتهاء بيتحفظ زي ما هو.
 *   ٣) السجل بتاريخ بلا انتهاء ⇒ التاريخ بيتكتب (مش NULL).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const mod = loadDbModule({ tag: 'lic03' });
const db = mod.db;
db.initDatabase();
db.saveAllData(basePayload(), { replaceAll: true });
const restore = require(path.resolve(process.cwd(), 'electron', 'licenseRowRestore.cjs'));

// تحقق مزيّف: الكود سليم للجهاز (التحقق الحقيقي مُقاس في item36)
const verify = () => ({ valid: true, type: 'yearly', expiresAt: '2030-01-01T00:00:00.000Z' });
const setRow = (r) => {
  const raw = db.initDatabase();
  raw.prepare('UPDATE license SET activated=?, type=?, machine_id=?, expires_at=?, activated_at=?, license_code=? WHERE id=1')
    .run(r.activated ? 1 : 0, r.type || 'trial', r.machineId || '', r.expiresAt || null, r.activatedAt || null, r.licenseCode || '');
};

console.log('\n=== LIC-03: إعادة بناء صف الترخيص ===\n');

test('١) سجل بلا تاريخ تفعيل ⇒ رفض مسمّى والصف ما اتغيّرش', () => {
  setRow({ activated: false });
  const r = restore.restoreRowFromRecord({ db, record: { licenseCode: 'AP-X' }, machineId: 'M1', verify });
  assert.equal(r.restored, false, JSON.stringify(r));
  assert.equal(r.reason, 'no_activation_date');
  assert.equal(db.readStoredLicense().activated, false, 'الصف اتفعّل من سجل بلا تاريخ');
});

test('٢) تاريخ + انتهاء محفوظ ⇒ الاتنين زي ما هما في الصف', () => {
  setRow({ activated: false });
  const rec = { licenseCode: 'AP-X', licenseActivatedAt: '2026-03-04T10:00:00.000Z', licenseExpiresAt: '2027-03-04T10:00:00.000Z' };
  const r = restore.restoreRowFromRecord({ db, record: rec, machineId: 'M1', verify });
  assert.equal(r.restored, true, JSON.stringify(r));
  const row = db.readStoredLicense();
  assert.equal(row.activated, true);
  assert.equal(Date.parse(row.activatedAt), Date.parse(rec.licenseActivatedAt), 'تاريخ التفعيل: ' + row.activatedAt);
  assert.equal(Date.parse(row.expiresAt), Date.parse(rec.licenseExpiresAt), 'الانتهاء اتحسب من جديد: ' + row.expiresAt);
});

test('٣) تاريخ بلا انتهاء ⇒ التاريخ بيتكتب مش NULL', () => {
  setRow({ activated: false });
  const r = restore.restoreRowFromRecord({ db, record: { licenseCode: 'AP-X', licenseActivatedAt: '2026-05-05T00:00:00.000Z' }, machineId: 'M1', verify });
  assert.equal(r.restored, true, JSON.stringify(r));
  const row = db.readStoredLicense();
  assert.ok(row.activatedAt, 'الصف اتفعّل بلا تاريخ (NULL) — نفس العيب الأصلي');
  assert.equal(Date.parse(row.activatedAt), Date.parse('2026-05-05T00:00:00.000Z'));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
