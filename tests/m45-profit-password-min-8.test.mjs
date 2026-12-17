/**
 * M-45 — الحد الأدنى لكلمة سر الأرباح ٨ أحرف عند التغيير، والافتراضي «1234» بيفضل شغال.
 *
 * المقيس قبل: `setProfitPassword` كانت بترفض أقل من ٤ أحرف بس. القرار: الحد ٨ على **كلمة السر
 * الجديدة**، وممنوع نقفل المحل بالكود الافتراضي (1234 لسه بيفتح).
 */
import assert from 'node:assert/strict';
import { loadDbModule } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'm45' });
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('كلمة سر جديدة ٤ حروف مرفوضة (كانت مقبولة قبل الباتش)', () => {
  const r = db.setProfitPassword('', '1234');
  assert.equal(r && r.success, false, '٤ حروف عدّت — الحد مش مطبّق');
});

test('كلمة سر جديدة ٧ حروف مرفوضة', () => {
  const r = db.setProfitPassword('', 'abcd123');
  assert.equal(r && r.success, false, '٧ حروف عدّت');
});

test('كلمة سر جديدة ٨ حروف مقبولة وبعدها بتفتح', () => {
  const r = db.setProfitPassword('', 'abcd1234');
  assert.equal(r && r.success, true, 'التعيين فشل: ' + JSON.stringify(r && r.error));
  const v = db.verifyProfitPassword('abcd1234');
  assert.equal(v && v.valid, true, 'كلمة السر الجديدة مش بتفتح');
});

test('التغيير محتاج الكلمة القديمة الصح', () => {
  const bad = db.setProfitPassword('غلط', 'newpass123');
  assert.equal(bad && bad.success, false, 'التغيير عدّى بكلمة قديمة غلط');
  const good = db.setProfitPassword('abcd1234', 'newpass123');
  assert.equal(good && good.success, true, 'التغيير بالكلمة الصح فشل');
  assert.equal(db.verifyProfitPassword('newpass123').valid, true, 'الكلمة الجديدة مش بتفتح');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
