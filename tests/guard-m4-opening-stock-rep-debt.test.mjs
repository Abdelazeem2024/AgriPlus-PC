/**
 * M4 (قرار المالك ١٨ ديسمبر): بضاعة أول المدة باسم مندوب شركة = دَين على المحل له.
 * أرقام: ١٠×٤٠ باسم المندوب + ٥×٤٠ بلا مندوب + ٣ مجهولة التكلفة باسم المندوب
 *   ⇒ رصيد المندوب ٤٠٠ (لا صفر)، كشف مدين ٤٠٠، مخزون ١٨ وحدة، تقييم معروف ٦٠٠، ربح صفر.
 * دفع ١٥٠ ⇒ ٢٥٠ بلا «دفعة زيادة». استلام ٥×٤٠ ⇒ ٤٥٠ (لا ازدواج). مرتجع مندوب ٢×٤٠ ⇒ ٣٧٠.
 * تعديل السطر ١٠←١٢ ⇒ أول مدة ٤٨٠ والرصيد ٤٥٠. حذف المستند/إلغاء اعتماده ⇒ أول مدة صفر.
 * مسودة لا تُنشئ دَينًا. أرشيف كامل من قاعدة حقيقية واستعادته ⇒ نفس الرصيد ٢٥٠؛
 * وملف النقل JSON منزوع التكلفة (D3) يحمل رابط المندوب ويجعل القيمة مجهولة مسمّاة لا صفرًا صامتًا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-'));
const libBundle = path.join(tmp, 'lib.mjs');
esbuild.buildSync({
  stdin: {
    contents: `
      export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
      export { buildRepresentativeStatement } from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};
      export { createEmptyOpeningDocument } from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};
      export { buildCostSheet } from ${JSON.stringify(path.join(ROOT, 'src/lib/booksSheet.ts'))};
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
  representatives: [{ id: 'r1', name: 'مندوب الشركة', phone: '', company: 'شركة المبيدات', region: '', notes: '', balance: 0, openingBalance: 0, createdAt: D, updatedAt: D }],
  products: [
    { id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 0, createdAt: D, updatedAt: D },
    { id: 'p2', name: 'سماد', unit: 'شيكارة', purchasePrice: 0, salePrice: 100, minStock: 0, currentStock: 0, createdAt: D, updatedAt: D }
  ],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [], auditLogs: [], expenses: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, trialStart: D,
  ...over
});
const bal = (data) => L.getRepresentativeBalance('r1', data);
const stmt = (data, from = '', to = '') => L.buildRepresentativeStatement(data.representatives[0], data, from, to);
const payables = (data) => data.representatives.reduce((s, r) => s + Math.max(0, L.getRepresentativeBalance(r.id, data).balance), 0);

let live; // بيانات المحل بعد الاعتماد والدفع والاستلام والمرتجع

await test('M4: اعتماد ١٠×٤٠ باسم مندوب ⇒ دَين ٤٠٠ في الرصيد والكشف والإجمالي، والمخزون والربح بلا اختراع', async () => {
  const m = await mountAppProvider({ bundlePath, initialData: base() });
  await m.settle(120);
  const doc = L.createEmptyOpeningDocument('مدير النظام', 'grouped');
  doc.openingDate = D;
  doc.items = [
    { id: 'i1', productId: 'p1', productName: 'مبيد', unit: 'عبوة', quantity: 10, unitCost: 40, costUnknown: false, supplierCompany: 'شركة المبيدات', representativeId: 'r1', representativeName: 'مندوب الشركة' },
    { id: 'i2', productId: 'p1', productName: 'مبيد', unit: 'عبوة', quantity: 5, unitCost: 40, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' },
    { id: 'i3', productId: 'p2', productName: 'سماد', unit: 'شيكارة', quantity: 3, unitCost: null, costUnknown: true, supplierCompany: 'شركة المبيدات', representativeId: 'r1', representativeName: 'مندوب الشركة' }
  ];
  const res = await m.ctx().approveOpeningInventory(doc, 'مدير النظام');
  assert.equal(res.ok, true, res.error || m.alerts.join(' | '));
  await m.settle(150);
  const data = m.ctx().data;
  assert.equal(data.stockReceipts.length, 0, 'اتخلقت فاتورة استلام وهمية');
  assert.equal(data.payments.length, 0);
  const b = bal(data);
  assert.deepEqual([b.openingStockValue, b.openingStockUnits, b.unknownOpeningLines, b.balance], [400, 13, 1, 400]);
  assert.deepEqual(b.unknownOpeningNames, ['سماد']);
  assert.equal(payables(data), 400);
  const st = stmt(data);
  const row = st.rows.find(r => r.type === 'بضاعة أول المدة');
  assert.ok(row, 'سطر أول المدة غايب من الكشف');
  assert.deepEqual([row.debit, row.credit, row.balance, row.unknown], [400, 0, 400, true]);
  assert.equal(st.balance, 400);
  assert.equal(st.unknownRows, 1, 'المجهول لازم يخلي الحكم مش محسوم');
  assert.match(st.verdictText, /مش محسوم/);
  // فترة بعد تاريخ أول المدة: الدَين في رصيد ما قبل الفترة، لا يختفي بالفلتر
  const stDec = stmt(data, '2026-12-02', '2026-12-31');
  assert.deepEqual([stDec.openingBalance, stDec.balance], [400, 400]);
  const summary = L.getOpeningStockSummary(data);
  assert.deepEqual([summary.value, summary.heldByRepsValue, summary.inStoreValue, summary.units], [600, 400, 200, 18]);
  assert.equal(data.products.find(p => p.id === 'p1').currentStock, 15);
  assert.equal(data.products.find(p => p.id === 'p2').currentStock, 3);
  const valuation = L.getInventoryValuation(data.inventoryLayers, data.products);
  assert.equal(valuation.value, 600, 'قيمة المخزون المعروفة ١٥×٤٠');
  const profit = L.getProfitSummary(data.invoices, data.returns, data.products, 0);
  assert.deepEqual([profit.sales, profit.cost, profit.netProfit], [0, 0, 0], 'التسجيل اخترع ربحًا');
  const sheet = JSON.stringify(L.buildCostSheet({
    costOfSales: 0, valuation: { value: 600, unknownLayers: 1, layers: 2 },
    openingStock: { value: 600, units: 18, lines: 3, heldByRepsValue: 400, unknownLines: 1 }
  }).rows);
  assert.match(sheet, /باسم مندوبين — دَين على المحل لهم/);
  live = { m, data };
});

await test('M4: دفع ١٥٠ للمندوب ⇒ الرصيد ٢٥٠ في النواة والكشف، بلا تأكيد زيادة وبلا «دفعة زيادة»', async () => {
  const { m } = live;
  const confirmsBefore = m.confirms.length;
  assert.equal(await m.ctx().addPayment({ representativeId: 'r1', representativeName: 'مندوب الشركة', amount: 150, date: '2026-12-02', notes: 'دفعة' }), true, m.alerts.join(' | '));
  await m.settle(150);
  assert.equal(m.confirms.length, confirmsBefore, 'اتطلب تأكيد زيادة على دفعة من دَين حقيقي: ' + m.confirms.join(' | '));
  const data = m.ctx().data;
  assert.equal(bal(data).balance, 250);
  const st = stmt(data);
  assert.deepEqual([st.totalDebit, st.totalCredit, st.balance], [400, 150, 250]);
  assert.equal(st.overpaid, null);
  assert.equal(payables(data), 250);
  live.data = data;
});

await test('M4: استلام ٥×٤٠ ثم مرتجع مندوب ٢ ⇒ ٤٥٠ ثم ٣٧٠ (لا ازدواج مع أول المدة)', async () => {
  const { m } = live;
  assert.equal(await m.ctx().addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب الشركة', date: '2026-12-03', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 40 }], paidAmount: 0, notes: '' }), true, m.alerts.join(' | '));
  await m.settle(150);
  let data = m.ctx().data;
  assert.deepEqual([bal(data).openingStockValue, bal(data).receivedValue, bal(data).balance], [400, 200, 450]);
  assert.equal(await m.ctx().addRepresentativeReturn({ representativeId: 'r1', date: '2026-12-04', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 40, total: 80 }], totalValue: 80, notes: '' }), true, m.alerts.join(' | '));
  await m.settle(150);
  data = m.ctx().data;
  assert.deepEqual([bal(data).returnedValue, bal(data).balance], [80, 370]);
  assert.equal(stmt(data).balance, 370, 'الكشف خالف النواة');
  live.data = data;
});

await test('M4: تعديل سطر أول المدة ١٠←١٢ ⇒ ٤٨٠/٤٥٠، وحذف المستند أو إلغاء اعتماده ⇒ أول مدة صفر، والمسودة بلا دَين', () => {
  const data = live.data;
  const edited = JSON.parse(JSON.stringify(data));
  edited.openingInventoryDocs[0].items[0].quantity = 12;
  assert.deepEqual([bal(edited).openingStockValue, bal(edited).balance, stmt(edited).balance], [480, 450, 450]);
  const costEdited = JSON.parse(JSON.stringify(data));
  costEdited.openingInventoryDocs[0].items[0].unitCost = 50;
  assert.deepEqual([bal(costEdited).openingStockValue, bal(costEdited).balance], [500, 470]);
  const deleted = { ...data, openingInventoryDocs: [] };
  assert.deepEqual([bal(deleted).openingStockValue, bal(deleted).balance], [0, -30]);
  const cancelled = JSON.parse(JSON.stringify(data));
  cancelled.openingInventoryDocs[0].status = 'draft';
  assert.deepEqual([bal(cancelled).openingStockValue, bal(cancelled).balance], [0, -30]);
  assert.equal(stmt(cancelled).rows.some(r => r.type === 'بضاعة أول المدة'), false);
  // نقل السطر لمندوب آخر ينقل الدَين معه
  const moved = JSON.parse(JSON.stringify(data));
  moved.representatives.push({ id: 'r2', name: 'مندوب تاني', openingBalance: 0 });
  moved.openingInventoryDocs[0].items.forEach(it => { if (it.representativeId === 'r1') it.representativeId = 'r2'; });
  assert.equal(bal(moved).openingStockValue, 0);
  assert.equal(L.getRepresentativeBalance('r2', moved).balance, 400);
  // بلا مندوب وحده: لا دَين على أحد، ورصيد العميل الافتتاحي كما هو
  const noRep = base({ openingInventoryDocs: [{ id: 'od', status: 'approved', openingDate: D, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 40 }] }] });
  assert.equal(bal(noRep).balance, 0);
  assert.equal(L.getOpeningStockSummary(noRep).heldByRepsValue, 0);
  const cust = { ...noRep.customers[0], openingBalance: 700 };
  assert.equal(L.getCustomerBalance(cust, noRep), 700);
});

await test('M4: أرشيف كامل من قاعدة حقيقية واستعادته ⇒ الدَين يرجع ٢٥٠، وملف النقل يسمّي المجهول', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'm4-opening-debt' });
  const payload = basePayload({
    representatives: [{ id: 'r1', name: 'مندوب الشركة', phone: '', company: 'شركة المبيدات', region: '', notes: '', openingBalance: 0, createdAt: D, updatedAt: D }],
    products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: D, updatedAt: D }],
    invoices: [], collections: [], stockMovements: [],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 40, receiptId: 'opening:od1', date: D, seq: 1, createdAt: D }],
    openingInventoryDocs: [{
      id: 'od1', docNumber: 'OD-1', openingDate: D, createdAt: D, updatedAt: D, approvedAt: D,
      createdBy: 'مدير النظام', approvedBy: 'مدير النظام', status: 'approved', entryMode: 'grouped',
      groups: [], itemCount: 1, totalQuantity: 10, totalValuedAmount: 400, unknownCostCount: 0, notes: '',
      items: [{ id: 'i1', productId: 'p1', productName: 'مبيد', unit: 'عبوة', quantity: 10, unitCost: 40, costUnknown: false, supplierCompany: 'شركة المبيدات', representativeId: 'r1', representativeName: 'مندوب الشركة' }]
    }],
    payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب الشركة', amount: 150, date: '2026-12-02', notes: 'دفعة', createdAt: D }]
  });
  payload.__replaceTables = ['customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
    'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers',
    'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'];
  const seed = db.saveAllData(payload);
  assert.equal(seed.success, true, 'seed: ' + (seed.error || ''));
  assert.equal(bal(db.loadAllData()).balance, 250, 'الرصيد بعد الحفظ والتحميل من القاعدة');
  // ملف النقل JSON: التكلفة منزوعة بقرار D3، لكن رابط المندوب باقٍ والقيمة مجهولة مسمّاة
  const transfer = JSON.parse(db.exportJson({ mode: 'sanitized' }));
  assert.equal(JSON.parse(db.exportJson()).openingInventoryDocs[0].items[0].unitCost, 40, 'الكامل بلا تكلفة أول المدة');
  assert.equal(transfer.openingInventoryDocs[0].items[0].representativeId, 'r1');
  assert.equal(transfer.openingInventoryDocs[0].items[0].unitCost, undefined);
  const transferBal = bal(transfer);
  assert.deepEqual([transferBal.openingStockValue, transferBal.unknownOpeningLines], [0, 1]);
  // الأرشيف الكامل: تصدير ثم مسح ثم استعادة ⇒ نفس الدَين بالقيمة
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const ctx = { dbMod: db, licenseMod: req(path.join(ROOT, 'electron', 'license.cjs')), userDataDir: userData, appVersion: '1.7.43', appInstallDir: '' };
  const archivePath = path.join(work, 'm4.agpbackup');
  const created = await backupArchive.createBackupArchive(ctx, { destFilePath: archivePath, password: 'm4-pass-123', reason: 'manual_export' });
  assert.equal(created.success, true, JSON.stringify(created));
  const wiped = db.saveAllData({ ...payload, openingInventoryDocs: [], payments: [] });
  assert.equal(wiped.success, true, 'wipe: ' + (wiped.error || ''));
  assert.equal(bal(db.loadAllData()).balance, 0);
  const restored = await backupArchive.restoreBackupArchive(ctx, { filePath: archivePath, password: 'm4-pass-123', backupBeforeRestore: false });
  assert.equal(restored.success, true, JSON.stringify(restored).slice(0, 300));
  const after = db.loadAllData();
  assert.deepEqual([bal(after).openingStockValue, bal(after).paid, bal(after).balance], [400, 150, 250]);
  assert.equal(stmt(after).balance, 250);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
