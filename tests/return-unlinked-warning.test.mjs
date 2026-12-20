/**
 * نموذج مرتجع العميل بلا ربط فاتورة.
 * حكم المالك 2026-12-20: سعر الوحدة من آخر فاتورة بيع للعميل معروضًا للتأكيد أو
 * التعديل، وبلا فاتورة سابقة القيمة اليدوية إجبارية؛ التكلفة تُورث من سطور بيع
 * العميل نفسه المسجلة، فالنص بيقول مصدر السعر والتكلفة صراحة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const src = fs.readFileSync(path.join('src', 'pages', 'CustomerReturns.tsx'), 'utf8');

test('١) فيه تحذير مربوط بحالة «مفيش فاتورة»', () => {
  const block = /!invoiceId\s*&&\s*\(/.test(src);
  assert.ok(block, 'مفيش شرط على الحقل الفاضي');
  assert.match(src, /data-return-unlinked-warning/, 'مفيش علامة على التحذير (يتقاس)');
});

test('٢) النص بيسمّي مصدر السعر والتكلفة: آخر فاتورة بيع للعميل', () => {
  const i = src.indexOf('data-return-unlinked-warning');
  const around = src.slice(Math.max(0, i - 600), i + 200);
  assert.match(around, /تكلفة/, 'التحذير مش بيقول إن التكلفة هتفضل غير معروفة');
  assert.match(around, /آخر فاتورة بيع للعميل/, 'النص مش بيقول مصدر السعر');
  assert.match(around, /القيمة اليدوية إجبارية/, 'النص مش بيقول الإدخال اليدوي الإجباري');
});

test('٣) نص الخيار نفسه ما بقاش يوعد بالحياد', () => {
  assert.equal(/اتركه فارغاً لعدم الربط\)\.\.\./.test(src), true, 'نص الخانة اتغيّر — راجع إن التحذير لسه ظاهر');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
