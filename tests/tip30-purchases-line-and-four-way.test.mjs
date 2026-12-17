/**
 * tip30-٤ (حكم المالك، 10 ديسمبر): المشتريات تاخد سطر في الورق، والمعادلة الرباعية
 * (أول المدة + المشتريات = آخر المخزون + تكلفة المبيعات) تبقى معروضة، وفرقها مسمّى.
 *
 * خط الأساس المقيس على cc9dd942: المعادلة مقفولة (0.00) قبل حذف استلام، وبعد حذف استلام
 * اتباعت وحداته بقت −120.00 — ومفيش سطر «مشتريات» على أي شاشة ولا ورقة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = path.join(ROOT, `.tip30pur-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getPurchasesSummary, getOpeningStockSummary, getInventoryValuation, getProfitSummary, getRepresentativeReturnValue } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const products = [{ id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150 }];
const receipt = (id, number, qty, unitCost, date) => ({ id, number, date, totalValue: qty * unitCost, items: [{ productId: 'p1', productName: 'سكر', quantity: qty, unitCost }] });
const r1 = receipt('R1', 'SR-1', 10, 100, '2026-12-01');
const r2 = receipt('R2', 'SR-2', 4, 120, '2026-12-02');

test('المشتريات = مجموع استلامات البضاعة، والاستلام المحذوف (المشيل من القائمة) خارجها', () => {
  assert.equal(A.getPurchasesSummary([r1, r2], products).value, 1480);
  // الحذف بيشيل الاستلام من stockReceipts — القارئ بيقرأ القائمة، فالقيمة تخرجه
  assert.equal(A.getPurchasesSummary([r1], products).value, 1000);
});

test('استلام بقيمة غير معروفة بيتعدّ ويتسمّى، مش صفر', () => {
  const unknown = { id: 'R3', number: 'SR-3', date: '2026-12-03', totalValue: null, items: [{ productId: 'p1', quantity: 2, unitCost: null }] };
  const s = A.getPurchasesSummary([r1, unknown], products);
  assert.equal(s.value, 1000);
  assert.equal(s.unknownReceipts, 1);
  assert.deepEqual(s.unknownNames, ['SR-3']);
});

function sheet(invoices, receipts, opening, layers) {
  const p = A.getProfitSummary(invoices, [], products);
  const valuation = A.getInventoryValuation(layers);
  const openingStock = A.getOpeningStockSummary({ openingInventoryDocs: [{ id: 'o1', status: 'approved', items: opening }] });
  return A.buildCostSheet({
    fromDate: '', toDate: '', costOfSales: Number(p.cost || 0), valuation, openingStock,
    unknownSaleLines: { count: 0, names: [], value: 0 },
    purchases: A.getPurchasesSummary(receipts, products)
  });
}

test('الورق فيه سطر «المشتريات» بقيمته', () => {
  const s = sheet([], [r1, r2], [{ productId: 'p1', quantity: 5, unitCost: 80 }], []);
  const row = s.rows.find(r => String(r[0]).includes('المشتريات'));
  assert.ok(row, 'سطر المشتريات مش موجود');
  assert.equal(row[1], '1,480.00 ج.م');
});

test('محل متوازن: المعادلة مقفولة ومفيش سطر فرق', () => {
  // أول المدة 5×80=400، مشتريات 1480، طبقات 1160، تكلفة 720 → 400+1480 = 1160+720
  const layers = [
    { id: 'L0', productId: 'p1', quantity: 2, unitCost: 80, date: '2026-12-01' },
    { id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, date: '2026-12-01' }
  ];
  const inv = [{ id: 'i1', number: 'INV-1', total: 900, date: '2026-12-03', items: [{ productId: 'p1', quantity: 1, costAtSale: 720, price: 900, total: 900 }] }];
  const s = sheet(inv, [r1, r2], [{ productId: 'p1', quantity: 5, unitCost: 80 }], layers);
  const diff = s.rows.find(r => String(r[0]).includes('فرق المعادلة'));
  assert.equal(diff, undefined, 'فرق مطبوع في محل متوازن: ' + JSON.stringify(diff));
});

test('محل مش متوازن: الفرق بيطبع باسمه بدل ما يستخبى', () => {
  const layers = [{ id: 'L1', productId: 'p1', quantity: 8, unitCost: 100, date: '2026-12-01' }];
  const inv = [{ id: 'i2', number: 'INV-2', total: 600, date: '2026-12-04', items: [{ productId: 'p1', quantity: 4, costAtSale: 120, price: 150, total: 600 }] }];
  // بعد حذف SR-2: مشتريات 1000، مخزون 800، تكلفة 480 → 400+1000 − 800−480 = 120
  const s = sheet(inv, [r1], [{ productId: 'p1', quantity: 5, unitCost: 80 }], layers);
  const diff = s.rows.find(r => String(r[0]).includes('فرق المعادلة'));
  assert.ok(diff, 'الفرق مش مطبوع');
  assert.equal(diff[1], '120.00 ج.م');
  assert.ok(s.scope.some(l => l.includes('المعادلة الرباعية')), 'الفرق مش مسمّى في نطاق الورقة');
});


// AGP-170 (١١:٢٦): مرتجع المندوب بيخرج من المخزون — حالة مندوب على نفس الورقة.
test('مرتجع مندوب: بيخرج من المخزون فالمعادلة تقفل، ومش بيتجمع بالموجب', () => {
  const rr = { id: 'RR1', number: 'RR-1', date: '2026-12-05', totalValue: 200, items: [{ productId: 'p1', productName: 'سكر', quantity: 2, unitPrice: 100 }] };
  const repValue = A.getRepresentativeReturnValue(rr, products);
  assert.equal(repValue, 200);
  const s = A.buildCostSheet({
    fromDate: '', toDate: '', costOfSales: 0,
    valuation: A.getInventoryValuation([{ id: 'L1', productId: 'p1', quantity: 8, unitCost: 100, date: '2026-12-01' }]),
    openingStock: { value: 1000, lines: 1, unknownLines: 0 },
    unknownSaleLines: { count: 0, names: [], value: 0 },
    purchases: { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] },
    repReturnsToStock: { value: repValue, count: 1, unknownCount: 0 }
  });
  // أول المدة ١٠٠٠ − ٢٠٠ (خرج) = ٨٠٠ = آخر المخزون ⇒ مفيش فرق
  const diff = s.rows.find(r => String(r[0]).includes('فرق المعادلة'));
  assert.equal(diff, undefined, 'المرتجع اتجمع بالموجب فطلع فرق: ' + JSON.stringify(diff));
});

test('الربط: التقارير بتبني الورقة بمشتريات الفترة', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Reports.tsx'), 'utf8');
  assert.match(src, /getPurchasesSummary\(periodReceipts, data\.products\)/);
  assert.match(src, /purchases: \{ \.\.\.purchases, openingDocsInPeriod \}, unknownSaleLines, stockDrift/);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
