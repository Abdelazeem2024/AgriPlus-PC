/**
 * تحقق لاحق عالي ١٣ — قاعدة اليقين أو التأكد (وكيل اليقين + وكيل التوقف).
 * عملة/إشارة: «-1000 ج.م» و«1000 -» و«1000 ج.م-» و«ج.م -1000» كانت
 * تمرّ الاستيراد وتخرج رصيداً +1000. متداخل: أقواس شرائح التكلفة
 * وreturnCostParts وrestoredLayers وunknownQty ورصيد المندوب وتكلفة
 * حركة المخزون كانت خارج المواصفات. جزئي بلا شرائح: كمية ٢ تكلفة ٦٠
 * unknownQty ١ ⇒ مؤكد ٤٠ ومجهول ١٠٠ لا صفر و٢٠٠.
 * الأبواب الثلاثة: Electron نصي ومتدفق ومتصفح. تحكم سلبي لكل عيب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import esbuild from 'esbuild';
import { loadArchiveModule, basePayload, SqliteCompat } from './helpers/db-harness.mjs';

let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, `${m} — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const clone = (v) => JSON.parse(JSON.stringify(v));
const DAY = '2026-12-01';
const FORMS = ['-1000 ج.م', '1000 -', '1000 ج.م-', 'ج.م -1000'];

const tmpBundle = path.join(os.tmpdir(), `agri-verifier2-lib-${process.pid}.cjs`);
await esbuild.build({
  stdin: {
    contents: `export { getProfitSummary, getCustomerBalance, getRepresentativeBalance } from './src/lib/accounting.ts';
export { reallocateImportCosts, importFromJSONAsync } from './src/db/storage.ts';
export { parseAmount } from './src/lib/amounts.ts';`,
    resolveDir: process.cwd(), loader: 'ts'
  },
  bundle: true, format: 'cjs', platform: 'node', outfile: tmpBundle, logLevel: 'silent'
});
const lib = require(tmpBundle);
const profitOf = (data) => lib.getProfitSummary(data.invoices, data.returns || [], data.products, 0);
const invoice = (items, total) => ({
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', items,
  subtotal: total, discount: 0, total, notes: '', date: DAY, createdAt: DAY, updatedAt: DAY
});
const partialLine = {
  productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200,
  costAtSale: 60, costUnknown: true, unknownQty: 1
};

// ── قارئ المخزَّن والرصيد: لا +1000، والمحفوظ كما كان ──
for (const form of FORMS) {
  eq(lib.parseAmount(form).value, null, `١٣ مخزَّن «${form}» غير مقروء لا +١٠٠٠`);
  const bal = lib.getCustomerBalance({ id: 'c1', openingBalance: form },
    { invoices: [], collections: [], returns: [], customerSettlements: [] });
  ok(bal !== 1000, `١٣ رصيد عميل «${form}» ليس +١٠٠٠ (مقاس ${bal})`);
  const rep = lib.getRepresentativeBalance('r1', {
    representatives: [{ id: 'r1', openingBalance: form }],
    stockReceipts: [], representativeReturns: [], payments: [], products: [], openingInventoryDocs: []
  });
  ok(rep.balance !== 1000 && rep.unknownOpeningBalance === true,
    `١٣ رصيد مندوب «${form}» مجهول مسمّى لا +١٠٠٠ (مقاس ${rep.balance})`);
}
eq(lib.parseAmount('-1000').value, -1000, '١٣ «-1000» سالب صريح محفوظ');
eq(lib.parseAmount('1000 ج.م').value, 1000, '١٣ «1000 ج.م» بلا إشارة موجبة محفوظة');
eq(lib.parseAmount('(1000)').value, -1000, '١٣ مخزَّن قديم «(1000)» سالب محفوظ');

// ── جزئي بلا شرائح: ٤٠ مؤكد + ١٠٠ مجهول ──
{
  const p = profitOf({ invoices: [invoice([clone(partialLine)], 200)], returns: [], products: [{ id: 'p1' }] });
  eq(p.netProfit, 40, 'جزئي بلا شرائح: مؤكد ١×(١٠٠−٦٠)=٤٠ لا صفر');
  eq(p.unknownCostSales, 100, 'جزئي بلا شرائح: مجهول ١٠٠ لا ٢٠٠');
  eq(p.cost, 60, 'جزئي بلا شرائح: تكلفة معروفة ٦٠');
  // بعجز مسمّى بدل unknownQty، وبكليهما معاً (لا عدّ مزدوج)
  for (const line of [
    { ...partialLine, unknownQty: undefined, stockShortfall: 1 },
    { ...partialLine, stockShortfall: 1 }
  ]) {
    const q = profitOf({ invoices: [invoice([clone(line)], 200)], returns: [], products: [{ id: 'p1' }] });
    eq(q.netProfit, 40, 'جزئي بعجز/كليهما: مؤكد ٤٠');
    eq(q.unknownCostSales, 100, 'جزئي بعجز/كليهما: مجهول ١٠٠ بلا عدّ مزدوج');
  }
  // هدية جزئية: معروف صفر بدليله
  const gift = profitOf({
    invoices: [invoice([{ ...partialLine, costAtSale: 0, costKnownZero: true }], 200)],
    returns: [], products: [{ id: 'p1' }]
  });
  eq(gift.netProfit, 100, 'هدية جزئية: مؤكد ١٠٠');
  eq(gift.unknownCostSales, 100, 'هدية جزئية: مجهول ١٠٠');
  // مجهول كامل بلا كمية مسمّاة يبقى كاملاً كما كان
  const whole = profitOf({
    invoices: [invoice([{ ...partialLine, unknownQty: undefined }], 200)],
    returns: [], products: [{ id: 'p1' }]
  });
  eq(whole.netProfit, 0, 'مجهول كامل: مؤكد صفر كما كان');
  eq(whole.unknownCostSales, 200, 'مجهول كامل: مجهول ٢٠٠ كما كان');
  // مرتجع جزئي بلا شرائح: بيع ٢ ربحه ٨٠، مرتجع ٢ نصفه معروف
  const withReturn = profitOf({
    invoices: [invoice([{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 }], 200)],
    returns: [{
      id: 'ret1', customerId: 'c1', invoiceId: 'i1', total: 200, totalCost: 60, refundAmount: 0, date: DAY,
      items: [clone(partialLine)]
    }],
    products: [{ id: 'p1' }]
  });
  eq(withReturn.netProfit, 40, 'مرتجع جزئي بلا شرائح: ٨٠−٤٠=٤٠ مؤكد');
  eq(withReturn.unknownCostReturns, 100, 'مرتجع جزئي بلا شرائح: مجهول مرتجع ١٠٠');
  // إعادة تخصيص الاستيراد لا تملأ المجهول ولا تبتلع المعروف
  const re = lib.reallocateImportCosts({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 70, salePrice: 100, currentStock: 8, createdAt: DAY }],
    customers: [{ id: 'c1', name: 'أحمد' }],
    invoices: [invoice([clone(partialLine)], 200)],
    stockReceipts: [{
      id: 'rec1', representativeId: 'r1', representativeName: 'مندوب',
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 70 }],
      totalValue: 700, paidAmount: 0, date: DAY, notes: '', createdAt: DAY
    }],
    returns: [], representativeReturns: [],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 8, unitCost: 70, receiptId: 'rec1', date: DAY, seq: 1 }],
    openingInventoryDocs: [], openingInventoryAdjustments: []
  }, {});
  const rp = profitOf(re.data);
  eq(rp.netProfit, 40, 'استيراد جزئي بلا شرائح: مؤكد ٤٠ بعد إعادة التخصيص');
  eq(rp.unknownCostSales, 100, 'استيراد جزئي بلا شرائح: مجهول ١٠٠ لا يُملأ FIFO');
}

// ── Electron نصي: عملة/إشارة + متداخل ──
const { db } = loadArchiveModule({ tag: 'guard-verifier2-1767' });
const custPayload = (form) => basePayload({
  customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: form, createdAt: DAY, updatedAt: DAY }]
});
for (const form of FORMS) {
  const v = db.validateAndSanitizeImportPayload(clone(custPayload(form)));
  eq(v.ok, false, `١٣ Electron رصيد عميل «${form}» مرفوض`);
  ok(/أقواس\/إشارة/.test(JSON.stringify(v.error || '')), `١٣ Electron رفض «${form}» يسمّي الأقواس/الإشارة`);
  const vr = db.validateAndSanitizeImportPayload(clone(basePayload({
    representatives: [{ id: 'r1', name: 'مندوب', openingBalance: form, createdAt: DAY, updatedAt: DAY }]
  })));
  eq(vr.ok, false, `١٣ Electron رصيد مندوب «${form}» مرفوض`);
}
eq(db.validateAndSanitizeImportPayload(clone(custPayload('-1000'))).ok, true, '١٣ Electron «-1000» يمر كما كان');
eq(db.validateAndSanitizeImportPayload(clone(custPayload('1000 ج.م'))).ok, true, '١٣ Electron «1000 ج.م» يمر كما كان');

const lineBase = { productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 };
const nestedCases = [
  ['consumedLayers.unitCost', basePayload({ invoices: [invoice([{ ...lineBase, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 2, unitCost: '(60)', costUnknown: false, date: DAY }] }], 200)], collections: [] })],
  ['consumedLayers.quantity', basePayload({ invoices: [invoice([{ ...lineBase, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: '(2)', unitCost: 60, costUnknown: false, date: DAY }] }], 200)], collections: [] })],
  ['unknownQty', basePayload({ invoices: [invoice([{ ...lineBase, costUnknown: true, unknownQty: '(1)' }], 200)], collections: [] })],
  ['stockShortfall', basePayload({ invoices: [invoice([{ ...lineBase, costUnknown: true, stockShortfall: '1-' }], 200)], collections: [] })],
  ['returnCostParts.unitCost', basePayload({ returns: [{ id: 'ret1', number: 'R1', customerId: 'c1', items: [{ ...lineBase, quantity: 1, total: 100, returnCostParts: [{ quantity: 1, unitCost: '(60)' }] }], total: 100, totalCost: 60, refundAmount: 0, date: DAY, createdAt: DAY }] })],
  ['returnCostParts.quantity', basePayload({ returns: [{ id: 'ret1', number: 'R1', customerId: 'c1', items: [{ ...lineBase, quantity: 1, total: 100, returnCostParts: [{ quantity: '(1)', unitCost: 60 }] }], total: 100, totalCost: 60, refundAmount: 0, date: DAY, createdAt: DAY }] })],
  ['restoredLayers.unitCost', basePayload({ returns: [{ id: 'ret1', number: 'R1', customerId: 'c1', items: [{ ...lineBase, quantity: 1, total: 100, restoredLayers: [{ productId: 'p1', quantity: 1, unitCost: '(60)', receiptId: 'r1' }] }], total: 100, totalCost: 60, refundAmount: 0, date: DAY, createdAt: DAY }] })],
  ['repReturn consumedLayers.unitCost', basePayload({ representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 60, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 1, unitCost: '(60)', costUnknown: false, date: DAY }] }], totalValue: 60, paidAmount: 0, date: DAY, notes: '', createdAt: DAY }] })],
  ['repReturn manualUnitCost', basePayload({ representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 60, manualUnitCost: '(60)' }], totalValue: 60, paidAmount: 0, date: DAY, notes: '', createdAt: DAY }] })],
  ['representatives.balance', basePayload({ representatives: [{ id: 'r1', name: 'مندوب', balance: '1000 -', createdAt: DAY, updatedAt: DAY }] })],
  ['stockMovements.unitCost', basePayload({ stockMovements: [{ id: 'sm1', productId: 'p1', productName: 'مبيد', type: 'out', quantity: 2, unitCost: '(60)', reference: 'x', date: DAY, notes: '' }] })],
  ['stockMovements.cost', basePayload({ stockMovements: [{ id: 'sm1', productId: 'p1', productName: 'مبيد', type: 'out', quantity: 2, cost: '60-', reference: 'x', date: DAY, notes: '' }] })],
  ['consumedLayers.unitCost سالب', basePayload({ invoices: [invoice([{ ...lineBase, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 2, unitCost: -60, costUnknown: false, date: DAY }] }], 200)], collections: [] })]
];
for (const [label, payload] of nestedCases) {
  const v = db.validateAndSanitizeImportPayload(clone(payload));
  eq(v.ok, false, `١٣ Electron متداخل ${label} مرفوض`);
  ok(/أقواس\/إشارة|سالبة/.test(JSON.stringify(v.error || '')), `١٣ Electron متداخل ${label} الرفض مسمّى`);
}

// ── متدفق: رفض بلا كتابة + جزئي يدخل بأرقامه ──
{
  const seedRes = db.saveAllData(clone(basePayload()), { internal: true, replaceAll: true, fullRestore: true });
  ok(seedRes.success, 'زرع قاعدة قبل المتدفق');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-verifier2-stream-'));
  const opts = { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true };
  for (const [label, payload] of [
    ['عملة/إشارة', custPayload('ج.م -1000')],
    ['متداخل', nestedCases[0][1]]
  ]) {
    const badPath = path.join(dir, `bad-${label.replace('/', '-')}.json`);
    fs.writeFileSync(badPath, JSON.stringify(payload));
    const badRes = db.importJsonFromFile(badPath, opts);
    eq(badRes.success, false, `١٣ متدفق ${label} مرفوض`);
    eq(Number(db.loadAllData().customers[0].openingBalance), 0, `١٣ متدفق ${label}: لا كتابة بعد الرفض`);
  }
  const partialPath = path.join(dir, 'partial.json');
  fs.writeFileSync(partialPath, JSON.stringify(basePayload({
    invoices: [invoice([clone(partialLine)], 200)], collections: []
  })));
  const partialRes = db.importJsonFromFile(partialPath, opts);
  eq(partialRes.success, true, 'متدفق جزئي بلا شرائح يدخل: ' + JSON.stringify(partialRes).slice(0, 200));
  const loaded = db.loadAllData();
  const p = profitOf(loaded);
  eq(p.netProfit, 40, 'متدفق جزئي بعد الحفظ والتحميل: مؤكد ٤٠');
  eq(p.unknownCostSales, 100, 'متدفق جزئي بعد الحفظ والتحميل: مجهول ١٠٠');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── متصفح بلا Electron ──
{
  const storageMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k)
  };
  globalThis.window = {};
  for (const form of FORMS) {
    const res = await lib.importFromJSONAsync(JSON.stringify({
      customers: [{ id: 'c1', name: 'أحمد', openingBalance: form }],
      products: [{ id: 'p1', name: 'مبيد', currentStock: 0 }],
      invoices: []
    }));
    eq(res.success, false, `١٣ متصفح رصيد «${form}» مرفوض`);
    ok(/أقواس\/إشارة/.test(res.message || ''), `١٣ متصفح رفض «${form}» يسمّي الأقواس/الإشارة`);
  }
  const nestedWeb = await lib.importFromJSONAsync(JSON.stringify({
    customers: [{ id: 'c1', name: 'أحمد', openingBalance: 0 }],
    products: [{ id: 'p1', name: 'مبيد', currentStock: 0 }],
    invoices: [invoice([{ ...lineBase, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 2, unitCost: '(60)', costUnknown: false, date: DAY }] }], 200)],
    representatives: [{ id: 'r1', name: 'مندوب', balance: '1000 -' }],
    stockMovements: [{ id: 'sm1', productId: 'p1', quantity: 2, unitCost: '(60)', date: DAY }]
  }));
  eq(nestedWeb.success, false, '١٣ متصفح متداخل مرفوض');
  ok(/consumedLayers/.test(nestedWeb.message || ''), '١٣ متصفح المتداخل يسمّي الشريحة: ' + (nestedWeb.message || ''));
}

// ── تحكم سلبي: إعادة كل عيب في نسخ مؤقتة ──
{
  // (أ) Electron: تعطيل بوابة الإشارة يعيد مرور العملة والمتداخل
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-verifier2-db-'));
  fs.cpSync('electron', path.join(tmp, 'electron'), { recursive: true });
  const dbPath = path.join(tmp, 'electron', 'db.cjs');
  let mutated = fs.readFileSync(dbPath, 'utf8');
  assert.ok(mutated.includes('function importNumericSignProblem(raw) {'), 'مرساة تحكم سلبي Electron');
  mutated = mutated.replace('function importNumericSignProblem(raw) {',
    'function importNumericSignProblem(raw) { return false; // NEG-CONTROL');
  fs.writeFileSync(dbPath, mutated);
  const userData = path.join(tmp, 'userData');
  fs.mkdirSync(userData, { recursive: true });
  const electronStub = {
    app: { getPath: () => userData, getName: () => 'agri-plus', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => process.cwd() },
    ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
  };
  const originalLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return electronStub;
    if (request === 'better-sqlite3') return SqliteCompat;
    return originalLoad.apply(this, arguments);
  };
  let negDb;
  try {
    delete require.cache[require.resolve(dbPath)];
    negDb = require(dbPath);
    try { negDb.resignDbSeal(negDb.initDatabase()); } catch { /* ignore */ }
  } finally { Module._load = originalLoad; }
  eq(negDb.validateAndSanitizeImportPayload(clone(custPayload('-1000 ج.م'))).ok, true,
    'تحكم سلبي Electron: بلا البوابة «-1000 ج.م» تمرّ (العيب يظهر)');
  eq(negDb.validateAndSanitizeImportPayload(clone(nestedCases[0][1])).ok, true,
    'تحكم سلبي Electron: بلا البوابة شريحة «(60)» تمرّ (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}
{
  // (ب) قارئ/متصفح/جزئي: تعطيل كل إصلاح في نسخة مصدر مؤقتة
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-verifier2-src-'));
  fs.cpSync('src', path.join(tmp, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'electron'), { recursive: true });
  fs.copyFileSync('electron/licenseTypes.json', path.join(tmp, 'electron', 'licenseTypes.json'));
  fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
  const amountsPath = path.join(tmp, 'src', 'lib', 'amounts.ts');
  let amounts = fs.readFileSync(amountsPath, 'utf8');
  assert.ok(amounts.includes('(/[+-]/.test(trimmed) && !plainSigned)'), 'مرساة تحكم سلبي قارئ');
  amounts = amounts.replace('(/[+-]/.test(trimmed) && !plainSigned)', '(false)');
  fs.writeFileSync(amountsPath, amounts);
  const storagePath = path.join(tmp, 'src', 'db', 'storage.ts');
  let storage = fs.readFileSync(storagePath, 'utf8');
  assert.ok(storage.includes('(/[+-]/.test(text) && !plainSigned)'), 'مرساة تحكم سلبي متصفح');
  storage = storage.replace('(/[+-]/.test(text) && !plainSigned)', '(false)');
  fs.writeFileSync(storagePath, storage);
  const accPath = path.join(tmp, 'src', 'lib', 'accounting.ts');
  let acc = fs.readFileSync(accPath, 'utf8');
  assert.ok(acc.includes('const rawScalar = line?.costAtSale;'), 'مرساة تحكم سلبي جزئي');
  acc = acc.replace('const rawScalar = line?.costAtSale;', 'const rawScalar = null; // NEG-CONTROL');
  fs.writeFileSync(accPath, acc);
  const negBundle = path.join(tmp, 'lib.cjs');
  await esbuild.build({
    stdin: {
      contents: `export { getProfitSummary } from './src/lib/accounting.ts';
export { importFromJSONAsync } from './src/db/storage.ts';
export { parseAmount } from './src/lib/amounts.ts';`,
      resolveDir: tmp, loader: 'ts'
    },
    bundle: true, format: 'cjs', platform: 'node', outfile: negBundle, logLevel: 'silent'
  });
  const negLib = require(negBundle);
  eq(negLib.parseAmount('-1000 ج.م').value, 1000,
    'تحكم سلبي قارئ: بلا قاعدة الإشارة «-1000 ج.م» تخرج +١٠٠٠ (العيب يظهر)');
  globalThis.window = {};
  const negWeb = await negLib.importFromJSONAsync(JSON.stringify({
    customers: [{ id: 'c1', name: 'أحمد', openingBalance: '-1000 ج.م' }],
    products: [{ id: 'p1', name: 'مبيد', currentStock: 0 }],
    invoices: []
  }));
  ok(negWeb.success === true || !/أقواس\/إشارة/.test(negWeb.message || ''),
    'تحكم سلبي متصفح: بلا قاعدة الإشارة «-1000 ج.م» تمرّ (العيب يظهر)');
  const negProfit = negLib.getProfitSummary([invoice([clone(partialLine)], 200)], [], [{ id: 'p1' }], 0);
  eq(negProfit.netProfit, 0, 'تحكم سلبي جزئي: بلا إصلاح المعروف المؤكد صفر (العيب يظهر)');
  eq(negProfit.unknownCostSales, 200, 'تحكم سلبي جزئي: بلا إصلاح المجهول ٢٠٠ (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`guard-1767-verifier2-high13-currency-nested-partial: ${checks} فحص ناجح`);
process.exit(0);
