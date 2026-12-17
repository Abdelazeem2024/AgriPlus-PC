/**
 * فحص المساحة قبل الحفظ: الحد محسوب من حجم القاعدة + الـWAL، مش ٢ ميجا ثابتة.
 * المقيس على 1.7.30: الحد ٢ ميجا مهما كان حجم القاعدة ⇒ قاعدة ٣٠٠ ميجا على قرص فاضي ٥ ميجا
 * بتعدّي الفحص وتفشل في نص الكتابة، والمحل بيشوف «فشل الحفظ» بعد ما بدأ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadArchiveModule } from './helpers/db-harness.mjs';

const MB = 1024 * 1024;
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const { db } = loadArchiveModule({ tag: 'diskspace' });

test('٠) الدالة المقيسة موجودة (على 1.7.30 مش موجودة = أحمر)', () => {
  assert.equal(typeof db.diskSpaceRefusal, 'function', 'diskSpaceRefusal مش موجودة في db.cjs');
});

test('١) قاعدة كبيرة على مساحة صغيرة ⇒ رفض (كان بيمرّ)', () => {
  const r = db.diskSpaceRefusal(5 * MB, 300 * MB, 0);
  assert.ok(r, 'قاعدة ٣٠٠ ميجا ومساحة ٥ ميجا عدّت الفحص');
  assert.ok(r.neededBytes > 300 * MB, 'المطلوب مش محسوب من حجم القاعدة: ' + r.neededBytes);
  assert.equal(r.freeBytes, 5 * MB);
});

test('٢) ضابط: مساحة كافية ⇒ لا رفض', () => {
  assert.equal(db.diskSpaceRefusal(2000 * MB, 300 * MB, 0), null);
});

test('٣) الـWAL بيتحسب مع القاعدة', () => {
  assert.equal(typeof db.requiredFreeBytesForSave, 'function', 'requiredFreeBytesForSave مش موجودة');
  const base = db.requiredFreeBytesForSave(100 * MB, 0);
  const withWal = db.requiredFreeBytesForSave(100 * MB, 40 * MB);
  assert.ok(withWal > base, `الـWAL ما اتغيرش: ${base} → ${withWal}`);
  assert.ok(withWal >= 140 * MB, 'الـWAL مش داخل في الحساب: ' + withWal);
});

test('٤) مساحة غير معروفة (نظام مش بيسمح بالقراءة) ⇒ ما نمنعش الحفظ', () => {
  assert.equal(db.diskSpaceRefusal(NaN, 300 * MB, 0), null);
});

test('٥) الحد الأدنى لسه موجود لما القاعدة صغيرة', () => {
  const r = db.diskSpaceRefusal(1 * MB, 0, 0);
  assert.ok(r, 'قرص فاضي ميجا واحد عدّى الفحص');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
