/**
 * بند JDQ7 — مسار نسخة الأمان: مكانه الشاشة، مش حوار ويندوز.
 *
 * المقاس على استعادة حقيقية: الحوار كان بيحمل المسار، وحوار ويندوز بيقصّ السطر الطويل، فالمحل
 * يشوف مسار مقطوع ويقفل الحوار — وكل التحذيرات المالية اللي بعده تضيع. الطريق الأرخص (قرار
 * المسار): المسار يخرج من الحوار، ويظهر على الشاشة **كنص قابل للتحديد** ينسخه المستخدم.
 *
 * الحراس: (١) الحوار ≤ ٤٠٠ حرف وبلا مسار · (٢) المسار معروض على الشاشة كنص قابل للتحديد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `jdq7-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/restoreDisclosure.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const R = await import(`file://${out}`);
const src = fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8');

const PATH = 'C:\\Users\\المحل\\AppData\\Roaming\\agri-plus\\backups\\safety-2026-12-11-0930.agpbackup';
const counters = { customers: 12, products: 40, invoices: 88, stockMovements: 300 };

console.log('\n=== بند JDQ7: مسار نسخة الأمان ===\n');

test('١) الحوار ≤ ٤٠٠ حرف حتى وهو شايل المسار في المدخل', () => {
  const msg = R.restoreSuccessMessage({ counters, safetyBackupPath: PATH });
  assert.ok(msg.length <= 400, `الحوار ${msg.length} حرف — لازم ≤ ٤٠٠`);
});

test('٢) ومفيش مسار جوّه الحوار (لا كامل ولا مقطوع)', () => {
  const msg = R.restoreSuccessMessage({ counters, safetyBackupPath: PATH });
  assert.equal(msg.includes(PATH), false, 'المسار الكامل لسه في الحوار');
  assert.equal(/[A-Za-z]:\\\\/.test(msg), false, 'الحوار لسه فيه مسار درايف: ' + msg);
  assert.equal(msg.includes('.agpbackup'), false, 'الحوار لسه فيه اسم ملف النسخة');
  assert.match(msg, /الشاشة/, 'الحوار مش بيقول للمحل إن المسار على الشاشة: ' + msg);
});

test('٣) والحوار لسه بيقول العدّادات (ما اتقصرش على حساب المعنى)', () => {
  const msg = R.restoreSuccessMessage({ counters, safetyBackupPath: PATH });
  assert.match(msg, /تمت الاستعادة/);
  assert.match(msg, /88/, 'عدّاد الفواتير اختفى من الحوار: ' + msg);
});

test('٤) والمسار معروض على الشاشة كنص قابل للتحديد', () => {
  const at = src.indexOf('restoreOutcome.safetyBackupPath');
  assert.ok(at > 0, 'الشاشة مش بتعرض مسار نسخة الأمان');
  const tag = src.slice(src.lastIndexOf('<p', at), src.indexOf('>', at) + 1);
  assert.match(tag, /select-all|select-text/, 'النص مش قابل للتحديد بسهولة: ' + tag);
  assert.match(tag, /dir="ltr"/, 'المسار مش معروض LTR — بيتقلب في واجهة عربية: ' + tag);
  assert.match(tag, /break-all|break-words/, 'المسار الطويل مش هيلف في السطر: ' + tag);
});

test('٥) مفيش حوار بياخد المسار: النداء ما بيمرّرش المسار لأي appAlert', () => {
  const at = src.indexOf('appAlert(restoreSuccessMessage');
  assert.ok(at > 0, 'مفيش نداء رسالة نجاح');
  const call = src.slice(at, src.indexOf('}));', at) + 3);
  assert.equal(/safetyBackupPath/.test(call), false, 'المسار لسه بيتبعت للحوار: ' + call);
});

fs.rmSync(out, { force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
