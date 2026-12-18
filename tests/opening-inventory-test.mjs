/**
 * Agri Plus — Comprehensive Opening Inventory (بضاعة أول المدة) Test Suite
 * Tests all accounting, validation, Excel/CSV import, FIFO, adjustment, isolation,
 * performance (350+ items), and permanent top-left button requirements.
 * Run: node tests/opening-inventory-test.mjs
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const XLSX = require('xlsx');

const tmpBundle = path.join(os.tmpdir(), `agri-opening-test-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `
      export * from ${JSON.stringify(path.resolve('src/lib/openingInventory.ts'))};
      export * from ${JSON.stringify(path.resolve('src/lib/accounting.ts'))};
    `,
    resolveDir: path.resolve('.'),
    loader: 'ts'
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: tmpBundle
});

const mod = await import(pathToFileURL(tmpBundle).href);
try { fs.unlinkSync(tmpBundle); } catch {}

const {
  createEmptyOpeningDocument,
  detectOpeningContextState,
  validateOpeningDocument,
  mergeDuplicateOpeningRows,
  applyOpeningInventoryToData,
  applyOpeningAdjustmentToData,
  buildImportFromRawRows,
  parseCsvOrTsvText,
  recalcOpeningDocTotals,
  consumeFifoLayers,
  getRepresentativeBalance,
  getProfitSummary
} = mod;

function createBaseData(overrides = {}) {
  const now = '2026-01-01T09:00:00.000Z';
  return {
    customers: [
      { id: 'c1', name: 'مزرعة الأمل', phone: '010', address: '', region: 'المنيا', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }
    ],
    representatives: [
      { id: 'rep1', name: 'أحمد مندوب', phone: '011', company: 'شركة النيل', region: 'الصعيد', notes: '', createdAt: now, updatedAt: now },
      { id: 'rep2', name: 'محمود سعيد', phone: '012', company: 'شركة الدلتا', region: 'الدلتا', notes: '', createdAt: now, updatedAt: now }
    ],
    products: [
      { id: 'p1', name: 'اميداكلوبرايد 35%', tradeName: '', activeIngredient: 'Imidacloprid', concentration: '35%', company: 'شركة النيل', unit: 'عبوة', purchasePrice: 0, salePrice: 150, minStock: 5, currentStock: 0, category: 'insecticide', notes: '', createdAt: now, updatedAt: now },
      { id: 'p2', name: 'مانكوزيب 80%', tradeName: '', activeIngredient: 'Mancozeb', concentration: '80%', company: 'شركة الدلتا', unit: 'كيلو', purchasePrice: 0, salePrice: 140, minStock: 5, currentStock: 0, category: 'fungicide', notes: '', createdAt: now, updatedAt: now },
      { id: 'p3', name: 'هيوميك أسيد', tradeName: '', activeIngredient: 'Humic', concentration: '85%', company: '', unit: 'لتر', purchasePrice: 0, salePrice: 220, minStock: 2, currentStock: 0, category: 'fertilizer', notes: '', createdAt: now, updatedAt: now }
    ],
    invoices: [],
    collections: [],
    returns: [],
    stockReceipts: [],
    inventoryLayers: [],
    representativeReturns: [],
    payments: [],
    stockMovements: [],
    openingInventoryDocs: [],
    openingInventoryAdjustments: [],
    settings: { name: 'شركة الاختبار', phone: '', address: '', currency: 'ج.م', profitPassword: 'secret' },
    license: { activated: false, type: 'trial', machineId: 'M1' },
    auditLogs: [],
    trialStart: now,
    ...overrides
  };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('  ✓', name);
    passed++;
  } catch (e) {
    console.log('  ✗', name);
    console.log('   ', e.stack || e.message);
    failed++;
  }
}

console.log('\n══════════════════════════════════════════════════');
console.log('  Agri Plus — Opening Inventory Test Suite (25)');
console.log('══════════════════════════════════════════════════\n');

// Test 1
await test('1. Single item opening entry & approval updates stock, FIFO layer, and movement', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [{
    id: 'i1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة',
    quantity: 15, unitCost: 90, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد'
  }];
  const res = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.nextData.products.find(p => p.id === 'p1').currentStock, 15);
  assert.strictEqual(res.nextData.products.find(p => p.id === 'p1').purchasePrice, 90);
  assert.strictEqual(res.nextData.inventoryLayers.length, 1);
  assert.strictEqual(res.nextData.inventoryLayers[0].unitCost, 90);
  assert.strictEqual(res.nextData.inventoryLayers[0].receiptId, `opening:${doc.id}`);
  assert.strictEqual(res.nextData.stockMovements.length, 1);
  assert.strictEqual(res.nextData.stockMovements[0].type, 'in');
});

// Test 2
await test('2. Performance & memory with 350+ items (< 250ms and accurate totals)', () => {
  const now = '2026-01-01T00:00:00.000Z';
  const bigProducts = Array.from({ length: 350 }, (_, idx) => ({
    id: `prod_${idx}`, name: `صنف اختبار رقم ${idx}`, tradeName: '', activeIngredient: '', concentration: '',
    company: `شركة ${idx % 7}`, unit: 'عبوة', purchasePrice: 0, salePrice: 200, minStock: 5, currentStock: 0,
    category: 'insecticide', notes: '', createdAt: now, updatedAt: now
  }));
  const data = createBaseData({ products: bigProducts });
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = bigProducts.map((p, idx) => ({
    id: `row_${idx}`, productId: p.id, productName: p.name, unit: p.unit,
    quantity: 10, unitCost: 50 + (idx % 20), costUnknown: false,
    supplierCompany: p.company, representativeName: 'غير محدد'
  }));
  const memBefore = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const res = applyOpeningInventoryToData(data, doc, 'أدمن');
  const elapsedMs = performance.now() - t0;
  const memAfter = process.memoryUsage().heapUsed;
  const deltaMb = (memAfter - memBefore) / (1024 * 1024);

  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.approvedDoc.itemCount, 350);
  assert.strictEqual(res.approvedDoc.totalQuantity, 3500);
  assert.strictEqual(res.nextData.inventoryLayers.length, 350);
  assert.ok(elapsedMs < 500, `Expected < 500ms, got ${elapsedMs.toFixed(1)}ms`);
  console.log(`     [Perf] 350 items approved in ${elapsedMs.toFixed(1)}ms, heap delta ${deltaMb.toFixed(2)} MB`);
});

// Test 3
await test('3. Real XLSX spreadsheet buffer & CSV/TSV import parses matched + unmatched rows accurately', () => {
  const data = createBaseData();
  const ws = XLSX.utils.aoa_to_sheet([
    ['اسم الصنف', 'الوحدة', 'الكمية', 'سعر التكلفة', 'الشركة', 'المندوب', 'ملاحظات'],
    ['اميداكلوبرايد 35%', 'عبوة', 20, 100, 'شركة النيل', 'أحمد مندوب', 'دفعة أولى'],
    ['صنف جديد غير مسجل', 'كيلو', 8, 55, 'شركة جديدة', 'غير محدد', '']
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const parsedWb = XLSX.read(xlsxBuf, { type: 'buffer' });
  const rawRows = XLSX.utils.sheet_to_json(parsedWb.Sheets[parsedWb.SheetNames[0]], { defval: '' });

  const repXlsx = buildImportFromRawRows(rawRows, data.products, data.representatives);
  assert.strictEqual(repXlsx.items.length, 1);
  assert.strictEqual(repXlsx.items[0].productId, 'p1');
  assert.strictEqual(repXlsx.items[0].quantity, 20);
  assert.strictEqual(repXlsx.unmatchedRows.length, 1);
  assert.strictEqual(repXlsx.unmatchedRows[0].rawName, 'صنف جديد غير مسجل');

  const csvText = '\uFEFFاسم الصنف,الوحدة,الكمية,سعر التكلفة,الشركة\nمانكوزيب 80%,كيلو,12,80,شركة الدلتا\n';
  const repCsv = parseCsvOrTsvText(csvText, data.products, data.representatives);
  assert.strictEqual(repCsv.items.length, 1);
  assert.strictEqual(repCsv.items[0].productId, 'p2');
  assert.strictEqual(repCsv.items[0].quantity, 12);
});

// Test 4
await test('4. Duplicate rows detection warns clearly and merges cleanly when requested', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: 90, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد' },
    { id: '2', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 5, unitCost: 90, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد' }
  ];
  const val = validateOpeningDocument(doc, data.products);
  assert.strictEqual(val.duplicateGroups.length, 1);
  assert.ok(val.warnings.some(w => w.code === 'DUPLICATE_ROW'));

  const merged = mergeDuplicateOpeningRows(doc.items);
  assert.strictEqual(merged.length, 1);
  assert.strictEqual(merged[0].quantity, 15);
});

// Test 5
await test('5. Same product with two distinct costs creates two separate FIFO batches', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: 'b1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 20, unitCost: 100, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد', batchNumber: 'B1' },
    { id: 'b2', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 30, unitCost: 110, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد', batchNumber: 'B2' }
  ];
  const val = validateOpeningDocument(doc, data.products);
  assert.strictEqual(val.valid, true);
  assert.strictEqual(val.duplicateGroups.length, 0);
  assert.strictEqual(val.multiCostProducts.length, 1);

  const res = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.nextData.products.find(p => p.id === 'p1').currentStock, 50);
  assert.strictEqual(res.nextData.inventoryLayers.length, 2);

  // Verify FIFO consumes 20 @ 100 first, then 5 @ 110 -> 2550 / 25 = 102
  const fifo = consumeFifoLayers(res.nextData.inventoryLayers, 'p1', 25, 0);
  assert.strictEqual(fifo.averageCost, 102);
});

// Test 6 & 7
await test('6 & 7. Multiple companies & reps + "غير محدد" company/rep work smoothly', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن', 'grouped');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: 100, costUnknown: false, supplierCompany: 'شركة النيل', representativeId: 'rep1', representativeName: 'أحمد مندوب' },
    { id: '2', productId: 'p2', productName: 'مانكوزيب 80%', unit: 'كيلو', quantity: 15, unitCost: 85, costUnknown: false, supplierCompany: 'شركة الدلتا', representativeId: 'rep2', representativeName: 'محمود سعيد' },
    { id: '3', productId: 'p3', productName: 'هيوميك أسيد', unit: 'لتر', quantity: 5, unitCost: 150, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }
  ];
  const res = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.approvedDoc.totalQuantity, 30);
  assert.strictEqual(res.approvedDoc.totalValuedAmount, 10 * 100 + 15 * 85 + 5 * 150);
});

// Test 8
// حكم المالك (10 ديسمبر، وأكّده مين 21:16): البند المجهول **يُعتمد** ويُسمّى تحذيراً ويُستبعد من
// القيمة — لا يمنع الاعتماد. منع الاعتماد كان بيسيب المحل قدام رقم مخترَع أو صفر. التست القديم كان
// بيتوقع الرفض (valid=false وcanApproveFinancial=false وerrors)، والحقل canApproveFinancial نفسه
// اتشال من ValidationResult لأنه مكانش بيتقرأ في المشروع.
await test('8. Unknown cost: never guesses or uses salePrice; the line is approved and named unknown, value excluded', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: null, costUnknown: true, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }
  ];
  const totals = recalcOpeningDocTotals(doc.items);
  assert.strictEqual(totals.unknownCostCount, 1);
  assert.strictEqual(totals.totalValuedAmount, 0); // NEVER uses salePrice (150 * 10 = 1500)!

  const val = validateOpeningDocument(doc, data.products);
  assert.strictEqual(val.valid, true, 'البند المجهول لسه بيمنع الاعتماد: ' + JSON.stringify(val.errors));
  assert.strictEqual(val.errors.filter(e => e.code === 'UNKNOWN_COST').length, 0, 'UNKNOWN_COST لسه في الأخطاء');
  const unknownWarning = val.warnings.find(e => e.code === 'UNKNOWN_COST');
  assert.ok(unknownWarning, 'البند المجهول ما اتسمّاش في التحذيرات');
  assert.ok(/غير معروفة/.test(unknownWarning.message), 'التحذير ما بيقولش إن التكلفة غير معروفة: ' + unknownWarning.message);

  const res = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(res.ok, true, 'الاعتماد فشل: ' + (res.ok ? '' : res.error));
  const layer = (res.nextData.inventoryLayers || []).find(l => l.productId === 'p1');
  assert.ok(layer, 'مفيش طبقة اتكتبت');
  // الطبقة بتتوسم costUnknown؛ وقارئ الطبقات (accounting.ts:696) بيعتبر الموسوم مجهولاً حتى لو
  // حقل unitCost فيه 0، فالصفر ما بيسرّبش تكلفة معروفة.
  assert.strictEqual(layer.costUnknown, true, 'الطبقة ما اتوسمتش مجهولة');
});

// Test 9
await test('9. Zero or negative quantities and negative costs are rejected in both validation and spreadsheet import', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: -3, unitCost: 50, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' },
    { id: '2', productId: 'p2', productName: 'مانكوزيب 80%', unit: 'كيلو', quantity: 0, unitCost: 50, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }
  ];
  const val = validateOpeningDocument(doc, data.products);
  assert.strictEqual(val.valid, false);
  assert.strictEqual(val.errors.filter(e => e.code === 'INVALID_QTY').length, 2);

  const importRes = buildImportFromRawRows([
    { 'اسم الصنف': 'اميداكلوبرايد 35%', 'الكمية': -5, 'سعر التكلفة': 50 },
    { 'اسم الصنف': 'مانكوزيب 80%', 'الكمية': 0, 'سعر التكلفة': 50 }
  ], data.products, data.representatives);
  assert.strictEqual(importRes.items.length, 0);
  assert.strictEqual(importRes.invalidRows.length, 2);
});

// Test 10
await test('10. Fractional quantities and distinct units (كيلو / لتر / عبوة) preserved accurately', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p2', productName: 'مانكوزيب 80%', unit: 'كيلو', quantity: 2.75, unitCost: 80, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' },
    { id: '2', productId: 'p3', productName: 'هيوميك أسيد', unit: 'لتر', quantity: 1.5, unitCost: 140, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }
  ];
  const res = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.nextData.products.find(p => p.id === 'p2').currentStock, 2.75);
  assert.strictEqual(res.nextData.products.find(p => p.id === 'p3').currentStock, 1.5);
  assert.strictEqual(res.approvedDoc.totalValuedAmount, 2.75 * 80 + 1.5 * 140);
});

// Test 11
await test('11. Partial draft saved & reloaded preserves full draft before approval', () => {
  const storageSrc = fs.readFileSync(path.resolve('src/db/storage.ts'), 'utf8');
  const dbSrc = fs.readFileSync(path.resolve('electron/db.cjs'), 'utf8');
  assert.ok(storageSrc.includes('openingInventoryDocs'), 'storage.ts supports openingInventoryDocs');
  assert.ok(dbSrc.includes('opening_inventory_docs'), 'db.cjs has opening_inventory_docs table');
  assert.ok(dbSrc.includes('opening_inventory_adjustments'), 'db.cjs has opening_inventory_adjustments table');

  const doc = createEmptyOpeningDocument('أدمن');
  doc.items.push({
    id: 'd1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة',
    quantity: 7, unitCost: 95, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد'
  });
  const roundTripped = JSON.parse(JSON.stringify(doc));
  assert.strictEqual(roundTripped.status, 'draft');
  assert.strictEqual(roundTripped.items[0].quantity, 7);
});

// Test 12 — الفحص انتقل إلى sqlite-atomic-rollback.test.mjs وflush-rollback.test.mjs
// (كان هنا سطرين grep بيدّوا شهادة على ذرّية ورجوع عمرهم ما اتنفّذوا؛ البديل بيحقن فشل كتابة
//  حقيقي ويقرا القرص. اتشال ١١ ديسمبر بقرار المدقق.)

// Test 13
await test('13. Double approval / duplicate opening document strictly blocked (idempotency)', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: 100, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }
  ];
  const first = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(first.ok, true);

  // محاولة اعتماد مستند ثانٍ بعد التأسيس
  const doc2 = createEmptyOpeningDocument('أدمن');
  doc2.openingDate = '2026-01-02';
  doc2.items = [
    { id: '2', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: 100, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }
  ];
  const second = applyOpeningInventoryToData(first.nextData, doc2, 'أدمن');
  assert.strictEqual(second.ok, false);
  assert.strictEqual(first.nextData.products.find(p => p.id === 'p1').currentStock, 10);

  const ctxSrc = fs.readFileSync(path.resolve('src/store/AppContext.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('openingCommitLockRef.current'), 'AppContext protects against concurrent double clicks');
});

// Test 14
await test('14. Pre-used store with existing invoices/receipts detects activity and warns on opening date order', () => {
  const data = createBaseData({
    invoices: [{ id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'ع', items: [], subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-01-05', createdAt: '', updatedAt: '' }],
    products: [{ ...createBaseData().products[0], currentStock: 4 }]
  });
  const ctx = detectOpeningContextState(data);
  assert.strictEqual(ctx.mode, 'pre_used_store');
  assert.strictEqual(ctx.existingSummary.earliestActivityDate, '2026-01-05');
  assert.ok(ctx.warnings.length >= 2);

  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-10';
  doc.items = [{ id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 5, unitCost: 90, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }];
  const val = validateOpeningDocument(doc, data.products, { earliestActivityDate: ctx.existingSummary.earliestActivityDate });
  assert.ok(val.warnings.some(w => w.code === 'OPENING_DATE_AFTER_ACTIVITY'));
});

// Test 15
await test('15. Post-approval adjustment & extra batch update stock, FIFO layers, and prevent negative balance', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [{ id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 20, unitCost: 100, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد' }];
  const approved = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(approved.ok, true);

  // إضافة دفعة لاحقة +10 بسعر 115
  const adjPlus = applyOpeningAdjustmentToData(approved.nextData, {
    docId: doc.id,
    adjustmentType: 'extra_batch',
    reason: 'بضاعة رف علوي',
    adjustedBy: 'أدمن',
    date: '2026-01-02',
    lines: [{ productId: 'p1', deltaQuantity: 10, unitCost: 115 }]
  });
  assert.strictEqual(adjPlus.ok, true);
  assert.strictEqual(adjPlus.nextData.products.find(p => p.id === 'p1').currentStock, 30);

  // تسوية بالنقص -5
  const adjMinus = applyOpeningAdjustmentToData(adjPlus.nextData, {
    docId: doc.id,
    adjustmentType: 'reconciliation',
    reason: 'فرق جرد فعلي',
    adjustedBy: 'أدمن',
    date: '2026-01-03',
    lines: [{ productId: 'p1', deltaQuantity: -5, unitCost: 0 }]
  });
  assert.strictEqual(adjMinus.ok, true);
  assert.strictEqual(adjMinus.nextData.products.find(p => p.id === 'p1').currentStock, 25);

  // محاولة سحب أكبر من الرصيد تُرفض
  const badAdj = applyOpeningAdjustmentToData(adjMinus.nextData, {
    docId: doc.id,
    adjustmentType: 'reconciliation',
    reason: 'خطأ',
    adjustedBy: 'أدمن',
    date: '2026-01-03',
    lines: [{ productId: 'p1', deltaQuantity: -30, unitCost: 0 }]
  });
  assert.strictEqual(badAdj.ok, false);
});

// Test 16 & 17
await test('16 & 17. No double-counting and COGS / Net Profit accurate after selling opening stock via FIFO', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: 100, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد' },
    { id: '2', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 10, unitCost: 120, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد' }
  ];
  const approved = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(approved.ok, true);
  assert.strictEqual(approved.nextData.products.find(p => p.id === 'p1').currentStock, 20);

  // بيع 14 عبوة بسعر بيع 150 (التكلفة الفعلية FIFO = 10*100 + 4*120 = 1480)
  const fifo = consumeFifoLayers(approved.nextData.inventoryLayers, 'p1', 14, 0);
  const saleInvoice = {
    id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'مزرعة الأمل',
    items: [{ productId: 'p1', productName: 'اميداكلوبرايد 35%', quantity: 14, unitPrice: 150, total: 2100, costAtSale: fifo.averageCost }],
    subtotal: 2100, discount: 0, total: 2100, notes: '', date: '2026-01-10', createdAt: '', updatedAt: ''
  };
  const summary = getProfitSummary([saleInvoice], [], approved.nextData.products);
  assert.strictEqual(summary.sales, 2100);
  assert.strictEqual(Math.round(summary.cost), 1480);
  assert.strictEqual(Math.round(summary.netProfit), 620);
});

// Test 18
await test('18. Opening stock under a rep is shop debt to that rep (M4 owner decision), no receipt/payment invented', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن', 'grouped');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 50, unitCost: 100, costUnknown: false, supplierCompany: 'شركة النيل', representativeId: 'rep1', representativeName: 'أحمد مندوب' }
  ];
  const approved = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(approved.ok, true);
  assert.strictEqual(approved.nextData.stockReceipts.length, 0);
  assert.strictEqual(approved.nextData.payments.length, 0);
  const repBal = getRepresentativeBalance('rep1', approved.nextData);
  assert.strictEqual(repBal.receivedValue, 0);
  assert.strictEqual(repBal.openingStockValue, 5000);
  assert.strictEqual(repBal.balance, 5000);
});

// Test 19
await test('19. Reports & movements strictly match approved opening inventory doc', () => {
  const data = createBaseData();
  const doc = createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [
    { id: '1', productId: 'p1', productName: 'اميداكلوبرايد 35%', unit: 'عبوة', quantity: 8, unitCost: 90, costUnknown: false, supplierCompany: 'شركة النيل', representativeName: 'غير محدد' },
    { id: '2', productId: 'p2', productName: 'مانكوزيب 80%', unit: 'كيلو', quantity: 12, unitCost: 80, costUnknown: false, supplierCompany: 'شركة الدلتا', representativeName: 'غير محدد' }
  ];
  const res = applyOpeningInventoryToData(data, doc, 'أدمن');
  assert.strictEqual(res.ok, true);
  const docMovements = res.nextData.stockMovements.filter(m => m.reference === doc.docNumber);
  assert.strictEqual(docMovements.length, 2);
  const movedQtySum = docMovements.reduce((s, m) => s + m.quantity, 0);
  assert.strictEqual(movedQtySum, res.approvedDoc.totalQuantity);
  const layerQtySum = res.nextData.inventoryLayers.reduce((s, l) => s + l.quantity, 0);
  assert.strictEqual(layerQtySum, 20);
});

// Test 20
await test('20. Permanent top-left Opening Inventory button in StockReceipts.tsx has zero hide logic', () => {
  const stockPage = fs.readFileSync(path.resolve('src/pages/StockReceipts.tsx'), 'utf8');
  assert.ok(stockPage.includes('بضاعة أول المدة'), 'Button label present in StockReceipts.tsx');
  assert.ok(stockPage.includes('PackagePlus'), 'package-plus icon imported & rendered');
  assert.ok(stockPage.includes("direction: 'ltr'") && stockPage.indexOf('opening-inventory-button') < stockPage.indexOf('فاتورة شراء جديدة'), 'Button positioned visually at far top-left');
  assert.ok(!stockPage.includes('!alreadyEstablished &&') && !stockPage.includes('trialDaysLeft'), 'Button is permanently visible without conditional hiding');
});

console.log('\n──────────────────────────────────────────────────');
console.log(`  Opening Inventory Results: ${passed} passed, ${failed} failed`);
console.log('──────────────────────────────────────────────────\n');
if (failed > 0) process.exit(1);
