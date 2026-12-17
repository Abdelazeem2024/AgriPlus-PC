/**
 * نموذج مرتجع العميل: الخيار «اتركه فارغاً لعدم الربط» ما يبقاش معروض كأنه محايد.
 * المقيس على 1.7.30 (قارئ L): المرتجع غير المربوط بيسيب طبقة مخزون بتكلفة مجهولة وسطر
 * «بند مش داخل» في الأرباح، والنموذج ما بيقولش حاجة — المحل يعرف بعد ما يحفظ.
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

test('٢) التحذير بيسمّي الأثر: تكلفة غير معروفة والأرباح', () => {
  const i = src.indexOf('data-return-unlinked-warning');
  const around = src.slice(Math.max(0, i - 600), i + 200);
  assert.match(around, /تكلفة/, 'التحذير مش بيقول إن التكلفة هتفضل غير معروفة');
  assert.match(around, /الأرباح/, 'التحذير مش بيقول أثرها على الأرباح');
});

test('٣) نص الخيار نفسه ما بقاش يوعد بالحياد', () => {
  assert.equal(/اتركه فارغاً لعدم الربط\)\.\.\./.test(src), true, 'نص الخانة اتغيّر — راجع إن التحذير لسه ظاهر');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
