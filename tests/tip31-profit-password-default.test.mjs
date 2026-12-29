// كلمة سر الأرباح: القاعدة في `src/lib/profitPassword.ts` — الحارس بيقيسها هي، مش نص الشاشة.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `ppw-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/profitPassword.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const { checkProfitPassword, LEGACY_DEFAULT_PASSWORD, validateNewProfitPassword } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

// ١٥ ديسمبر: قرار المالك **١٤ ديسمبر** ألغى الكود الافتراضي: مفيش كلمة سر افتراضية، وأول فتح =
// تعيين إجباري بكلمة يختارها المحل (٤ خانات على الأقل بقرار ٢٩ ديسمبر). «1234» بقى للترحيل فقط: بيتعرف عليه
// كافتراضي قديم فيتطلب تعيين، وما بيفتحش أي صفحة. الاختبار كان لسه بيثبت قرار ١١/١٢.
assert.equal(LEGACY_DEFAULT_PASSWORD, '1234', 'ثابت الترحيل مش 1234');

// قاعدة الترحيل: مخزَّن «1234» = ما اتعيّنتش كلمة، ومفيش كلمة بتفتح
const legacy = checkProfitPassword('1234', '1234');
assert.equal(legacy.valid, false, 'الافتراضي القديم لسه بيفتح');
assert.equal(legacy.needsSetup, true, 'الافتراضي القديم مش بيتعامل «محتاج تعيين»');
assert.equal(legacy.legacyDefault, true, 'الافتراضي القديم مش موسوم للترحيل');

// قاعدة جديدة: مفيش مخزَّن ⇒ مفيش كلمة بتفتح، وتعيين إجباري
const fresh = checkProfitPassword('1234', '');
assert.equal(fresh.valid, false, 'قاعدة جديدة اتفتحت بكلمة');
assert.equal(fresh.needsSetup, true, 'قاعدة جديدة مش بتطلب تعيين');

// بعد التعيين: الجديدة بتفتح، والقديمة لأ
assert.equal(checkProfitPassword('1234', 'shop-pass-1').valid, false, '1234 لسه بيفتح بعد التعيين');
assert.deepEqual(checkProfitPassword('shop-pass-1', 'shop-pass-1'), { valid: true, hasPassword: true, needsSetup: false },
  'الكلمة المعيَّنة مش بتفتح');

// شكل الكلمة الجديدة: ٤ خانات على الأقل، وممنوع الافتراضي القديم نفسه
assert.equal(validateNewProfitPassword('1234').ok, false, 'الافتراضي القديم اتقبل ككلمة جديدة');
assert.equal(validateNewProfitPassword('abc').ok, false, '٣ خانات اتقبلت');
assert.equal(validateNewProfitPassword('4321').ok, true, '٤ خانات اترفضت');
assert.equal(validateNewProfitPassword('abcd1234').ok, true, '٨ أحرف اترفضت');
assert.equal(validateNewProfitPassword('abcd1234', 'abcd9999').ok, false, 'التأكيد المختلف اتقبل');

// مُجزَّأ: المقارنة النصية ما بتقبلش أي كود — المسار الآمن هو اللي بيحسم.
assert.equal(checkProfitPassword('1234', 'scrypt:abc:def').valid, false, 'كود مُجزَّأ اتقبل نصياً');

// الستور بيستخدم نفس القاعدة (مش نسخة تانية في الملف).
const ctx = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
assert.match(ctx, /checkProfitPassword\(password, cur\.settings\.profitPassword\)/, 'AppContext مش بيستخدم القاعدة');

console.log('\nالنتيجة: نجح (7 فحوص)');
