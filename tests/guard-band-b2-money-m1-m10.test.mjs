/**
 * باند B2 (M1–M8 + M10 + مصروفات/زيادة استلام) — أرقام محسوبة لكل بند.
 * M1: شراء ٥×٦٠ و٥×٨٠، بيع ١٠، مرتجع ٥ ⇒ طبقة ٥×٦٠ الأصلية (لا ٥×٧٠ متوسط).
 * M2: رف ٢×٦٠، بيع ٥ (عجز ٣)، مرتجعات ٢+١+٢ ⇒ العجز أولًا تراكميًا، بلا قيمة رف مخترعة.
 * M3: مرتجع ٤٠٠/مسترد ٤٠٠ اتعدّل لـ٢٠٠/٢٠٠ والكاش مع العميل ⇒ محتجز ٢٠٠ بوسم مطابق.
 * M4: أول مدة ١٠×١٠٠ باسم مندوب ⇒ دَين على المحل له ١٠٠٠ في رصيده والورقة تسمّيه دَينًا.
 * M5: بند ٢×٣٠٠ بإجمالي مرسل ٥٨٠ ⇒ رفض صريح بالاسم و٥٨٠ و٦٠٠، إنشاءً وتعديلًا.
 * M6: استلام رجعي ٥×٨٣ لا يعيد تسعير فاتورة مختومة ٢×١٣٩ (قرار الختم ٣٠ ديسمبر) ⇒ التكلفة ١٣٩ ثابتة ولا إشعار إعادة تسعير.
 * M7: فرق −١٨٠ وعجز ٣×٦٠ ⇒ العجز هو السبب؛ فرق −٢٣٠ ⇒ جزء ١٨٠ وباقي −٥٠.
 * M8: مرتجع مندوب فوق المستلم بلا اسم في المدخل ⇒ الرسالة باسم «أحمد» لا undefined.
 * M10: فاتورة ٤٠٠ ودفع ٥٠٠ ⇒ «رصيد دائن للعميل 100» في البلوك والرول، لا «المتبقي -100».
 * مصروفات: مبيعات ١٠٠٠ وتكلفة ٦٠٠ ومصروفات ١٥٠ ⇒ صافي ٢٥٠.
 * زيادة استلام: إجمالي ١٠٠٠ ومدفوع ١٢٠٠ ⇒ تأكيد بالزيادة ٢٠٠ وتدقيق موثق، إنشاءً وتعديلًا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b2-'));
const libBundle = path.join(tmp, 'lib.mjs');
esbuild.buildSync({
  stdin: {
    contents: `
      export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
      export { buildCostSheet } from ${JSON.stringify(path.join(ROOT, 'src/lib/booksSheet.ts'))};
      export { buildInvoiceSheet } from ${JSON.stringify(path.join(ROOT, 'src/lib/invoicePrint.ts'))};
      export { cashKeptOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};
    `, resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: libBundle, logLevel: 'error',
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});
const L = await import(pathToFileURL(libBundle).href);
const bundlePath = await buildAppContextBundle();

const D = '2026-12-01';
const base = (over = {}) => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [{ id: 'r1', name: 'أحمد', phone: '', region: '', notes: '', balance: 0, createdAt: D, updatedAt: D }],
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 10, createdAt: D, updatedAt: D }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [], auditLogs: [], expenses: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, trialStart: D,
  ...over
});
const layersOf = (m) => (m.ctx().data.inventoryLayers || [])
  .filter((l) => l.productId === 'p1' && Number(l.quantity) > 0)
  .map((l) => ({ q: Number(l.quantity), cost: Number(l.unitCost), date: String(l.date).slice(0, 10), receiptId: l.receiptId, unknown: l.costUnknown === true }))
  .sort((a, b) => a.date.localeCompare(b.date) || a.cost - b.cost);

await test('M1: مرتجع ٥ من بيع ٥×٦٠+٥×٨٠ يرجع ٥×٦٠ الأصلية لا متوسط ٧٠، والتالي ٥×٨٠', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base({
    inventoryLayers: [
      { id: 'L1', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'rc1', date: '2026-12-01', seq: 1 },
      { id: 'L2', productId: 'p1', quantity: 5, unitCost: 80, receiptId: 'rc2', date: '2026-12-05', seq: 2 }
    ]
  }) });
  await m.settle(120);
  assert.equal(await m.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 200, total: 2000 }], subtotal: 2000, discount: 0, total: 2000, notes: '', date: '2026-12-06' }, 0), true);
  await m.settle(120);
  const invId = m.ctx().data.invoices[0].id;
  assert.equal(await m.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000 }], total: 1000, refundAmount: 0, notes: '', date: '2026-12-07' }), true);
  await m.settle(120);
  assert.deepEqual(layersOf(m), [{ q: 5, cost: 60, date: '2026-12-01', receiptId: 'rc1', unknown: false }]);
  const item1 = m.ctx().data.returns[0].items[0];
  assert.equal(item1.costAtSale, 60);
  assert.deepEqual(item1.returnCostParts.map((p) => [p.quantity, p.unitCost, p.receiptId]), [[5, 60, 'rc1']]);
  assert.equal(await m.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000 }], total: 1000, refundAmount: 0, notes: '', date: '2026-12-08' }), true);
  await m.settle(120);
  assert.deepEqual(layersOf(m).map((l) => [l.q, l.cost]), [[5, 60], [5, 80]]);
  assert.equal(m.ctx().data.returns[1].items[0].costAtSale, 80);
});

await test('M2: بيع فوق المخزون — العجز أولًا تراكميًا، ولا طبقة قبل سداد العجز', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 2, createdAt: D, updatedAt: D }],
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 2, unitCost: 60, receiptId: 'rc1', date: '2026-12-01', seq: 1 }]
  }) });
  await m.settle(120);
  assert.equal(await m.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: '2026-12-02' }, 0), true);
  await m.settle(120);
  assert.equal(m.ctx().data.products[0].currentStock, -3);
  const invId = m.ctx().data.invoices[0].id;
  const ret = async (qty, date) => {
    assert.equal(await m.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مبيد', quantity: qty, unitPrice: 200, total: qty * 200 }], total: qty * 200, refundAmount: 0, notes: '', date }), true);
    await m.settle(120);
  };
  await ret(2, '2026-12-03');
  assert.equal(m.ctx().data.products[0].currentStock, -1);
  assert.deepEqual(layersOf(m), [], 'رجوع العجز خلق طبقة');
  assert.equal(m.ctx().data.returns[0].items[0].shortfallQty, 2);
  await ret(1, '2026-12-04');
  assert.equal(m.ctx().data.products[0].currentStock, 0);
  assert.deepEqual(layersOf(m), []);
  await ret(2, '2026-12-05');
  assert.equal(m.ctx().data.products[0].currentStock, 2);
  assert.deepEqual(layersOf(m).map((l) => [l.q, l.cost, l.receiptId]), [[2, 60, 'rc1']]);
  // نفس الاتفاقية في إعادة التخصيص والتقييم: لا قيمة رف من وحدات العجز
  const data = m.ctx().data;
  const realloc = L.reallocateProductFifo({ productId: 'p1', invoices: data.invoices, receipts: [{ id: 'rc1', representativeId: 'r1', date: '2026-12-01', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitCost: 60 }] }], openingDocs: [], returns: data.returns, adjustments: [], repReturns: [], layers: [] });
  assert.deepEqual(realloc.layers.map((l) => [Number(l.quantity), Number(l.unitCost)]), [[2, 60]]);
  const summary = L.stockShortfallSummary(data.invoices, data.returns);
  assert.deepEqual([summary.quantity, summary.value], [0, 0], 'العجز الصافي بعد رجوعه كله لازم صفر');
});

await test('M2: المجهول قبل المعروف ولو كان المعروف أقدم (سياسة المالك المعتمدة)', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 5, createdAt: D, updatedAt: D }],
    inventoryLayers: [
      { id: 'L1', productId: 'p1', quantity: 3, unitCost: 60, receiptId: 'rc1', date: '2026-12-01', seq: 1 },
      { id: 'L2', productId: 'p1', quantity: 2, unitCost: 0, costUnknown: true, receiptId: 'rc2', date: '2026-12-05', seq: 2 }
    ]
  }) });
  await m.settle(120);
  assert.equal(await m.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: '2026-12-06' }, 0), true);
  await m.settle(120);
  const invId = m.ctx().data.invoices[0].id;
  assert.equal(await m.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }], total: 400, refundAmount: 0, notes: '', date: '2026-12-07' }), true);
  await m.settle(120);
  const item = m.ctx().data.returns[0].items[0];
  assert.equal(item.costUnknown, true);
  assert.deepEqual(layersOf(m).map((l) => [l.q, l.cost, l.unknown]), [[2, 0, true]]);
});

await test('M3: تعديل مرتجع ٤٠٠←٢٠٠ والكاش مع العميل ⇒ محتجز ٢٠٠ بوسم مطابق يقراه القارئ', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 0, createdAt: D, updatedAt: D }],
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 2, unitCost: 60, receiptId: 'rc1', date: '2026-12-01', seq: 1 }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 60, consumedLayers: [{ layerId: 'L1', productId: 'p1', quantity: 2, unitCost: 60, costUnknown: false, date: '2026-12-01', receiptId: 'rc1' }] }], subtotal: 400, discount: 0, total: 400, notes: '', date: '2026-12-02', createdAt: D }],
    collections: [{ id: 'col1', customerId: 'c1', customerName: 'عميل', invoiceId: 'i1', amount: 400, date: '2026-12-02', notes: '' }],
    returns: [{ id: 'ret1', customerId: 'c1', customerName: 'عميل', invoiceId: 'i1', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 60 }], total: 400, totalCost: 120, refundAmount: 400, notes: '', date: '2026-12-03', createdAt: D }]
  }) });
  await m.settle(120);
  const realConfirm = m.env.win.electronAPI.showConfirmSync;
  m.env.win.electronAPI.showConfirmSync = (msg) => { m.confirms.push(String(msg)); return !String(msg).includes('رجّع الكاش'); };
  try {
    const okUpdate = await m.ctx().updateReturn('ret1', { customerId: 'c1', customerName: 'عميل', invoiceId: 'i1', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 200, notes: '', date: '2026-12-03' });
    assert.equal(okUpdate, true, 'alerts: ' + m.alerts.join(' | ') + ' confirms: ' + m.confirms.join(' | '));
  } finally { m.env.win.electronAPI.showConfirmSync = realConfirm; }
  await m.settle(120);
  const ret = m.ctx().data.returns[0];
  assert.deepEqual([ret.total, ret.refundAmount, ret.cashNotReturned], [200, 200, 200]);
  assert.match(ret.notes, /\[كاش لم يُرَد: 200\.00\]/);
  assert.equal(L.cashKeptOf(ret), 200);
});

await test('M4: أول مدة باسم مندوب دَين على المحل له — الرصيد ١٠٠٠ والورقة تسمّيه دَينًا', () => {
  const docs = [{ id: 'od1', status: 'approved', openingDate: D, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100, representativeId: 'r1' }] }];
  const summary = L.getOpeningStockSummary({ openingInventoryDocs: docs });
  assert.deepEqual([summary.value, summary.heldByRepsValue, summary.heldByRepsUnits], [1000, 1000, 10]);
  const balance = L.getRepresentativeBalance('r1', { representatives: [{ id: 'r1', name: 'أحمد' }], stockReceipts: [], representativeReturns: [], payments: [], products: [], openingInventoryDocs: docs });
  assert.equal(balance.openingStockValue, 1000);
  assert.equal(balance.balance, 1000);
  const sheet = L.buildCostSheet({
    costOfSales: 0,
    valuation: { value: 1000, unknownLayers: 0, layers: 1 },
    openingStock: { value: 1000, units: 10, lines: 1, heldByRepsValue: 1000, unknownLines: 0 }
  });
  const text = JSON.stringify(sheet.rows);
  assert.match(text, /باسم مندوبين — دَين على المحل لهم/);
});

await test('M5: إجمالي بند ٥٨٠ مقابل ٢×٣٠٠=٦٠٠ يُرفض بالاسم والرقمين إنشاءً وتعديلًا', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base() });
  await m.settle(120);
  const bad = { customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 580 }], subtotal: 580, discount: 0, total: 580, notes: '', date: '2026-12-02' };
  assert.equal(await m.ctx().addInvoice(bad, 0), false);
  await m.settle(80);
  assert.equal(m.ctx().data.invoices.length, 0);
  assert.match(m.alerts.join(' | '), /مبيد/);
  assert.match(m.alerts.join(' | '), /580/);
  assert.match(m.alerts.join(' | '), /600/);
  assert.equal(await m.ctx().addInvoice({ ...bad, items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600 }], subtotal: 600, total: 600 }, 0), true);
  await m.settle(120);
  const invId = m.ctx().data.invoices[0].id;
  m.alerts.length = 0;
  assert.equal(await m.ctx().updateInvoice(invId, { items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 580 }], subtotal: 580, total: 580 }), false);
  await m.settle(80);
  assert.match(m.alerts.join(' | '), /580/);
  assert.equal(m.ctx().data.invoices[0].total, 600);
  // سطر قديم مخزَّن لم يتغيّر لا يقفل تعديلًا آخر
  assert.equal(L.invoiceLineTotalMismatch(
    [{ productName: 'مبيد', quantity: 2, unitPrice: 300, total: 580 }],
    [{ productName: 'مبيد', quantity: 2, unitPrice: 300, total: 580 }]
  ), null);
});

await test('M6: استلام رجعي لا يعيد تسعير فاتورة مختومة — التكلفة ثابتة ولا إشعار إعادة تسعير', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base({
    products: [
      { id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 139, salePrice: 300, minStock: 0, currentStock: 0, createdAt: D, updatedAt: D },
      { id: 'p2', name: 'سماد', unit: 'شيكارة', purchasePrice: 50, salePrice: 100, minStock: 0, currentStock: 0, createdAt: D, updatedAt: D }
    ],
    stockReceipts: [{ id: 'rcOld', representativeId: 'r1', representativeName: 'أحمد', date: '2026-12-09', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitCost: 139, total: 278 }], totalValue: 278, paidAmount: 0, notes: '', createdAt: D }],
    invoices: [
      { id: 'i9', number: 'INV-9', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600, costAtSale: 139, consumedLayers: [{ layerId: 'Lold', productId: 'p1', quantity: 2, unitCost: 139, costUnknown: false, date: '2026-12-09', receiptId: 'rcOld' }] }], subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-10', createdAt: D },
      { id: 'i10', number: 'INV-10', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 50 }], subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-12-10', createdAt: D }
    ]
  }) });
  await m.settle(120);
  assert.equal(await m.ctx().addStockReceipt({ representativeId: 'r1', representativeName: 'أحمد', date: '2026-12-01', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 83 }], paidAmount: 0, notes: '' }), true);
  await m.settle(150);
  // قرار الختم: ٢×١٣٩ مختومة عند البيع؛ الاستلام الرجعي ٨٣ يبني طبقاته
  // ولا يحرّك ربح فاتورة قائمة، فلا إشعار/تدقيق إعادة تسعير.
  const line9 = m.ctx().data.invoices.find((i) => i.id === 'i9').items[0];
  assert.equal(line9.costAtSale, 139);
  assert.deepEqual(line9.consumedLayers.map((l) => [l.quantity, l.unitCost]), [[2, 139]]);
  const notice = String(m.ctx().saveNotice || '');
  assert.doesNotMatch(notice, /278 ← 166/);
  assert.doesNotMatch(notice, /INV-10/);
  const audit = (m.saveCalls.at(-1).auditLogs || []).map((a) => String(a.details || '')).join(' | ');
  assert.doesNotMatch(audit, /278 ← 166/);
});

await test('M7: العجز سبب فقط عند المطابقة، وإلا جزء مسمّى + باقي', () => {
  const sheet = (costOfSales) => L.buildCostSheet({
    costOfSales,
    valuation: { value: 0, unknownLayers: 0, layers: 0 },
    openingStock: { value: 120, units: 2, lines: 1, heldByRepsValue: 0, unknownLines: 0 },
    stockShortfall: { quantity: 3, value: 180, names: ['مبيد'] }
  }).scope.join(' | ');
  const exact = sheet(300); // 120 − 0 − 300 = −180 = −قيمة العجز
  assert.match(exact, /سبب الفرق بيع فوق المخزون: 3 وحدة \(مبيد\)/);
  assert.match(exact, /180/);
  const partial = sheet(350); // الفرق −230: جزء −180 وباقي −50
  assert.match(partial, /جزء مفسَّر بـبيع فوق المخزون/);
  assert.match(partial, /والباقي .-50/);
  assert.doesNotMatch(partial, /سبب الفرق بيع فوق المخزون/);
});

await test('M8: رسالة مرتجع المندوب باسم «أحمد» من البيانات لا undefined', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base({
    stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'أحمد', date: D, items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100, total: 500 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: D }],
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'rc1', date: D, seq: 1 }]
  }) });
  await m.settle(120);
  assert.equal(await m.ctx().addRepresentativeReturn({ representativeId: 'r1', date: '2026-12-02', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 100, total: 1000 }], totalValue: 1000, notes: '' }), false);
  await m.settle(80);
  const said = m.alerts.join(' | ');
  assert.match(said, /أحمد/);
  assert.doesNotMatch(said, /undefined/);
});

await test('M10: فاتورة ٤٠٠ ودفع ٥٠٠ ⇒ رصيد دائن للعميل 100 في البلوك والرول', () => {
  const inv = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, notes: '', date: '2026-12-01', createdAt: D };
  const data = (size) => ({
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', invoicePaperSize: size },
    customers: [{ id: 'c1', name: 'عميل', openingBalance: 0 }],
    invoices: [inv], returns: [],
    collections: [{ id: 'col1', customerId: 'c1', customerName: 'عميل', invoiceId: 'i1', amount: 500, date: '2026-12-01', notes: '' }]
  });
  for (const size of ['A4', '80mm']) {
    const notes = (L.buildInvoiceSheet(inv, data(size)).options?.notes || []).join(' | ');
    assert.match(notes, /رصيد دائن للعميل 100/, size + ': ' + notes);
    assert.doesNotMatch(notes, /المتبقي -100|على الحساب -100/, size + ': ' + notes);
  }
});

await test('مصروفات: مبيعات ١٠٠٠ وتكلفة ٦٠٠ ومصروفات ١٥٠ ⇒ صافي الربح ٢٥٠', () => {
  const summary = L.getProfitSummary(
    [{ id: 'i1', total: 1000, discount: 0, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }] }],
    [], [{ id: 'p1', name: 'مبيد', purchasePrice: 60 }], 150
  );
  assert.equal(summary.knownNetProfit, 250);
  assert.equal(summary.netProfit, 250);
});

await test('زيادة استلام: تأكيد بالزيادة ٢٠٠ وتدقيق موثق إنشاءً وتعديلًا، والرفض يوقف الحفظ', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: D, updatedAt: D }]
  }) });
  await m.settle(120);
  assert.equal(await m.ctx().addStockReceipt({ representativeId: 'r1', representativeName: 'أحمد', date: D, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100 }], paidAmount: 1200, notes: '' }), true);
  await m.settle(150);
  assert.match(m.confirms.join(' | '), /الزيادة 200/);
  let audit = (m.saveCalls.at(-1).auditLogs || []).map((a) => String(a.details || '')).join(' | ');
  assert.match(audit, /زيادة مدفوعة مقبولة بالتأكيد: 200/);
  const receiptId = m.ctx().data.stockReceipts[0].id;
  m.confirms.length = 0;
  assert.equal(await m.ctx().updateStockReceipt(receiptId, { representativeId: 'r1', representativeName: 'أحمد', date: D, items: [{ productId: 'p1', productName: 'مبيد', quantity: 8, unitCost: 100 }], paidAmount: 1000, notes: '' }), true);
  await m.settle(150);
  assert.match(m.confirms.join(' | '), /الزيادة 200/);
  audit = (m.saveCalls.at(-1).auditLogs || []).map((a) => String(a.details || '')).join(' | ');
  assert.match(audit, /زيادة مدفوعة مقبولة بالتأكيد: 200/);
  const realConfirm = m.env.win.electronAPI.showConfirmSync;
  m.env.win.electronAPI.showConfirmSync = () => false;
  try {
    assert.equal(await m.ctx().addStockReceipt({ representativeId: 'r1', representativeName: 'أحمد', date: D, items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitCost: 100 }], paidAmount: 500, notes: '' }), false);
  } finally { m.env.win.electronAPI.showConfirmSync = realConfirm; }
  await m.settle(80);
  assert.equal(m.ctx().data.stockReceipts.length, 1);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
