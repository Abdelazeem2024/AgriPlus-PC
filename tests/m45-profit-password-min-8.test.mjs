/**
 * M-45 — الحد الأدنى لكلمة سر الأرباح ٤ خانات (قرار المالك ٢٩ ديسمبر، كان ٨). اسم الملف تاريخي.
 *
 * ٣ خانات مرفوضة، وأي ٤ خانات مقبولة ما عدا «1234» نفسها (الافتراضية القديمة المعروفة
 * تفضل مرفوضة كتعيين جديد، والمخزَّنة نصيًا منها = لسه ما اتعيّنتش).
 */
import assert from 'node:assert/strict';
import { loadDbModule } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'm45' });
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('كلمة سر جديدة ٣ خانات مرفوضة', () => {
  const r = db.setProfitPassword('', '123');
  assert.equal(r && r.success, false, '٣ خانات عدّت — الحد مش مطبّق');
});

test('«1234» الافتراضية القديمة مرفوضة كتعيين جديد رغم إنها ٤ خانات', () => {
  const r = db.setProfitPassword('', '1234');
  assert.equal(r && r.success, false, 'الافتراضية القديمة اتقبلت');
});

test('كلمة سر جديدة ٤ خانات (غير الافتراضية) مقبولة وبعدها بتفتح', () => {
  const r = db.setProfitPassword('', '4321');
  globalThis.__rc = r && r.recoveryCode;
  assert.equal(r && r.success, true, 'التعيين فشل: ' + JSON.stringify(r && r.error));
  const v = db.verifyProfitPassword('4321');
  assert.equal(v && v.valid, true, 'كلمة السر الجديدة مش بتفتح');
});

test('التغيير محتاج الكلمة القديمة الصح', () => {
  const bad = db.setProfitPassword('غلط', 'newpass123');
  assert.equal(bad && bad.success, false, 'التغيير عدّى بكلمة قديمة غلط');
  const good = db.setProfitPassword('4321', '5678');
  assert.equal(good && good.success, true, 'التغيير بالكلمة الصح فشل');
  assert.equal(db.verifyProfitPassword('5678').valid, true, 'الكلمة الجديدة (٤ خانات) مش بتفتح');
});

test('الاسترداد بكود العميل: ٣ خانات مرفوضة و٤ خانات مقبولة وبتفتح', () => {
  assert.ok(globalThis.__rc, 'مفيش كود استرداد من أول تعيين');
  assert.equal(db.resetProfitPasswordWithRecoveryCode(globalThis.__rc, '123').success, false, '٣ خانات عدّت في الاسترداد');
  const r = db.resetProfitPasswordWithRecoveryCode(globalThis.__rc, '9012');
  assert.equal(r && r.success, true, 'استرداد ٤ خانات فشل: ' + JSON.stringify(r && r.error));
  assert.equal(db.verifyProfitPassword('9012').valid, true, 'كلمة الاسترداد مش بتفتح');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
