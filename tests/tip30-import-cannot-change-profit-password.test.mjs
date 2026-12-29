/**
 * tip30 (بند 21): كلمة مرور الأرباح سرّ المحل — ملف بيانات ما يغيّرهاش.
 *
 * قبل: `saveAllData` كان بيكتب `settings.profitPassword` الجاي من الحمولة (هاش أو نص)،
 * و`importJson` بيمرّر الملف كما هو بـ`replaceAll` — فأي ملف JSON (من زميل، من نسخة قديمة،
 * من أي حد) كان يقدر يحطّ كلمة مرور جديدة على شاشة الأرباح، أو يمسحها (فرع replaceAll
 * كان بيكتب `profit_password=''` لما الملف ما فيهوش واحدة).
 *
 * بعد: الاستيراد بيمرّر `preserveSecrets`، والحفظ ما بيلمسش العمود أصلاً؛ والتحقق بيشيل
 * الحقلين من الحمولة **قبل** أي كتابة، وبيقول في تحذير إن الملف كان فيه كلمة مرور وما اتغيّرتش.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'import-pwd' });
// كلمة المرور بتتجهّز من **مسارها الحقيقي** (`setProfitPassword`)، مش من حمولة بيانات:
// الحارس ده موضوعه إن الاستيراد ما يقدرش يغيّر كلمة المرور، فالستور ما بياخدهاش من الحمولة
// أصلاً — التهيئة القديمة كانت بتكتبها في حمولة وتستنى هاش، فبتلاقي فراغ قبل أي قياس.
const withPassword = basePayload({ settings: { name: 'محل', phone: '0100', address: 'القاهرة', logo: '', currency: 'ج.م' } });
assert.equal(db.saveAllData(withPassword, { replaceAll: true }).success, true, 'تجهيز المحل فشل');
const setup = db.setProfitPassword('', '24681357');
assert.ok(!setup || setup.success !== false, 'تجهيز كلمة المرور فشل: ' + JSON.stringify(setup));
const stored = () => db.initDatabase().prepare('SELECT profit_password FROM settings WHERE id = 1').get()?.profit_password;
const before = stored();
assert.ok(before && before.length > 10, 'مفيش كلمة مرور مخزَّنة للتجربة: ' + JSON.stringify(before));

const fileWithPassword = JSON.stringify({ ...basePayload(), settings: { name: 'محل تاني', phone: '0111', address: 'الجيزة', logo: '', currency: 'ج.م', profitPassword: '9999' } });
const res1 = db.importJson(fileWithPassword, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
const after1 = stored();
console.log('      بعد استيراد فيه كلمة مرور: نفس الهاش =', before === after1, '| تحذير =', (res1.warnings || []).find((w) => /كلمة مرور/.test(w)) ? 'مذكور' : 'مفيش');

test('استيراد ملف فيه كلمة مرور ما بيغيّرش كلمة المحل', () => {
  assert.equal(res1.success, true, 'الاستيراد فشل: ' + String(res1.error || res1.message || ''));
  assert.equal(after1, before, 'كلمة المرور اتغيّرت من ملف بيانات');
});

test('والتحذير بيقول الحقيقة: الملف فيه كلمة مرور وما اتغيّرتش', () => {
  const w = (res1.warnings || []).join(' ');
  assert.match(w, /كلمة مرور/, 'مفيش تحذير بيكلّم المحل عن كلمة المرور: ' + w);
  assert.match(w, /ما اتغيّرتش/, 'التحذير مش بيقول إنها ما اتغيّرتش: ' + w);
});

test('والحمولة ما بتوصلش للحفظ وفيها الأسرار', () => {
  // لو الحقل عدّى، الحفظ هياخده — الفحص هنا على إن العمود ما اتغيّرش في الاستيراد التاني
  const fileNoPassword = JSON.stringify({ ...basePayload(), settings: { name: 'محل تالت', phone: '0222', address: 'القاهرة', logo: '', currency: 'ج.م' } });
  const res2 = db.importJson(fileNoPassword, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res2.success, true, 'الاستيراد التاني فشل');
  assert.equal(stored(), before, 'استيراد بلا كلمة مرور مسح كلمة المحل');
});

test('الضابط: الحمولة ما بتغيّرش السر، والتعيين الصريح بيغيّره', () => {
  // قرار ١٤ ديسمبر (db.cjs): السر ما بيتغيّرش من حمولة بيانات — لا استيراد ولا حفظ عادي —
  // إلا بتعيين صريح بيتحقق من القديمة ويشترط ٤ أحرف. الحارس القديم كان بيثبّت العكس (حمولة
  // بتكتب كلمة مرور)، وده بقى مخالف للقرار.
  const res3 = db.saveAllData({ ...basePayload(), settings: { name: 'محل', phone: '0100', address: 'القاهرة', logo: '', currency: 'ج.م', profitPassword: '13571357' } }, { replaceAll: true });
  assert.equal(res3.success, true, 'الحفظ العادي فشل: ' + JSON.stringify(res3).slice(0, 160));
  assert.equal(stored(), before, 'حمولة بيانات غيّرت كلمة المرور');
  const set = db.setProfitPassword('24681357', '13571357');
  assert.ok(!set || set.success !== false, 'التعيين الصريح فشل: ' + JSON.stringify(set));
  assert.notEqual(stored(), before, 'التعيين الصريح ما كتبش كلمة المرور');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
