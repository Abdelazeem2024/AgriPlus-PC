/**
 * عيب لحظة الدفع + نصوص التجربة الصادقة + أسباب الرفض المسمّاة (١.٧.٣٤ — ١٣ ديسمبر).
 *
 * ١) القفل بعد التفعيل: العميل اللي فتح البرنامج والتجربة خلصت وفعّل من الإعدادات كان لسه
 *    بيتقفل على أي صفحة تانية لحد ما يقفل البرنامج ويفتحه.
 * ٢) شرح التجربة كان بيقول «مابيقفلش وتقدر تصدّر وتاخد نسخة احتياطية» — والسلوك الفعلي
 *    (`locksWorkNow` = true) بيقلب لشاشة قفل وبيخفي النسخ الاحتياطي.
 * ٣) أسباب الرفض: فشل التوقيع كان «الكود ناقص أو متقطّع»، وفشل الحفظ كان «الكود مش مقبول».
 * ٤) كارت الترخيص فوق بلوك «حذف جميع البيانات»، والمرساة على الكارت نفسه.
 * ٥) رسالة معرّف الجهاز الجاهزة: بلا أي جهة اتصال ثابتة في الكود.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `licmoment-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/licenseUi.ts'))};\nexport * from ${JSON.stringify(path.join(ROOT, 'src/lib/activationFeedback.ts'))};\nexport * from ${JSON.stringify(path.join(ROOT, 'src/lib/licenseLock.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('١) التفعيل أثناء التشغيل بيرفع القفل فوراً', () => {
  assert.equal(m.nextStartupLockDecision(null, true), true, 'أول رسم والتجربة خلصت ⇒ قفل');
  assert.equal(m.nextStartupLockDecision(true, false), false, 'اتفعّل أثناء التشغيل ⇒ القفل يترفع');
});

test('١ب) قفل جديد أثناء التشغيل ما بيحصلش (قرار المالك)', () => {
  assert.equal(m.nextStartupLockDecision(false, true), false, 'برنامج فاتح مقفولش في وش الموظف');
  assert.equal(m.nextStartupLockDecision(false, false), false);
});

test('١ج) App.tsx بيستخدم الدالة دي فعلاً (مش نسخة تانية من المنطق)', () => {
  const app = read('src/App.tsx');
  assert.match(app, /nextStartupLockDecision\s*\(/, 'App.tsx مش بينادي nextStartupLockDecision');
  assert.ok(!/if \(startupLockDecision === null\) startupLockDecision = locksWorkNow;/.test(app), 'المنطق القديم (قرار مرة واحدة بلا رفع) لسه موجود');
});

test('٢) السلوك الفعلي للتجربة المنتهية: الحفظ مقفول', () => {
  const locked = m.locksWorkNow({ licenseValid: false, trialDaysLeft: 0, activated: false, state: 'trial_expired', canWrite: false });
  assert.equal(locked, true, 'locksWorkNow للتجربة المنتهية لازم يكون true');
});

test('٢ب) نصوص التجربة مطابقة للسلوك — مفيش وعد بتصدير أو نسخة احتياطية', () => {
  for (const [name, text] of [['شريط الانتهاء', m.TRIAL_ENDED_BAR_TEXT], ['شرح التجربة', m.TRIAL_HELP_TEXT]]) {
    assert.ok(!/نسخة احتياطية|تصدّر|تصدر|التصدير/.test(text), `${name} بيوعد بتصدير/نسخة احتياطية والسلوك بيقفلهم: ${text}`);
    assert.match(text, /الحفظ (متوقف|بيتوقف)/, `${name} مش بيقول إن الحفظ متوقف: ${text}`);
    assert.match(text, /محفوظة/, `${name} مش بيطمّن على البيانات: ${text}`);
  }
});

test('٢ج) الشاشات بتقرا النصوص من المكتبة (ما ينفعش تتغيّر لوحدها)', () => {
  assert.match(read('src/App.tsx'), /TRIAL_ENDED_BAR_TEXT/, 'شريط الانتهاء مش من المكتبة');
  assert.match(read('src/components/TopBar.tsx'), /TRIAL_HELP_TEXT/, 'شرح التجربة مش من المكتبة');
});

test('٣) فشل التوقيع مسمّى توقيع، مش «الكود ناقص»', () => {
  const f = m.describeActivationFailure({ message: 'الحمولة ما اتحققتش بتوقيع — مش كود تفعيل.' });
  assert.equal(f.verdict, 'signature', JSON.stringify(f));
  assert.ok(!/ناقص|متقطّع/.test(f.label), 'لسه بيقول ناقص/متقطّع: ' + f.label);
});

test('٣ب) فشل حفظ التفعيل مش «الكود مش مقبول»', () => {
  const f = m.describeActivationFailure({ message: 'تعذّر حفظ التفعيل على الجهاز' });
  assert.equal(f.verdict, 'save', JSON.stringify(f));
  assert.match(f.hint, /أعد المحاولة/);
  assert.ok(!/الكود مش مقبول/.test(f.label), 'لسه بيقول الكود مش مقبول: ' + f.label);
});

test('٣ج) تاريخ انتهاء غير صالح و«تعذّر قراءة الكود» ليهم حكمهم', () => {
  assert.equal(m.describeActivationFailure({ message: 'تاريخ انتهاء غير صالح' }).verdict, 'badExpiry');
  assert.equal(m.describeActivationFailure({ message: 'تاريخ انتهاء الكود المؤقت غير صالح' }).verdict, 'badExpiry');
  assert.equal(m.describeActivationFailure({ message: 'تعذّر قراءة كود التفعيل' }).verdict, 'unreadable');
});

test('٣هـ) فشل فحص السلامة مسمّى سلامة، مش «الكود مش مقبول»', () => {
  const f = m.describeActivationFailure({ message: 'فشل فحص سلامة ملفات البرنامج', state: 'tampered' });
  assert.equal(f.verdict, 'tampered', JSON.stringify(f));
  assert.ok(!/الكود مش مقبول/.test(f.label), 'لسه بيقول الكود مش مقبول: ' + f.label);
});

test('٣د) الحالات القديمة لسه زي ما هي (الكود لجهاز تاني/برنامج تاني/منتهي/ناقص)', () => {
  assert.equal(m.describeActivationFailure({ message: 'الكود مربوط بجهاز آخر' }).verdict, 'device');
  assert.equal(m.describeActivationFailure({ message: 'الكود لا يخص هذا البرنامج' }).verdict, 'product');
  assert.equal(m.describeActivationFailure({ message: 'انتهت مدة الكود' }).verdict, 'expired');
  assert.equal(m.describeActivationFailure({ message: 'الكود ناقص أو متقطّع' }).verdict, 'truncated');
  assert.equal(m.describeActivationFailure({ message: '' }).verdict, 'empty');
});

test('٤) كارت الترخيص فوق بلوك «حذف جميع البيانات» والمرساة على الكارت', () => {
  const s = read('src/pages/Settings.tsx');
  const card = s.indexOf('id="license-card"');
  const red = s.indexOf('حذف جميع البيانات');
  assert.ok(card > 0, 'مفيش id="license-card"');
  assert.ok(red > 0, 'مفيش بلوك حذف البيانات');
  assert.ok(card < red, 'كارت الترخيص لسه تحت بلوك حذف البيانات (كارت ' + card + ' · أحمر ' + red + ')');
  assert.match(s.slice(Math.max(0, card - 200), card + 120), /data-license-card/, 'المرساة مش على الكارت نفسه');
});

test('٥) رسالة معرّف الجهاز جاهزة وبلا جهة اتصال ثابتة', () => {
  const msg = m.deviceIdMessage('Agri Plus', 'ABC-123-XYZ');
  assert.match(msg, /Agri Plus/);
  assert.match(msg, /ABC-123-XYZ/);
  assert.ok(!/https?:\/\/|wa\.me|@|tel:|whatsapp/i.test(msg), 'الرسالة فيها جهة اتصال/رابط: ' + msg);
  const s = read('src/pages/Settings.tsx');
  assert.match(s, /deviceIdMessage\(/, 'مفيش زرار بيجهّز الرسالة');
  assert.ok(!/(https?:\/\/wa\.me|@gmail|@yahoo|\+20\d{9})/.test(s), 'الإعدادات فيها جهة اتصال ثابتة في الكود');
});

console.log('\nالنتيجة: ' + passed + ' ناجحة، ' + failed + ' فاشلة');
process.exit(failed === 0 ? 0 : 1);
