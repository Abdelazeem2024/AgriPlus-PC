/**
 * تحقق 1.7.67 — عالي ٤ و١٣ + متوسط ١٤ و٣٠.
 * قاعدة اليقين: ربح مقاس بـgetProfitSummary نفسه لا برقم السطر وحده،
 * ومسار Electron فعلي، وتحكم سلبي يعيد كل عيب.
 * ٤: شرائح ١×٦٠+١×٧٠ ربحها ٧٠ تبقى ٧٠ بعد تعديل استلام ٦٠←١١٠؛
 *    سطر برقم وحده ٦٠ ربحه ٤٠ يبقى ٤٠؛ تعديل كمية ١←٢: القديمة ٦٠
 *    والجديدة ٧٠ فالربح ٧٠، والنقص يرجع آخر الشرائح.
 * ١٤: هدية صفر معروف ربحها ٦٠٠ يبقى ٦٠٠ بعد تعديل استلامها ٠←٥٠.
 * ٤/استيراد: مجهول صريح لا يُملأ FIFO، والغياب وحده يُملأ.
 * ١٣: عائلة الأقواس/إشارة RTL كلها مرفوضة بالاسم في الاستيراد
 *    (Electron نصي ومتدفق ومتصفح)، والنص المخزَّن لا يخرج +١٠٠٠.
 * ٣٠: تحذيرات إعادة التخصيص تصل نتيجة Electron لا تسقط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadArchiveModule, basePayload, SqliteCompat } from './helpers/db-harness.mjs';

let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, `${m} — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const clone = (v) => JSON.parse(JSON.stringify(v));
const DAY = '2026-12-01';

const tmpBundle = path.join(os.tmpdir(), `agri-verifier-lib-${process.pid}.cjs`);
await esbuild.build({
  stdin: {
    contents: `export { getProfitSummary, getCustomerBalance } from './src/lib/accounting.ts';
export { reallocateImportCosts, importFromJSONAsync } from './src/db/storage.ts';
export { parseAmount } from './src/lib/amounts.ts';`,
    resolveDir: process.cwd(), loader: 'ts'
  },
  bundle: true, format: 'cjs', platform: 'node', outfile: tmpBundle, logLevel: 'silent'
});
const lib = require(tmpBundle);
const profitOf = (data) => lib.getProfitSummary(data.invoices, data.returns || [], data.products, 0);

const seedStore = (over = {}) => ({
  customers: [{ id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  representatives: [{ id: 'r1', name: 'مندوب أول', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
  products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 9, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
  invoices: [], collections: [], customerSettlements: [], returns: [], stockReceipts: [],
  representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [],
  trialStart: DAY, inventoryLayers: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  ...over
});
const receipt = (id, qty, cost, date = DAY) => ({
  id, representativeId: 'r1', representativeName: 'مندوب أول',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: qty, unitCost: cost }],
  totalValue: qty * cost, paidAmount: 0, date, notes: '', createdAt: date
});
const invoice = (items, total, date = '2026-12-03') => ({
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', items,
  subtotal: total, discount: 0, total, notes: '', date, createdAt: date, updatedAt: date
});

// ── عالي ٤: شرائح مختومة + تعديل كمية ──
{
  const h = await mountAppProvider({
    initialData: seedStore({
      products: [{ ...seedStore().products[0], currentStock: 8 }],
      stockReceipts: [receipt('rec1', 5, 60), receipt('rec2', 5, 70, '2026-12-02')],
      invoices: [invoice([{
        productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200, costAtSale: 65,
        consumedLayers: [
          { layerId: 'l1', productId: 'p1', quantity: 1, unitCost: 60, costUnknown: false, date: DAY, receiptId: 'rec1' },
          { layerId: 'l2', productId: 'p1', quantity: 1, unitCost: 70, costUnknown: false, date: '2026-12-02', receiptId: 'rec2' }
        ]
      }], 200)],
      inventoryLayers: [
        { id: 'l1', productId: 'p1', quantity: 4, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1, createdAt: DAY },
        { id: 'l2', productId: 'p1', quantity: 4, unitCost: 70, receiptId: 'rec2', date: '2026-12-02', seq: 2, createdAt: '2026-12-02' }
      ]
    })
  }); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 70, '٤ ربح الشرائح قبل التعديل ٢٠٠−٦٠−٧٠=٧٠');
  eq(await h.ctx().updateStockReceipt('rec1', {
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 110 }],
    paidAmount: 0, date: DAY, notes: ''
  }), true, '٤ تعديل تكلفة الاستلام ينجح'); await h.settle(80);
  const line = h.ctx().data.invoices[0].items[0];
  eq(profitOf(h.ctx().data).netProfit, 70, '٤ الربح يبقى ٧٠ لا ٢٠ بعد ٦٠←١١٠');
  eq(JSON.stringify(line.consumedLayers.map((p) => [p.quantity, p.unitCost])), '[[1,60],[1,70]]',
    '٤ الشرائح بحرفها لا تُعاد كتابتها');
  eq(line.costAtSale, 65, '٤ الرقم المختوم ٦٥ ثابت');
  // زيادة كمية ٢←٣: القديمتان بشرائحهما، والجديدة من الرف @١١٠
  eq(await h.ctx().updateInvoice('i1', {
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 100, total: 300 }],
    subtotal: 300, discount: 0, total: 300
  }), true, '٤ تعديل كمية ٢←٣ ينجح'); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 60, '٤ بعد الزيادة الربح ٣٠٠−٦٠−٧٠−١١٠=٦٠');
  eq(JSON.stringify(h.ctx().data.invoices[0].items[0].consumedLayers.map((p) => p.unitCost)), '[60,70,110]',
    '٤ شرائح الزيادة: قديم مختوم ثم جديد FIFO');
  eq(h.ctx().data.products[0].currentStock, 7, '٤ المخزون ٧ بعد الزيادة');
  // نقص ٣←٢: آخر شريحة (١١٠) ترجع للرف، والربح يعود ٧٠
  eq(await h.ctx().updateInvoice('i1', {
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200 }],
    subtotal: 200, discount: 0, total: 200
  }), true, '٤ تعديل كمية ٣←٢ ينجح'); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 70, '٤ بعد النقص الربح ٧٠ من جديد');
  eq(h.ctx().data.products[0].currentStock, 8, '٤ المخزون ٨ بعد النقص');
  eq(h.ctx().data.inventoryLayers.reduce((s, l) => s + l.quantity, 0), 8, '٤ كمية الطبقات ٨ تطابق المخزون');
}

// ── عالي ٤: رقم مختوم بلا شرائح + تعديل كمية ──
{
  const h = await mountAppProvider({
    initialData: seedStore({
      stockReceipts: [receipt('rec1', 10, 60)],
      invoices: [invoice([{
        productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60
      }], 100, '2026-12-02')],
      inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1, createdAt: DAY }]
    })
  }); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 40, '٤ ربح الرقم وحده قبل التعديل ٤٠');
  eq(await h.ctx().updateStockReceipt('rec1', {
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 70 }],
    paidAmount: 0, date: DAY, notes: ''
  }), true, '٤ تعديل الاستلام ٦٠←٧٠ ينجح'); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 40, '٤ الربح يبقى ٤٠ لا ٣٠ (لا شرائح ملصقة بالتكلفة الجديدة)');
  ok(!(h.ctx().data.invoices[0].items[0].consumedLayers || []).some((p) => p.unitCost === 70),
    '٤ لا شريحة @٧٠ على سطر مختوم @٦٠');
  eq(await h.ctx().updateInvoice('i1', {
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200 }],
    subtotal: 200, discount: 0, total: 200
  }), true, '٤ تعديل كمية ١←٢ ينجح'); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 70, '٤ القديمة ٦٠ والجديدة ٧٠ فالربح ٢٠٠−١٣٠=٧٠');
  eq(h.ctx().data.products[0].currentStock, 8, '٤ المخزون ٨');
  eq(h.ctx().data.inventoryLayers.reduce((s, l) => s + l.quantity * l.unitCost, 0), 560,
    '٤ تقييم الرف ٨×٧٠=٥٦٠ بلا قيمة مخترعة');
}

// ── متوسط ١٤: هدية ──
{
  const h = await mountAppProvider({
    initialData: seedStore({ products: [{ ...seedStore().products[0], currentStock: 0 }] })
  }); await h.settle(80);
  eq(await h.ctx().addStockReceipt({
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitCost: 0 }],
    paidAmount: 0, date: DAY, notes: ''
  }), true, '١٤ استلام هدية ينجح'); await h.settle(80);
  eq(await h.ctx().addInvoice({
    customerId: 'c1', customerName: 'أحمد',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 600, total: 600 }],
    subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-02'
  }, 600), true, '١٤ بيع الهدية ينجح'); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 600, '١٤ ربح الهدية ٦٠٠ كاملاً');
  const recId = h.ctx().data.stockReceipts[0].id;
  eq(await h.ctx().updateStockReceipt(recId, {
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitCost: 50 }],
    paidAmount: 0, date: DAY, notes: ''
  }), true, '١٤ تعديل استلام الهدية ٠←٥٠ ينجح'); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 600, '١٤ الربح يبقى ٦٠٠ لا ٥٥٠');
  const line = h.ctx().data.invoices[0].items[0];
  eq(line.costAtSale, 0, '١٤ تكلفة الهدية المختومة صفر ثابتة');
  eq(line.costKnownZero, true, '١٤ الصفر المعروف بدليله باقٍ');
  ok(!(line.consumedLayers || []).some((p) => p.unitCost === 50), '١٤ لا شريحة @٥٠ على بيع الهدية');
}

// ── عالي ٤ جزئي داخل التطبيق: معروف ثابت والمجهول وحده يُملأ ──
{
  const h = await mountAppProvider({
    initialData: seedStore({
      products: [{ ...seedStore().products[0], currentStock: -2 }],
      stockReceipts: [receipt('rec1', 3, 60)],
      invoices: [invoice([{
        productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 100, total: 500,
        costAtSale: 60, costUnknown: true, unknownQty: 2, stockShortfall: 2,
        consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 3, unitCost: 60, costUnknown: false, date: DAY, receiptId: 'rec1' }]
      }], 500)],
      inventoryLayers: []
    })
  }); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 120, '٤ جزئي قبل: مؤكد ٣×(١٠٠−٦٠)=١٢٠ والمجهول خارج');
  eq(await h.ctx().updateStockReceipt('rec1', {
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 70 }],
    paidAmount: 0, date: DAY, notes: ''
  }), true, '٤ تعديل الاستلام كمية وتكلفة ينجح'); await h.settle(80);
  const line = h.ctx().data.invoices[0].items[0];
  eq(JSON.stringify(line.consumedLayers.map((p) => [p.quantity, p.unitCost])), '[[3,60],[2,70]]',
    '٤ المعروف ٣×٦٠ بحرفه والمجهول اتملى ٢×٧٠ وحده');
  eq(profitOf(h.ctx().data).netProfit, 180, '٤ جزئي بعد: ٥٠٠−١٨٠−١٤٠=١٨٠');
}

// ── استيراد: مجهول لا يُملأ، غياب يُملأ، مختوم وهدية ثابتان ──
const importFile = (line, receipts, layers, stock) => ({
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 60, salePrice: 100, currentStock: stock, createdAt: DAY }],
  customers: [{ id: 'c1', name: 'أحمد' }],
  invoices: [invoice([line], line.total, '2026-12-02')],
  stockReceipts: receipts, returns: [], representativeReturns: [],
  inventoryLayers: layers, openingInventoryDocs: [], openingInventoryAdjustments: []
});
{
  const unknown = importFile(
    { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costUnknown: true },
    [receipt('rec1', 10, 60)],
    [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1 }], 9);
  const re = lib.reallocateImportCosts(clone(unknown), { rawProducts: unknown.products });
  const line = re.data.invoices[0].items[0];
  eq(line.costUnknown, true, 'استيراد: المجهول الصريح يبقى مجهولاً');
  ok(line.costAtSale === undefined || line.costAtSale === 0, 'استيراد: لا تكلفة FIFO ملصقة بالمجهول');
  ok(!(line.consumedLayers || []).length, 'استيراد: لا شرائح FIFO على المجهول');
  const p = profitOf(re.data);
  eq(p.netProfit, 0, 'استيراد: ربح المجهول المؤكد صفر لا ٤٠');
  eq(p.unknownCostSales, 100, 'استيراد: مبيعات المجهول ١٠٠ مسمّاة');
  eq(re.unknownLines, 1, 'استيراد: المجهول معدود سطراً واحداً');

  const absent = importFile(
    { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 },
    [receipt('rec1', 10, 60)],
    [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1 }], 9);
  const reAbsent = lib.reallocateImportCosts(clone(absent), { rawProducts: absent.products });
  eq(profitOf(reAbsent.data).netProfit, 40, 'استيراد: غياب التكلفة (منقّح) يُملأ ٦٠ فالربح ٤٠ كما كان');

  const stamped = importFile(
    { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 },
    [receipt('rec1', 10, 70)],
    [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 70, receiptId: 'rec1', date: DAY, seq: 1 }], 9);
  const reStamped = lib.reallocateImportCosts(clone(stamped), { rawProducts: stamped.products });
  eq(profitOf(reStamped.data).netProfit, 40, 'استيراد: مختوم ٦٠ مع استلام ٧٠ ربحه ٤٠ لا ٣٠');

  const gift = importFile(
    { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 600, total: 600, costAtSale: 0, costKnownZero: true, costUnknown: false },
    [receipt('rec1', 1, 50)], [], 0);
  const reGift = lib.reallocateImportCosts(clone(gift), { rawProducts: gift.products });
  eq(profitOf(reGift.data).netProfit, 600, 'استيراد: هدية صفر معروف ربحها ٦٠٠ لا ٥٥٠');

  const partial = importFile(
    {
      productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 100, total: 500,
      costAtSale: 60, costUnknown: true, unknownQty: 2, stockShortfall: 2,
      consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 3, unitCost: 60, costUnknown: false, date: DAY, receiptId: 'rec1' }]
    },
    [receipt('rec1', 5, 70)], [], 0);
  const rePartial = lib.reallocateImportCosts(clone(partial), { rawProducts: partial.products });
  eq(profitOf(rePartial.data).netProfit, 120, 'استيراد جزئي: المؤكد ١٢٠ والمجهول لا يُملأ');
  eq(JSON.stringify(rePartial.data.invoices[0].items[0].consumedLayers.map((x) => [x.quantity, x.unitCost])),
    '[[3,60]]', 'استيراد جزئي: الشرائح بحرفها');
}

// ── عالي ١٣ + استيراد Electron المتدفق ──
const { db } = loadArchiveModule({ tag: 'guard-verifier-1767' });
const SIGN_FORMS = ['(1000)', '-(1000)', '+(1000)', '(1000 1000)', '(-1000)', '1000-', '1000+',
  '\u22121000', '\u200F-1000', '-1000\u200F', '1000\u200F-', '- 1000', '1000 1000'];
for (const form of SIGN_FORMS) {
  const payload = basePayload({
    customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: form, createdAt: DAY, updatedAt: DAY }]
  });
  const v = db.validateAndSanitizeImportPayload(clone(payload));
  eq(v.ok, false, `١٣ رصيد افتتاحي «${form}» مرفوض في الاستيراد`);
  ok(/أقواس\/إشارة/.test(JSON.stringify(v.error || '')), `١٣ رفض «${form}» يسمّي الأقواس/الإشارة`);
}
{
  const good = basePayload({
    customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '-1000', createdAt: DAY, updatedAt: DAY }]
  });
  eq(db.validateAndSanitizeImportPayload(clone(good)).ok, true, '١٣ سالب صريح «-1000» يمر كما كان');
  const badTotal = basePayload({
    invoices: [invoice([{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 1000, total: 1000, costAtSale: 100 }], '-(1000)', '2026-11-02')]
  });
  eq(db.validateAndSanitizeImportPayload(clone(badTotal)).ok, false, '١٣ إجمالي «-(1000)» مرفوض');
  const badQty = basePayload({
    invoices: [invoice([{ productId: 'p1', productName: 'مبيد تجريبي', quantity: '1000-', unitPrice: 1, total: 1000, costAtSale: 100 }], 1000, '2026-11-02')]
  });
  eq(db.validateAndSanitizeImportPayload(clone(badQty)).ok, false, '١٣ كمية «1000-» مرفوضة');
}
for (const form of SIGN_FORMS) {
  if (form === '(1000)') {
    eq(lib.parseAmount(form).value, -1000, '١٣ مخزَّن قديم «(1000)» سالب كما كان');
  } else {
    eq(lib.parseAmount(form).value, null, `١٣ نص مخزَّن «${form}» غير مقروء لا +١٠٠٠`);
  }
}
eq(lib.parseAmount('-1000').value, -1000, '١٣ «-1000» سالب صريح');
{
  // رصيد نص مخزَّن: لا +١٠٠٠، ويُسمّى غير مقروء
  const bal = lib.getCustomerBalance(
    { id: 'c1', name: 'أحمد', openingBalance: '1000-' },
    { invoices: [], collections: [], returns: [], customerSettlements: [] });
  ok(bal !== 1000, `١٣ رصيد «1000-» ليس +١٠٠٠ (مقاس ${bal})`);
}
{
  // متدفق: ملف برصيد «1000-» مرفوض ولا كتابة؛ وملف مجهول التكلفة
  // يدخل مجهولاً كما هو بلا ملء FIFO.
  const seedRes = db.saveAllData(clone(basePayload()), { internal: true, replaceAll: true, fullRestore: true });
  ok(seedRes.success, 'زرع قاعدة قبل المتدفق');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-verifier-stream-'));
  const badPath = path.join(dir, 'bad.json');
  fs.writeFileSync(badPath, JSON.stringify(basePayload({
    customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '1000-', createdAt: DAY, updatedAt: DAY }]
  })));
  const badRes = db.importJsonFromFile(badPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true });
  eq(badRes.success, false, '١٣ متدفق: «1000-» مرفوض');
  eq(Number(db.loadAllData().customers[0].openingBalance), 0, '١٣ متدفق: لا كتابة بعد الرفض');

  const unknownPath = path.join(dir, 'unknown.json');
  fs.writeFileSync(unknownPath, JSON.stringify(basePayload({
    products: [{ id: 'p1', name: 'مبيد تجريبي', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 9, category: 'x', notes: '', createdAt: DAY, updatedAt: DAY }],
    invoices: [invoice([{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 100, total: 100, costUnknown: true }], 100, '2026-11-02')],
    collections: [],
    representatives: [{ id: 'r1', name: 'مندوب أول', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
    stockReceipts: [receipt('rec1', 10, 60, '2026-11-01')],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: '2026-11-01', seq: 1, createdAt: DAY }]
  })));
  const unkRes = db.importJsonFromFile(unknownPath, { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, destructiveConfirmed: true });
  eq(unkRes.success, true, 'متدفق: ملف المجهول يدخل: ' + JSON.stringify(unkRes).slice(0, 200));
  const loaded = db.loadAllData();
  const line = loaded.invoices[0].items[0];
  eq(line.costUnknown, true, 'متدفق: المجهول يبقى مجهولاً بعد الحفظ والتحميل');
  eq(profitOf(loaded).netProfit, 0, 'متدفق: ربح المجهول المؤكد صفر لا ٤٠');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── متوسط ٣٠ + عالي ١٣ متصفح: importFromJSONAsync ──
{
  const storageMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k)
  };
  // متصفح بلا Electron: أقواس مرفوضة قبل أي كتابة
  globalThis.window = {};
  const webBad = await lib.importFromJSONAsync(JSON.stringify({
    customers: [{ id: 'c1', name: 'أحمد', openingBalance: '-(1000)' }],
    products: [{ id: 'p1', name: 'مبيد', currentStock: 0 }],
    invoices: []
  }));
  eq(webBad.success, false, '١٣ متصفح: «-(1000)» مرفوض');
  ok(/أقواس\/إشارة/.test(webBad.message || ''), '١٣ متصفح: الرفض يسمّي الأقواس/الإشارة');

  // Electron: تحذير ملء رصيد سالب من إعادة التخصيص يصل النتيجة
  const fileData = {
    customers: [{ id: 'c1', name: 'أحمد', openingBalance: 0 }],
    representatives: [], collections: [], returns: [], stockReceipts: [],
    representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [],
    customerSettlements: [], auditLogs: [],
    products: [{ id: 'ec-p03', name: 'صنف ناقص', unit: 'عبوة', purchasePrice: 100, salePrice: 150, createdAt: DAY }],
    invoices: [{
      id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد',
      items: [{ productId: 'ec-p03', productName: 'صنف ناقص', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
      subtotal: 300, discount: 0, total: 300, date: '2026-11-02', createdAt: DAY, updatedAt: DAY
    }],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', hasProfitPassword: true }
  };
  let sentPayload = null;
  globalThis.window = {
    electronAPI: {
      dbLoad: async () => ({ success: true, data: clone(fileData) }),
      dbPrepareImportJson: async () => ({ success: true, data: clone(fileData), warnings: ['تحذير تحضير'] }),
      dbImportJson: async (payloadJson) => {
        sentPayload = JSON.parse(payloadJson);
        return { success: true, warnings: ['تحذير قاعدة'], summary: { invoices: 1 } };
      }
    }
  };
  const res = await lib.importFromJSONAsync(JSON.stringify(fileData));
  eq(res.success, true, '٣٠ استيراد Electron ينجح: ' + JSON.stringify(res).slice(0, 200));
  ok((res.warnings || []).some((w) => /أرصدة سالبة عند ملء الناقص/.test(w) && /صنف ناقص/.test(w) && /-2/.test(w)),
    '٣٠ تحذير الملء السالب يصل النتيجة بالصنف والقيمة: ' + JSON.stringify(res.warnings));
  ok((res.warnings || []).includes('تحذير تحضير'), '٣٠ تحذير التحضير باقٍ');
  ok((res.warnings || []).includes('تحذير قاعدة'), '٣٠ تحذير القاعدة باقٍ');
  eq(sentPayload.products.find((p) => p.id === 'ec-p03')?.currentStock, -2,
    '٣٠ الحمولة المرسلة تحمل الرصيد المملوء −٢ نفسه');
}

// ── تحكم سلبي: إعادة كل عيب في نسخ مؤقتة ──
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-verifier-src-'));
  fs.cpSync('src', path.join(tmp, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'electron'), { recursive: true });
  fs.copyFileSync('electron/licenseTypes.json', path.join(tmp, 'electron', 'licenseTypes.json'));
  fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
  const accPath = path.join(tmp, 'src', 'lib', 'accounting.ts');
  let acc = fs.readFileSync(accPath, 'utf8');
  assert.ok(acc.includes('if (!opts.forceChronology && qty > SEG_EPS && knownQty >= qty - SEG_EPS'), 'مرساة تحكم سلبي ٤');
  acc = acc.replace('if (!opts.forceChronology && qty > SEG_EPS && knownQty >= qty - SEG_EPS',
    'if (false && qty > SEG_EPS && knownQty >= qty - SEG_EPS');
  fs.writeFileSync(accPath, acc);
  const ctxPath = path.join(tmp, 'src', 'store', 'AppContext.tsx');
  let ctx = fs.readFileSync(ctxPath, 'utf8');
  assert.ok(ctx.includes('const keepQty = matchedOld ? Math.min(oldQty, newQty) : 0;'), 'مرساة تحكم سلبي تعديل كمية');
  ctx = ctx.replace('const keepQty = matchedOld ? Math.min(oldQty, newQty) : 0;',
    'const keepQty = 0;');
  fs.writeFileSync(ctxPath, ctx);
  const storagePath = path.join(tmp, 'src', 'db', 'storage.ts');
  let storage = fs.readFileSync(storagePath, 'utf8');
  assert.ok(storage.includes('mergeReallocatedLineCost(it, lc, { fillUnknown: false })'), 'مرساة تحكم سلبي استيراد مجهول');
  storage = storage.replace('mergeReallocatedLineCost(it, lc, { fillUnknown: false })',
    'mergeReallocatedLineCost(it, lc, { fillUnknown: true })');
  assert.ok(storage.includes('...reallocWarnings,'), 'مرساة تحكم سلبي ٣٠');
  storage = storage.replace('...reallocWarnings,', '...[],');
  fs.writeFileSync(storagePath, storage);

  const ctxBundle = path.join(tmp, 'appcontext.cjs');
  await esbuild.build({
    entryPoints: [ctxPath], bundle: true, format: 'cjs', platform: 'node', outfile: ctxBundle,
    jsx: 'transform', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'react-stub',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: path.join(process.cwd(), 'tests/helpers/react-stub.cjs'), external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: path.join(process.cwd(), 'tests/helpers/react-stub.cjs'), external: true }));
      }
    }]
  });
  const h = await mountAppProvider({
    bundlePath: ctxBundle,
    initialData: seedStore({
      stockReceipts: [receipt('rec1', 10, 60)],
      invoices: [invoice([{
        productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60
      }], 100, '2026-12-02')],
      inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1, createdAt: DAY }]
    })
  }); await h.settle(80);
  await h.ctx().updateStockReceipt('rec1', {
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 70 }],
    paidAmount: 0, date: DAY, notes: ''
  }); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 30, 'تحكم سلبي ٤: بلا حفظ الختم الربح ٣٠ (العيب يظهر)');
  await h.ctx().updateInvoice('i1', {
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200 }],
    subtotal: 200, discount: 0, total: 200
  }); await h.settle(80);
  eq(profitOf(h.ctx().data).netProfit, 60, 'تحكم سلبي تعديل كمية: بلا إبقاء القديمة الربح ٦٠ لا ٧٠ (العيب يظهر)');

  const libBundle = path.join(tmp, 'lib.cjs');
  await esbuild.build({
    stdin: {
      contents: `export { getProfitSummary } from './src/lib/accounting.ts';
export { reallocateImportCosts, importFromJSONAsync } from './src/db/storage.ts';`,
      resolveDir: tmp, loader: 'ts'
    },
    bundle: true, format: 'cjs', platform: 'node', outfile: libBundle, logLevel: 'silent'
  });
  const negLib = require(libBundle);
  const unknown = importFile(
    { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costUnknown: true },
    [receipt('rec1', 10, 60)],
    [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1 }], 9);
  const negRe = negLib.reallocateImportCosts(clone(unknown), { rawProducts: unknown.products });
  eq(negLib.getProfitSummary(negRe.data.invoices, [], negRe.data.products, 0).netProfit, 40,
    'تحكم سلبي استيراد: بملء المجهول الربح ٤٠ مخترع (العيب يظهر)');

  const fileData = {
    customers: [{ id: 'c1', name: 'أحمد', openingBalance: 0 }],
    representatives: [], collections: [], returns: [], stockReceipts: [],
    representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [],
    customerSettlements: [], auditLogs: [],
    products: [{ id: 'ec-p03', name: 'صنف ناقص', unit: 'عبوة', purchasePrice: 100, salePrice: 150, createdAt: DAY }],
    invoices: [{
      id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد',
      items: [{ productId: 'ec-p03', productName: 'صنف ناقص', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
      subtotal: 300, discount: 0, total: 300, date: '2026-11-02', createdAt: DAY, updatedAt: DAY
    }],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', hasProfitPassword: true }
  };
  globalThis.window = {
    electronAPI: {
      dbLoad: async () => ({ success: true, data: clone(fileData) }),
      dbPrepareImportJson: async () => ({ success: true, data: clone(fileData), warnings: [] }),
      dbImportJson: async () => ({ success: true, warnings: [], summary: { invoices: 1 } })
    }
  };
  const negRes = await negLib.importFromJSONAsync(JSON.stringify(fileData));
  ok(!(negRes.warnings || []).some((w) => /أرصدة سالبة/.test(w)),
    'تحكم سلبي ٣٠: بلا تمرير re.warnings التحذير ساقط (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-verifier-db-'));
  fs.cpSync('electron', path.join(tmp, 'electron'), { recursive: true });
  const dbPath = path.join(tmp, 'electron', 'db.cjs');
  let mutated = fs.readFileSync(dbPath, 'utf8');
  assert.ok(mutated.includes('function importNumericSignProblem(raw) {'), 'مرساة تحكم سلبي ١٣');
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
  const payload = basePayload({
    customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: '-(1000)', createdAt: DAY, updatedAt: DAY }]
  });
  const v = negDb.validateAndSanitizeImportPayload(clone(payload));
  ok(v.ok === true || !/أقواس\/إشارة/.test(JSON.stringify(v.error || '')),
    'تحكم سلبي ١٣: بلا بوابة العائلة «-(1000)» يمر (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`guard-1767-verifier-high4-13-medium14-30: ${checks} فحص ناجح`);
process.exit(0);
