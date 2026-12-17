/**
 * tip25-د6 — تكلفة السطر معروفة فقط لو **كل** طبقة استهلكها معروفة.
 *
 * العطل المقيس: بيع 8 وحدات من طبقتين (4 بتكلفة 100، 4 بتكلفة مجهولة موسومة costUnknown).
 * `consumeFifoLayers` كانت ترجع متوسط 50 — رقم موجب نهائي يبدو معروفاً — فالفاتورة تحمل
 * تكلفة معروفة، ولوحة الأرباح تقول صفر بنود مجهولة وربحاً معلوماً كاملاً على بضاعة لا نعرف
 * تكلفتها. الجهالة كانت تُمحى عند المتوسط قبل أن تصل الفاتورة، فلا ينفع أي إصلاح بعدها.
 *
 * القاعدة (حكم المالك): المتوسط لا يمحو جهالة. طبقة واحدة مجهولة في الاستهلاك = التكلفة مجهولة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const DAY = '2026-12-09';
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const accPath = path.join(os.tmpdir(), `tip25avg-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: accPath, logLevel: 'silent' });
const acc = await import(accPath);
process.on('exit', () => { try { fs.unlinkSync(accPath); } catch { /* ignore */ } });

const layer = (id, quantity, unitCost, extra = {}) => ({ id, productId: 'p1', quantity, unitCost, date: DAY, seq: Number(id.replace(/\D/g, '')) || 1, ...extra });
const product = { id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200 };

test('طبقة معروفة + طبقة مجهولة: التكلفة مجهولة، لا متوسط 50', () => {
  const c = acc.consumeFifoLayers([layer('l1', 4, 100), layer('l2', 4, 0, { costUnknown: true })], 'p1', 8, 150);
  assert.equal(c.averageCost, 0, 'المتوسط رجع ' + c.averageCost);
  assert.equal(c.costUnknown, true, 'الجهالة ما اتنقلتش');
});

test('الفاتورة تحمل الوسم، واللوحة تعدّها مجهولة وتستبعد ربحها المعروف', () => {
  const c = acc.consumeFifoLayers([layer('l1', 4, 100), layer('l2', 4, 0, { costUnknown: true })], 'p1', 8, 150);
  const sale = {
    id: 'i1', number: '1', customerId: 'c1', customerName: 'عميل', date: DAY,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 8, unitPrice: 200, total: 1600, costAtSale: c.averageCost, ...(c.costUnknown ? { costUnknown: true } : {}) }],
    subtotal: 1600, discount: 0, total: 1600
  };
  const p = acc.getProfitSummary([sale], [], [product], '2026-12-01', '2026-12-31');
  assert.equal(p.unknownCostLines, 1, 'unknownCostLines: ' + p.unknownCostLines);
  assert.equal(p.unknownCostSales, 1600, 'unknownCostSales: ' + p.unknownCostSales);
  assert.equal(p.knownNetProfit, 0, 'knownNetProfit: ' + p.knownNetProfit);
});

test('كنترول: كل الطبقات معروفة — المتوسط الحقيقي 150 يفضل معروفاً', () => {
  const c = acc.consumeFifoLayers([layer('l1', 4, 100), layer('l2', 4, 200)], 'p1', 8, 150);
  assert.equal(c.averageCost, 150);
  assert.equal(c.costUnknown, false);
});

test('كنترول: طبقة بتكلفة صفر بلا وسم تُقرأ مجهولة (الصفر ليس تكلفة معروفة)', () => {
  const c = acc.consumeFifoLayers([layer('l1', 4, 100), layer('l2', 4, 0)], 'p1', 8, 150);
  assert.equal(c.costUnknown, true);
  assert.equal(c.averageCost, 0);
});

test('كنترول: كمية أكبر من الطبقات — الباقي مجهول ولا يُقدَّر بسعر اليوم', () => {
  const c = acc.consumeFifoLayers([layer('l1', 2, 100)], 'p1', 5, 150);
  assert.equal(c.costUnknown, true);
  assert.equal(c.averageCost, 0);
  assert.equal(c.shortfall, 3);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
