/**
 * tip31 (ص8) — فشل النسخ التلقائي لازم يوصل للشاشة.
 *
 * المدقق أثبته على شجرتنا: الباكاب فشل، رسالة الخطأ اتخزنت في اللوج، ومفيش شاشة بتقرا حالة
 * النسخ ولا حدث بيتبعت. محل يمشي شهور بلا نسخة وهو فايد إن فيه.
 *
 * الحراس هنا:
 * 1) `recordAutoBackupFailure` بتكتب الحالة في إعداد النسخ، و`recordAutoBackupSuccess` بتمسحها.
 * 2) الداشبورد بيقرا `backupConfigGet` وبيعرض البانر لما فيه فشل مخزَّن.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const backup = require(path.join(ROOT, 'electron', 'backup.cjs'));

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('فشل النسخ بيتخزَّن في إعداد النسخ بنصه ووقته', () => {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'bkfail-'));
  assert.equal(backup.recordAutoBackupFailure(ud, 'المسار غير متاح'), true);
  const cfg = backup.loadConfig(ud);
  assert.equal(cfg.lastError, 'المسار غير متاح');
  assert.equal(cfg.lastBackupOk, false, 'الحالة مش متسجلة فاشلة');
  assert.equal(cfg.lastBackupStatus, 'failed');
  assert.match(String(cfg.lastBackupAt), /^\d{4}-\d{2}-\d{2}T/, 'الوقت مش مخزَّن');
});

test('نجاح النسخ بيمسح أثر الفشل القديم', () => {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'bkfail-'));
  backup.recordAutoBackupFailure(ud, 'فشل');
  backup.recordAutoBackupSuccess(ud);
  const cfg = backup.loadConfig(ud);
  assert.equal(cfg.lastBackupOk, true, 'الفشل القديم لسه معلَّم بعد نجاح');
  assert.equal(cfg.lastError, '');
});

test('الداشبورد بيقرا الحالة وبيعرض بانر — مش لوج بس', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Dashboard.tsx'), 'utf8');
  assert.match(src, /backupConfigGet/, 'الداشبورد مش بيقرا حالة النسخ');
  assert.match(src, /lastBackupOk === false/, 'الحالة ما اتقريتش من الإعداد');
  assert.match(src, /data-backup-failure="1"/, 'مفيش بانر على الشاشة');
  assert.match(src, /آخر نسخة أمان فشلت/, 'نص البانر مش موجود');
  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
  assert.match(main, /recordAutoBackupFailure\(app\.getPath\('userData'\)/, 'الفشل ما بيتسجّلش وقت حدوثه');
});

test('«مفيش نسخة ولا مرة» ليها حالة على الشاشة — مش سكوت', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Dashboard.tsx'), 'utf8');
  assert.match(src, /data-backup-never="1"/, 'مفيش حالة لـ«ما اتعملتش نسخة ولا مرة»');
  assert.match(src, /مفيش نسخة أمان — الإعدادات/, 'نص الحالة الأولى مش موجود'); // B5: بلا شرح، عنوان قصير
  assert.match(src, /cfg\.lastBackupOk !== true && !cfg\.lastBackupAt/, 'الشرط مش مربوط بحالة «ما اتعملتش»');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
