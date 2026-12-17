/**
 * tip30-٦ (حكم المالك، 11 ديسمبر): المعادلة الرباعية تتقفل على الفترة.
 *
 * خط الأساس المقيس على 53e19667: ورقة ديسمبر طبعت «فرق −1000.00» (قيمة استلام نوفمبر)،
 * وورقة سبتمبر (فترة مفيش فيها حركة) طبعت «فرق −760.00». السبب: أول المدة وآخر المخزون
 * كانوا مقصوصين على الأزل واتنين تانيين على الفترة، فالمعادلة مستحيل تقفل.
 *
 * المشهد (يتحسب بالورقة والقلم): صنف واحد «سكر».
 *   بضاعة أول المدة: 5 × 80 = 400 (2026-11-01)
 *   استلام R1: 10 × 100 = 1000 (2026-11-01)
 *   استلام R2:  5 × 120 = 600  (2026-11-15)
 *   استلام R3:  4 × 150 = 600  (2026-12-02)
 *   فاتورة INV-1: 5 وحدات بتكلفة مسجّلة 80 = 400 (2026-11-20) — كلها من طبقة أول المدة
 *   فاتورة INV-2: 5 وحدات بتكلفة مسجّلة 100 = 500 (2026-12-05) — من R1
 *   مرتجع RET-1: 2 وحدات رجعت للرف بتكلفة 120 = 240 (2026-12-10)
 * الطبقات المتبقية الآن (بعد كل الحركة): L1 5×100 + L2 5×120 + L3 4×150 + LR 2×120.
 * آخر المخزون في 31 ديسمبر = 500 + 600 + 600 + 240 = 1940 — ده الرقم اللي بيتحسب باليد.
 * أول المدة في 1 ديسمبر = 10×100 + 5×120 = 1600 — ده اللي على الرف في اللحظة دي باليد.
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

const tmp = path.join(ROOT, `.tip30eq-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getProfitSummary, getInventoryValuation, getOpeningStockSummary, getPurchasesSummary, getUnknownCostSaleLines, getReturnCost, getPeriodValuationBasis, getOpeningDocsValueInPeriod, getStockLayerDrift, getOpeningDocUnitsWithoutLayers } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const product = { id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150, currentStock: 15 };
const line = (o) => ({ productId: 'p1', productName: 'سكر', quantity: 1, price: 0, total: 0, ...o });
const shop = {
  products: [product],
  openingInventoryDocs: [{ id: 'o1', status: 'approved', date: '2026-11-01', items: [{ productId: 'p1', productName: 'سكر', quantity: 5, unitCost: 80 }] }],
  stockReceipts: [
    { id: 'R1', number: 'SR-1', date: '2026-11-01', totalValue: 1000, items: [{ productId: 'p1', productName: 'سكر', quantity: 10, unitCost: 100 }] },
    { id: 'R2', number: 'SR-2', date: '2026-11-15', totalValue: 600, items: [{ productId: 'p1', productName: 'سكر', quantity: 5, unitCost: 120 }] },
    { id: 'R3', number: 'SR-3', date: '2026-12-02', totalValue: 600, items: [{ productId: 'p1', productName: 'سكر', quantity: 4, unitCost: 150 }] }
  ],
  inventoryLayers: [
    { id: 'L0', productId: 'p1', quantity: 0, unitCost: 80, receiptId: 'o1', date: '2026-11-01' },
    { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01' },
    { id: 'L2', productId: 'p1', quantity: 5, unitCost: 120, receiptId: 'R2', date: '2026-11-15' },
    { id: 'L3', productId: 'p1', quantity: 4, unitCost: 150, receiptId: 'R3', date: '2026-12-02' },
    { id: 'LR', productId: 'p1', quantity: 2, unitCost: 120, receiptId: 'RET-1', date: '2026-12-10' }
  ],
  invoices: [
    { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-11-20', total: 750, items: [line({ quantity: 5, price: 150, total: 750, costAtSale: 80 })] },
    { id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'عميل', date: '2026-12-05', total: 750, items: [line({ quantity: 5, price: 150, total: 750, costAtSale: 100 })] }
  ],
  returns: [
    { id: 'r1', number: 'RET-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-10', total: 300, items: [line({ quantity: 2, price: 150, total: 300, costAtSale: 120 })] }
  ]
};

// نفس تجميع Reports.tsx حرفياً — نفس الدالة (getPeriodValuationBasis) ونفس المصادر
function paper(fromDate, toDate, src = shop) {
  const inRange = (d) => (!fromDate || d >= fromDate) && (!toDate || d <= toDate);
  const invoices = src.invoices.filter(i => inRange(i.date));
  const returns = src.returns.filter(r => inRange(r.date));
  const receipts = src.stockReceipts.filter(r => inRange(r.date));
  const profit = A.getProfitSummary(invoices, returns, src.products);
  const basis = A.getPeriodValuationBasis({ layers: src.inventoryLayers, invoices: src.invoices, products: src.products, receipts: src.stockReceipts, openingDocs: src.openingInventoryDocs, fromDate, toDate });
  const current = A.getInventoryValuation(src.inventoryLayers);
  const openingDocs = A.getOpeningStockSummary(src);
  const openingDocsInPeriod = A.getOpeningDocsValueInPeriod(src.openingInventoryDocs, fromDate, toDate);
  const fifoCost = basis.rebuilt
    ? Math.round(((basis.closing ? basis.closing.fifoCostOfSales : 0) - (basis.opening ? basis.opening.fifoCostOfSales : 0)) * 100) / 100
    : undefined;
  const openingStock = basis.rebuilt
    ? { value: basis.opening ? basis.opening.value : 0, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: basis.opening ? basis.opening.unknownLayers : 0 }
    : openingDocs;
  const valuation = basis.rebuilt && basis.closing
    ? { ...current, value: basis.closing.value, unknownLayers: basis.closing.unknownLayers, layers: basis.closing.layers }
    : current;
  let returnsValue = 0;
  for (const r of returns) returnsValue += A.getReturnCost(r, src.products).cost;
  return A.buildCostSheet({
    fromDate, toDate, costOfSales: Number(profit.cost || 0), valuation, openingStock,
    fifoCostOfSales: fifoCost,
    purchases: { ...A.getPurchasesSummary(receipts, src.products), openingDocsInPeriod },
    unknownSaleLines: A.getUnknownCostSaleLines(invoices, returns, src.products),
    stockDrift: A.getStockLayerDrift(src.products, src.inventoryLayers, {
      docUnitsByProduct: A.getOpeningDocUnitsWithoutLayers(src.openingInventoryDocs, src.inventoryLayers)
    }),
    returnsToStock: { value: Math.round(returnsValue * 100) / 100, count: returns.length },
    basis: { rebuilt: basis.rebuilt }
  });
}
const row = (sheet, word) => sheet.rows.find(r => String(r[0]).includes(word));
const val = (sheet, word) => { const r = row(sheet, word); return r ? String(r[1]) : null; };

test('آخر المخزون في 31 ديسمبر = 1940.00 — نفس الرقم اللي بيتحسب بالورقة والقلم', () => {
  const sheet = paper('2026-12-01', '2026-12-31');
  assert.equal(val(sheet, 'آخر المخزون'), '1,940.00 ج.م', 'الصف: ' + JSON.stringify(row(sheet, 'آخر المخزون')));
});

test('ورقة ديسمبر: أول المدة 1600 + مشتريات 600 + مرتجعات 240 − آخر المخزون 1940 − تكلفة 500 = 0، ومفيش سطر فرق', () => {
  const sheet = paper('2026-12-01', '2026-12-31');
  assert.equal(val(sheet, 'أول المدة'), '1,600.00 ج.م');
  assert.equal(val(sheet, 'المشتريات'), '600.00 ج.م');
  assert.equal(val(sheet, 'مرتجعات رجعت'), '240.00 ج.م');
  assert.equal(val(sheet, 'تكلفة المبيعات'), '500.00 ج.م');
  assert.equal(row(sheet, 'فرق المعادلة'), undefined, 'الورقة طبعت فرق على فترة سليمة: ' + JSON.stringify(row(sheet, 'فرق المعادلة')));
});

test('ورقة سبتمبر (فترة مفيش فيها حركة): تقفل 0 وتقول «مفيش حركة»', () => {
  const sheet = paper('2026-09-01', '2026-09-30');
  assert.equal(row(sheet, 'فرق المعادلة'), undefined, 'الورقة طبعت فرق كاذب على فترة فاضية');
  assert.ok(sheet.scope.some(s => s.includes('مفيش حركة في الفترة')), 'النطاق مش بيقول مفيش حركة: ' + JSON.stringify(sheet.scope));
});

test('بلا فلتر: بضاعة أول المدة المسجّلة 400 + 2200 + 240 − 1940 − 900 = 0، ومفيش سطر فرق', () => {
  const sheet = paper('', '');
  assert.equal(val(sheet, 'بضاعة أول المدة'), '400.00 ج.م');
  assert.equal(val(sheet, 'المشتريات'), '2,200.00 ج.م');
  assert.equal(val(sheet, 'تكلفة المبيعات'), '900.00 ج.م');
  assert.equal(row(sheet, 'فرق المعادلة'), undefined, 'فرق كاذب بلا فلتر: ' + JSON.stringify(row(sheet, 'فرق المعادلة')));
});

test('الورق بيقول بأي أساس اتحسب أول المدة وآخر المخزون على الفلتر', () => {
  const sheet = paper('2026-12-01', '2026-12-31');
  assert.ok(sheet.scope.some(s => s.includes('محسوبين من طبقات المخزون المؤرخة')), 'أساس الحساب مش مكتوب على الورق');
  assert.ok(!paper('', '').scope.some(s => s.includes('محسوبين من طبقات المخزون المؤرخة')), 'بلا فلتر الورق بيدّعي إعادة بناء');
});

test('كل مبلغ على الورق معاه عملته', () => {
  const sheet = paper('2026-12-01', '2026-12-31');
  const moneyRows = sheet.rows.filter(r => /^-?\d+\.\d/.test(String(r[1])));
  assert.ok(moneyRows.length > 0, 'مفيش صفوف فلوس');
  for (const r of moneyRows) assert.match(String(r[1]), /^-?[\d.]+ ج\.م$/, 'صف بلا عملة: ' + JSON.stringify(r));
  for (const s of sheet.scope) assert.ok(!/\d\.\d\d(?! ج\.م)/.test(s), 'مبلغ في النطاق بلا عملة: ' + s);
});


// ── tip30-١١: مستند أول مدة مالوش طبقة — قيمته كانت بتضيع في صمت ──────────────
const docOnlyShop = {
  products: [{ id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 80, salePrice: 150, currentStock: 5 }],
  openingInventoryDocs: [{ id: 'o9', number: 'OP-9', status: 'approved', date: '2026-11-01', items: [{ productId: 'p1', productName: 'سكر', quantity: 5, unitCost: 80 }] }],
  stockReceipts: [], inventoryLayers: [], invoices: [], returns: []
};
const docInsidePeriod = {
  products: docOnlyShop.products,
  openingInventoryDocs: [{ id: 'o9', number: 'OP-9', status: 'approved', date: '2026-12-05', items: [{ productId: 'p1', productName: 'سكر', quantity: 5, unitCost: 80 }] }],
  stockReceipts: [], inventoryLayers: [], invoices: [], returns: []
};

test('مستند أول مدة مالوش طبقة: قيمته تدخل التقييم المفلتر (400) مش تضيع', () => {
  const sheet = paper('2026-12-01', '2026-12-31', docOnlyShop);
  assert.equal(val(sheet, 'أول المدة'), '400.00 ج.م', 'الصف: ' + JSON.stringify(row(sheet, 'أول المدة')));
  assert.equal(val(sheet, 'آخر المخزون'), '400.00 ج.م');
  assert.equal(row(sheet, 'فرق المعادلة'), undefined, 'فرق على مستند مالهوش حركة');
});

test('مستند أول مدة تاريخه جوه الفترة: يدخل مرة واحدة كوارد الفترة، والمعادلة تقفل', () => {
  const sheet = paper('2026-12-01', '2026-12-31', docInsidePeriod);
  assert.equal(val(sheet, 'أول المدة'), '0.00 ج.م');
  assert.equal(val(sheet, 'بضاعة أول مدة مسجّلة داخل الفترة'), '400.00 ج.م', 'الصف: ' + JSON.stringify(row(sheet, 'بضاعة أول مدة مسجّلة')));
  assert.equal(val(sheet, 'آخر المخزون'), '400.00 ج.م');
  assert.equal(row(sheet, 'فرق المعادلة'), undefined, 'فرق: ' + JSON.stringify(row(sheet, 'فرق المعادلة')));
});

test('الفرق لما البرنامج يعرف سببه: «تكلفة الدفعات مقابل التكلفة المسجّلة» مش «السبب مش معروف»', () => {
  const shopC = {
    products: [{ id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 80, salePrice: 150, currentStock: 0 }],
    openingInventoryDocs: [{ id: 'o1', status: 'approved', date: '2026-11-01', items: [{ productId: 'p1', productName: 'سكر', quantity: 5, unitCost: 80 }] }],
    stockReceipts: [],
    inventoryLayers: [{ id: 'L0', productId: 'p1', quantity: 0, unitCost: 80, receiptId: 'o1', date: '2026-11-01' }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-05', total: 750, items: [line({ quantity: 5, price: 150, total: 750, costAtSale: 100 })] }],
    returns: []
  };
  const sheet = paper('2026-12-01', '2026-12-31', shopC);
  const diffRow = row(sheet, 'فرق المعادلة');
  assert.ok(diffRow, 'مفيش سطر فرق: ' + JSON.stringify(sheet.rows));
  // السالب بعلامة في الأول. علامة LTR قبلها جزء من الطباعة (تمنع القلب في RTL)، فبنشيلها للمقارنة
  const printed = String(diffRow[1]);
  assert.equal(printed.replace(/\u200E/g, ''), '-100.00 ج.م', 'الفرق: ' + JSON.stringify(diffRow));
  assert.ok(printed.replace(/\u200E/g, '').startsWith('-'), 'العلامة مش في الأول: ' + printed);
  const scopeLine = sheet.scope.find(s => s.includes('فرق قائم')) || '';
  assert.match(scopeLine, /تكلفة الدفعات 400\.00 ج\.م مقابل التكلفة المسجّلة 500\.00 ج\.م/, 'السبب مش مسمّى: ' + scopeLine);
  assert.ok(!scopeLine.includes('السبب مش معروف'), 'الورق قال مش معروف والبرنامج عارف: ' + scopeLine);
});


test('جملة «أول المدة = آخر المخزون» ماتتطبعش وهي غلط — الورق بيقول الأرقام الحقيقية', () => {
  const sheet = paper('2026-12-01', '2026-12-31', docInsidePeriod);
  const noMoveLine = sheet.scope.find(s => s.includes('مفيش استلامات ومفيش مبيعات')) || '';
  assert.ok(noMoveLine, 'مفيش سطر بيان الحركة: ' + JSON.stringify(sheet.scope));
  assert.ok(!noMoveLine.includes('أول المدة = آخر المخزون'), 'الورق بيدّعي مساواة مش موجودة: ' + noMoveLine);
  assert.match(noMoveLine, /400\.00/, 'الفرق مش مطبوع بالرقم: ' + noMoveLine);
});

test('مطابقة الرصيد مع الطبقات: وحدات مستند مالوش طبقة مش إنذار كاذب', () => {
  const sheet = paper('2026-12-01', '2026-12-31', docOnlyShop);
  const driftLine = sheet.scope.find(s => s.includes('مطابقة الرصيد مع الطبقات')) || '';
  assert.ok(driftLine, 'مفيش سطر مطابقة: ' + JSON.stringify(sheet.scope));
  assert.ok(!driftLine.includes('لا يطابق'), 'إنذار كاذب على مستند مالوش طبقة: ' + driftLine);
  assert.equal(row(sheet, 'فرق الرصيد عن كميات الطبقات'), undefined, 'سطر فرق رصيد كاذب: ' + JSON.stringify(row(sheet, 'فرق الرصيد عن كميات الطبقات')));
});


test('استلام محذوف في الفترة: الورق بيسمّيه بأرقامه بدل «السبب مش معروف»', () => {
  const shopD = {
    products: [{ id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 80, salePrice: 150, currentStock: 0 }],
    openingInventoryDocs: [{ id: 'o1', status: 'approved', date: '2026-11-01', items: [{ productId: 'p1', productName: 'سكر', quantity: 5, unitCost: 80 }] }],
    stockReceipts: [],
    inventoryLayers: [{ id: 'L0', productId: 'p1', quantity: 0, unitCost: 80, receiptId: 'o1', date: '2026-11-01' }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-05', total: 750, items: [line({ quantity: 5, price: 150, total: 750, costAtSale: 100 })] }],
    returns: []
  };
  const sheet = paper('2026-12-01', '2026-12-31', shopD);
  const base = A.buildCostSheet({
    fromDate: '2026-12-01', toDate: '2026-12-31', costOfSales: 500,
    valuation: { value: 0, unknownLayers: 0, layers: 0, unknownLayerProductIds: [] },
    openingStock: { value: 400, units: 0, lines: 0, heldByRepsValue: 0, unknownLines: 0 },
    purchases: { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] },
    deletedReceipts: [{ label: 'SR-2', date: '2026-12-02', details: 'القيمة: 480.00 ج.م' }]
  });
  const causeLine = base.scope.find(x => x.includes('فرق قائم')) || '';
  assert.ok(causeLine, 'مفيش سطر فرق: ' + JSON.stringify(base.scope));
  assert.match(causeLine, /استلام محذوف/, 'الحذف مش مسمّى: ' + causeLine);
  assert.match(causeLine, /SR-2/, 'الاستلام المحذوف مش مسمّى برقمه: ' + causeLine);
  assert.ok(!causeLine.includes('السبب مش معروف'), 'لسه بيقول مش معروف: ' + causeLine);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed ? 1 : 0);
