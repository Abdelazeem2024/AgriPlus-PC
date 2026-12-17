/**
 * شاشة التفعيل: سبب مسمّى لكل رفض، تأكيد نجاح، ولصق شغّال (tip34-ب).
 *
 * العيب المقيس (١٢ ديسمبر، مراجعة 1.7.33): «لصق من الحافظة» بيرمي NotAllowedError جوه Electron
 * فميت؛ النجاح ساكت والرفض بوب-أب؛ وكل أسباب الرفض بتطلع برسالة واحدة «صيغة كود التفعيل غير صحيحة».
 *
 * الحارس بيقيس الدالة اللي الشاشة بتناديها فعلاً (describeActivationFailure) + وصل الشاشة والـIPC.
 * التشغيل: node tests/activation-feedback-and-paste.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `actfb-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/activationFeedback.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

test('١) كل سبب رفض بيطلع تسمية مختلفة (مش رسالة واحدة)', () => {
  const cases = [
    ['هذا الكود مخصص لجهاز آخر. تأكد من إرسال بصمة الجهاز الصحيحة.', 'device'],
    ['هذا الكود لا يخص هذا البرنامج', 'product'],
    ['انتهت صلاحية الترخيص', 'expired'],
    ['صيغة كود التفعيل غير صحيحة', 'truncated'],
    ['نوع ترخيص غير معروف', 'type']
  ];
  const seen = new Set();
  for (const [msg, expected] of cases) {
    const fb = m.describeActivationFailure({ message: msg });
    assert.equal(fb.verdict, expected, `«${msg}» ⇒ ${fb.verdict} (المتوقع ${expected})`);
    assert.ok(fb.label && fb.hint, 'تسمية أو إرشاد ناقص: ' + JSON.stringify(fb));
    seen.add(fb.label);
  }
  assert.equal(seen.size, cases.length, 'تسميات مكررة: ' + [...seen].join(' · '));
});

test('٢) كود فاضي ⇒ «مفيش كود» مش «صيغة غير صحيحة»', () => {
  assert.equal(m.describeActivationFailure({ message: '' }).verdict, 'empty');
});

test('٣) النجاح ليه حكم «صالح» بتأكيد', () => {
  const ok = m.describeActivationSuccess({ message: 'ترخيص دائم صالح' });
  assert.equal(ok.verdict, 'valid');
  assert.match(ok.hint, /ترخيص دائم صالح/);
});

test('٤) الشاشة بتستخدم الدالة وبتحط الحكم جوه الصفحة (مش بوب-أب)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Settings.tsx'), 'utf8');
  assert.match(src, /describeActivationFailure/, 'الشاشة مش بتستخدم وصف الفشل');
  assert.match(src, /describeActivationSuccess/, 'الشاشة مش بتستخدم وصف النجاح');
  assert.match(src, /data-activation-feedback/, 'مفيش عنصر بيعرض الحكم');
  const activateBlock = src.slice(src.indexOf('const handleActivate'), src.indexOf('const handleActivate') + 900);
  assert.equal(/appAlert\(/.test(activateBlock), false, 'الفشل لسه بوب-أب');
});

test('٥) اللصق بيقرا الحافظة من العملية الرئيسية (مش navigator لوحده)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Settings.tsx'), 'utf8');
  assert.match(src, /readClipboardText/, 'الشاشة مش بتنادي readClipboardText');
  assert.match(src, /الحافظة فاضية/, 'مفيش رسالة للحافظة الفاضية');
  const preload = fs.readFileSync(path.join(ROOT, 'electron/preload.cjs'), 'utf8');
  assert.match(preload, /readClipboardText:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('read-clipboard-text'\)/, 'preload مش بيعرض readClipboardText');
  const main = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  // AGP-157 (١٥ ديسمبر): كل القنوات بقت تتسجّل من البوابة `handle(...)` اللي بتتحقق من
  // `senderFrame` قبل أي شغل. المقيس هو وجود القناة نفسها، مش اسم الدالة اللي بتسجّلها.
  assert.match(main, /(ipcMain\.handle|handle)\('read-clipboard-text'/, 'main مش بيعالج read-clipboard-text');
});

test('٦) نسخ معرّف الجهاز بيدّي تأكيد على الزرار', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/pages/Settings.tsx'), 'utf8');
  assert.match(src, /machineIdCopied/, 'مفيش تأكيد نسخ');
  assert.match(src, /✔ اتنسخ/, 'نص التأكيد مش موجود');
});

console.log('\nالنتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
