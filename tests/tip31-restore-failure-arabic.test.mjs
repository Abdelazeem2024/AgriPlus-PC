/**
 * tip31 — رسالة فشل الاستعادة عربي مسمّى، مش خطأ JS خام.
 *
 * المقيس: استعادة أرشيف تالف ⇒ `error` = «Expected ',' or '}' after property value in JSON at
 * position 27» والرسالة كانت تتطبع زي ما هي. المحل في أسوأ لحظة عنده مش فاهم حاجة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `tip31-restoremsg-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/restoreDisclosure.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const mod = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('خطأ JSON خام ⇒ عربي مفهوم، بلا نص إنجليزي', () => {
  const msg = mod.restoreFailureMessage("Expected ',' or '}' after property value in JSON at position 27");
  assert.ok(/ما قدرناش نستعيد/.test(msg), 'مفيش عنوان عربي: ' + msg);
  assert.ok(/تالف أو مش نسخة احتياطية سليمة/.test(msg), "السبب العام مش مسمّى");
  assert.ok(/قاعدة بياناتك الحالية سليمة/.test(msg), 'الطمأنة مش موجودة');
  assert.ok(/جرّب نسخة أمان أقدم/.test(msg), 'التصرف مش مكتوب');
  assert.ok(!/Expected|position|JSON/.test(msg), 'النص الإنجليزي الخام لسه ظاهر: ' + msg);
});

// الشاشة نفسها: مسار فشل الاستعادة لازم يمرّ على الدالة، ومفيش مسار بيعرض النص الخام.
test('شاشة الاستعادة بتمرّر الخطأ على الرسالة المسمّاة (مفيش عرض خام)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8');
  assert.ok(!/appAlert\(res\?\.error \|\| 'فشلت عملية الاستعادة'\)/.test(src), 'لسه بيعرض النص الخام في فشل الاستعادة');
  const restoreCalls = src.split('backupRestoreArchive').length - 1;
  assert.ok(restoreCalls >= 1, 'مفيش نداء استعادة في الملف');
  assert.ok(/setRestoreError\(applyMsg\)/.test(src) && /setRestoreError\(msg\)/.test(src),
    'مسار فشل الاستعادة (الفحص والتطبيق) مش بيعرض الرسالة المسمّاة في القسم');
  assert.ok(!/فشلت عملية الاستعادة/.test(src), 'لسه بيرمي نص خام في فشل الاستعادة');
});

test('كلمة مرور غلط وملف مش موجود ليهم رسالة مختلفة', () => {
  const pw = mod.restoreFailureMessage('wrong password');
  const nf = mod.restoreFailureMessage('ENOENT: no such file or directory');
  assert.ok(/كلمة مرور/.test(pw), 'رسالة كلمة المرور مش مظبوطة');
  assert.ok(/مش موجود/.test(nf), 'رسالة الملف الغائب مش مظبوطة');
  assert.notEqual(pw, nf, 'كل الحالات نفس الرسالة');
});

test('الشاشة بتستخدم الرسالة — مش بتعرض الخطأ الخام', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'components', 'BackupRestoreSection.tsx'), 'utf8');
  assert.match(src, /restoreFailureMessage\(res\?\.error\)/, 'الشاشة لسه بتعرض res.error زي ما هو');
  assert.ok(!/appAlert\('لا يمكن استعادة هذا الملف:/.test(src), 'الجملة القديمة لسه موجودة');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
