/**
 * tip31 — تعديل استلام بضاعة: السطر اللي تكلفته غير مقروءة ما يتحمّلش صفراً في الفورم.
 *
 * القياس قبل الإصلاح (`StockReceipts.tsx:127`): `unitCost: i.unitCost || 0` جوه `setItems` في
 * `openEdit`. القيمة غير المقروءة بتتحوّل صفراً في الفورم، والحفظ بيكتبها — يعني قراءة فاشلة
 * بتتحول رقم معروف على القرص.
 *
 * الحكم: السطر يتحمّل موسوماً `costPending`، يتعرض «غير معروفة — اكتبها» بخانة على القارئ،
 * والحفظ ممنوع لحد ما تتكتب.
 *
 * التشغيل: node tip31-stockreceipt-edit-no-zero-cost.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] || process.cwd();
const SRC = path.join(ROOT, 'src/pages/StockReceipts.tsx');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const src = fs.readFileSync(SRC, 'utf8');

test('التحميل للتعديل ما بيكتبش صفر مكان تكلفة غير مقروءة', () => {
  assert.doesNotMatch(src, /unitCost:\s*i\.unitCost \|\| 0/, 'لسه بيحمّل صفراً');
  assert.match(src, /costPending: true/, 'مفيش وسم على السطر المجهول');
});

test('الحفظ ممنوع والسطر بيتسمّى', () => {
  assert.match(src, /const pendingCost = items\.filter\(i => i\.costPending === true\)/, 'مفيش حارس قبل الحفظ');
  assert.match(src, /اكتب التكلفة قبل الحفظ/, 'الرسالة مش بتقول المطلوب');
});

test('السطر الموسوم بياخد خانة على القارئ مش رقم', () => {
  assert.match(src, /i\.costPending \? \(/, 'الصف مش بيفرّق على الوسم');
  assert.match(src, /غير معروفة — اكتبها/, 'السطر مش مسمّى على الشاشة');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
