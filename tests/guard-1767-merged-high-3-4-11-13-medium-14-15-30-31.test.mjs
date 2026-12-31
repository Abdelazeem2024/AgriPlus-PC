/**
 * دمج 1.7.67 — عالي 3,4,11,13 + متوسط 14,15,30,31 فقط.
 * قاعدة اليقين: تشغيل فعلي بأرقام محسوبة بالإيد + تحكم سلبي يعيد العيب.
 * 3: مستلم 10، مرتجع لاحق 10، مرتجع رجعي 10 مرفوض (كان مجموع 20 ومخزون −10).
 * 4: ربح مختوم 40 يبقى 40 بعد تعديل تكلفة الاستلام (كان 30).
 * 11: قسم دفعات غائب + دفعة حالية 400 على مسدد 400 ⇒ لا صف مكرر.
 * 13: إجمالي "(1000)" مرفوض بالاسم في الاستيراد (كان رصيد −1000).
 * 14: هدية صفر صريح + بيع 600 ⇒ ربح مؤكد 600؛ صفر عارٍ يبقى مجهولاً.
 * 15: معرّف مندوب رقمي 5 مقابل "5" ⇒ رصيد 1500 لا 1000.
 * 30: ملء رصيد غائب −2 بتحذير صريح مسمّى؛ فوق 1e9 لا يُملأ.
 * 31: خصم مزامنة 50 على بنود 10 ⇒ محفوظ 10 وإجمالي 0 وتحذير بالأرقام.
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

const seedStore = (over = {}) => ({
  customers: [{ id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  representatives: [{ id: 'r1', name: 'مندوب أول', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
  products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
  invoices: [], collections: [], customerSettlements: [], returns: [], stockReceipts: [],
  representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [],
  trialStart: DAY, inventoryLayers: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  ...over
});
const receipt = (id, qty, cost, date, rep = 'r1') => ({
  id, representativeId: rep, representativeName: 'مندوب أول',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: qty, unitCost: cost }],
  totalValue: qty * cost, paidAmount: 0, date, notes: '', createdAt: date
});

// ── عالي 3: مرتجع رجعي فوق المجموع الكلي ──
{
  const h = await mountAppProvider({
    initialData: seedStore({
      products: [{ ...seedStore().products[0], currentStock: 0 }],
      stockReceipts: [receipt('rec1', 10, 60, '2026-12-01')],
      representativeReturns: [{
        id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أول',
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 60, total: 600 }],
        totalValue: 600, paidAmount: 0, date: '2026-12-10', notes: '', createdAt: '2026-12-10'
      }],
      inventoryLayers: []
    })
  }); await h.settle(80);
  const back = await h.ctx().addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 60, total: 600 }],
    totalValue: 600, paidAmount: 0, date: '2026-12-05', notes: ''
  }); await h.settle(80);
  eq(back, false, '3 مرتجع رجعي 10 فوق مجموع مرتجع 10 من مستلم 10 مرفوض');
  eq(h.ctx().data.representativeReturns.reduce((s, r) => s + r.items[0].quantity, 0), 10, '3 مجموع المرتجع يبقى 10 لا 20');
  eq(h.ctx().data.products[0].currentStock, 0, '3 المخزون 0 لا −10');
  ok(h.alerts.some(m => /إجمالي مرتجعاته/.test(m)), '3 الرفض يسمّي إجمالي المرتجعات: ' + h.alerts.at(-1));
  // مرتجع قبل وصول الاستلام مرفوض أيضاً
  const early = await h.ctx().addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 60, total: 60 }],
    totalValue: 60, paidAmount: 0, date: '2026-11-01', notes: ''
  }); await h.settle(50);
  eq(early, false, '3 مرتجع قبل الاستلام مرفوض');
}

// ── عالي 4 + متوسط 14: ختم التكلفة والهدية ──
{
  // بيع 1×100 بتكلفة مختومة 60 ⇒ ربح 40؛ تعديل تكلفة الاستلام إلى 70 لا يحرّكه
  const h = await mountAppProvider({
    initialData: seedStore({
      products: [{ ...seedStore().products[0], currentStock: 9 }],
      stockReceipts: [receipt('rec1', 10, 60, DAY)],
      invoices: [{
        id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد',
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 }],
        subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-12-02', createdAt: '2026-12-02', updatedAt: '2026-12-02'
      }],
      inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1, createdAt: DAY }]
    })
  }); await h.settle(80);
  const profit = () => 100 - h.ctx().data.invoices[0].items[0].costAtSale;
  eq(profit(), 40, '4 الربح المختوم قبل التعديل 40');
  const edited = await h.ctx().updateStockReceipt('rec1', {
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 70 }],
    paidAmount: 0, date: DAY, notes: ''
  }); await h.settle(80);
  eq(edited, true, '4 تعديل تكلفة الاستلام نفسه ينجح');
  eq(h.ctx().data.invoices[0].items[0].costAtSale, 60, '4 التكلفة المختومة تبقى 60 لا 70');
  eq(profit(), 40, '4 الربح يبقى 40 لا 30');
}
{
  // هدية: استلام صفر مؤكد ثم بيع 600 ⇒ ربح مؤكد 600
  const h = await mountAppProvider({ initialData: seedStore({ products: [{ ...seedStore().products[0], currentStock: 0 }] }) });
  await h.settle(80);
  eq(await h.ctx().addStockReceipt({
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitCost: 0 }],
    paidAmount: 0, date: DAY, notes: ''
  }), true, '14 استلام هدية صفر مؤكد ينجح'); await h.settle(80);
  eq(h.ctx().data.stockReceipts[0].items[0].costKnownZero, true, '14 سطر الهدية موسوم صفراً معروفاً');
  eq(h.ctx().data.inventoryLayers[0].costKnownZero, true, '14 طبقة الهدية موسومة صفراً معروفاً');
  eq(await h.ctx().addInvoice({
    customerId: 'c1', customerName: 'أحمد',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 600, total: 600 }],
    subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-02'
  }, 600), true, '14 بيع الهدية 600 ينجح'); await h.settle(80);
  const line = h.ctx().data.invoices[0].items[0];
  eq(line.costAtSale, 0, '14 تكلفة البيع المختومة صفر');
  eq(line.costKnownZero, true, '14 سطر البيع موسوم صفراً معروفاً');
  ok(line.costUnknown !== true, '14 سطر البيع ليس مجهولاً');
  eq(600 - line.costAtSale, 600, '14 الربح 600 كاملاً');
}

// ── محاسبة مباشرة: 14 صفر عارٍ مجهول + 15 معرّف رقمي + 31 مزامنة ──
const tmpBundle = path.join(os.tmpdir(), `agri-band2-lib-${process.pid}.cjs`);
await esbuild.build({
  stdin: {
    contents: `export { getProfitSummary, getRepresentativeBalance, isLineCostUnknown } from './src/lib/accounting.ts';
export { syncInvoiceInput } from './src/lib/syncApply.ts';
export { reallocateImportCosts } from './src/db/storage.ts';`,
    resolveDir: process.cwd(), loader: 'ts'
  },
  bundle: true, format: 'cjs', platform: 'node', outfile: tmpBundle, logLevel: 'silent'
});
const lib = require(tmpBundle);
{
  const gift = lib.getProfitSummary([{
    id: 'i1', customerId: 'c1', total: 600, discount: 0, date: DAY,
    items: [{ productId: 'p1', quantity: 1, unitPrice: 600, total: 600, costAtSale: 0, costKnownZero: true, costUnknown: false }]
  }], [], [], 0);
  eq(gift.netProfit, 600, '14 ربح مؤكد للهدية 600');
  const bare = lib.getProfitSummary([{
    id: 'i1', customerId: 'c1', total: 600, discount: 0, date: DAY,
    items: [{ productId: 'p1', quantity: 1, unitPrice: 600, total: 600, costAtSale: 0 }]
  }], [], [], 0);
  ok(bare.netProfit !== 600, '14 صفر عارٍ بلا دليل لا يدخل الربح المؤكد (مقاس ' + bare.netProfit + ')');
  eq(lib.isLineCostUnknown({ productId: 'p1', quantity: 1, costAtSale: 0 }), true, '14 صفر عارٍ مجهول');
  eq(lib.isLineCostUnknown({ productId: 'p1', quantity: 1, costAtSale: 0, costUnknown: false }), false, '14 صفر صريح معروف');
}
{
  // 15: مندوب "5"، استلام 2000 بمعرّف رقمي 5، دفعة 300 رقمية، مرتجع 200 رقمي ⇒ 1500
  const bal = lib.getRepresentativeBalance('5', {
    stockReceipts: [{ id: 'rec1', representativeId: 5, totalValue: 2000, paidAmount: 0, date: DAY, items: [] }],
    representativeReturns: [{ id: 'rr1', representativeId: 5, totalValue: 200, date: DAY, items: [] }],
    payments: [{ id: 'pay1', representativeId: 5, amount: 300, date: DAY }],
    openingInventoryDocs: []
  });
  eq(bal.balance, 1500, '15 رصيد المندوب 2000−200−300=1500 لا 1000');
}
{
  const s = lib.syncInvoiceInput({ opId: 'x', kind: 'invoice.create', at: DAY + 'T10:00:00.000Z',
    payload: { customerId: 'c1', customerName: 'أحمد', date: DAY, discount: 50,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 10, total: 10 }] } });
  eq(s.invoice.discount, 10, '31 خصم المزامنة يُقيَّد إلى بنود 10');
  eq(s.invoice.total, 0, '31 الإجمالي صفر');
  ok(/50/.test(s.discountWarning || '') && /10/.test(s.discountWarning || ''), '31 تحذير مقروء بالأرقام: ' + s.discountWarning);
  const normal = lib.syncInvoiceInput({ opId: 'x', kind: 'invoice.create', at: DAY + 'T10:00:00.000Z',
    payload: { customerId: 'c1', customerName: 'أحمد', date: DAY, discount: 3,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 10, total: 10 }] } });
  eq(normal.invoice.discount, 3, '31 خصم طبيعي كما هو');
  eq(normal.discountWarning, undefined, '31 لا تحذير لخصم طبيعي');
}

// ── قاعدة: 11 + 13 + 30 + 15 استيراد + 14 حفظ/تحميل طبقة ──
const { db } = loadArchiveModule({ tag: 'guard-1767-band2' });
const seedDb = (over) => {
  const p = basePayload(over);
  const res = db.saveAllData(clone(p), { internal: true, replaceAll: true, fullRestore: true });
  ok(res.success, 'زرع قاعدة: ' + JSON.stringify(res).slice(0, 200));
  return p;
};
{
  // 13: أقواس في إجمالي فاتورة وفي كمية — رفض بالاسم قبل الكتابة
  const bad = basePayload({
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 1000, total: 1000, costAtSale: 100 }],
      subtotal: 1000, discount: 0, total: '(1000)', notes: '', date: '2026-11-02', createdAt: DAY, updatedAt: DAY }]
  });
  const v = db.validateAndSanitizeImportPayload(bad);
  eq(v.ok, false, '13 إجمالي "(1000)" مرفوض في الاستيراد');
  ok(/أقواس/.test(JSON.stringify(v.errors || v.error || '')), '13 الرفض يسمّي الأقواس: ' + JSON.stringify(v).slice(0, 300));
  const badQty = basePayload({
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: '(2)', unitPrice: 100, total: 200, costAtSale: 100 }],
      subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-11-02', createdAt: DAY, updatedAt: DAY }]
  });
  eq(db.validateAndSanitizeImportPayload(badQty).ok, false, '13 كمية "(2)" مرفوضة أيضاً (كل الحقول الرقمية)');
}
{
  // 11: استلام مسدد 400 ودفعة حالية مربوطة 400، ثم استيراد بلا قسم دفعات
  const rec = { id: 'rec1', representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 4, unitCost: 100 }],
    totalValue: 400, paidAmount: 400, date: '2026-11-01', notes: '', createdAt: DAY };
  seedDb({
    representatives: [{ id: 'r1', name: 'مندوب أول', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
    stockReceipts: [rec], invoices: [], collections: [], stockMovements: [], inventoryLayers: [],
    payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب أول', amount: 400, stockReceiptId: 'rec1', date: '2026-11-02', notes: '', createdAt: DAY }]
  });
  const noPayments = basePayload({
    representatives: [{ id: 'r1', name: 'مندوب أول', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
    stockReceipts: [rec], invoices: [], collections: [], stockMovements: [], inventoryLayers: []
  });
  delete noPayments.payments;
  const v = db.validateAndSanitizeImportPayload(clone(noPayments));
  eq(v.ok, true, '11 استيراد بلا قسم دفعات مقبول: ' + JSON.stringify(v).slice(0, 200));
  const pays = (v.data?.payments || v.sanitized?.payments || []);
  eq(pays.filter(p => String(p.id).startsWith('legacy-paid-')).length, 0, '11 لا صف ترحيل مكرر فوق الدفعة الحالية 400');
}
{
  // 15 استيراد: معرّفات رقمية تُطبع نصاً
  const v = db.validateAndSanitizeImportPayload(basePayload({
    representatives: [{ id: 5, name: 'مندوب', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
    stockReceipts: [{ id: 'rec1', representativeId: 5, representativeName: 'مندوب',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitCost: 100 }],
      totalValue: 100, paidAmount: 0, date: '2026-11-01', notes: '', createdAt: DAY }],
    payments: [{ id: 'pay1', representativeId: 5, amount: 10, date: '2026-11-02', notes: '', createdAt: DAY }]
  }));
  eq(v.ok, true, '15 استيراد معرّف رقمي مقبول');
  const data = v.data || v.sanitized;
  eq(data.representatives[0].id, '5', '15 معرّف المندوب صار نصاً');
  eq(data.stockReceipts[0].representativeId, '5', '15 معرّف مندوب الاستلام صار نصاً');
  eq(data.payments[0].representativeId, '5', '15 معرّف مندوب الدفعة صار نصاً');
}
{
  // 14: طبقة هدية تحفظ وتُحمَّل بدليلها (إغلاق/إعادة فتح)
  seedDb({
    invoices: [], collections: [], stockMovements: [],
    inventoryLayers: [{ id: 'lg', productId: 'p1', quantity: 3, unitCost: 0, costKnownZero: true, costUnknown: false, receiptId: 'rec-gift', date: DAY, seq: 1, createdAt: DAY }]
  });
  const loaded = db.loadAllData().inventoryLayers.find(l => l.id === 'lg');
  eq(loaded.costKnownZero, true, '14 طبقة الهدية ترجع بدليل الصفر المعروف بعد التحميل');
  eq(loaded.costUnknown, false, '14 طبقة الهدية ليست مجهولة بعد التحميل');
}
{
  // 30: صنف بلا رصيد وصافي مستنداته −2 ⇒ ملء بتحذير صريح مسمّى
  const file = {
    products: [{ id: 'ec-p03', name: 'صنف ناقص', unit: 'عبوة', purchasePrice: 100, salePrice: 150, createdAt: DAY }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد',
      items: [{ productId: 'ec-p03', productName: 'صنف ناقص', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
      subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-02', createdAt: DAY, updatedAt: DAY }],
    stockReceipts: [], returns: [], representativeReturns: [], inventoryLayers: [],
    openingInventoryDocs: [], openingInventoryAdjustments: []
  };
  const re = lib.reallocateImportCosts(clone(file), { rawProducts: file.products });
  const prod = (re.data.products || []).find(x => x.id === 'ec-p03');
  eq(prod?.currentStock, -2, '30 الرصيد المملوء −2 كما في المستندات (لا قصّ صامت لصفر)');
  ok(re.warnings.some(w => /أرصدة سالبة عند ملء الناقص/.test(w) && /صنف ناقص/.test(w) && /-2/.test(w)),
    '30 تحذير صريح بالصنف والقيمة: ' + JSON.stringify(re.warnings).slice(0, 400));
  // فوق حد المقدار: لا ملء
  const huge = clone(file);
  huge.invoices[0].items[0].quantity = 2000000000;
  const re2 = lib.reallocateImportCosts(huge, { rawProducts: huge.products });
  const prod2 = (re2.data.products || []).find(x => x.id === 'ec-p03');
  ok(prod2?.currentStock !== -2000000000, '30 فوق حد 1e9 لا يُملأ (مقاس ' + prod2?.currentStock + ')');
}

// ── تحكم سلبي: إعادة العيب في نسخ مؤقتة ──
{
  // (أ) متجر: سقف مرتجع حتى التاريخ فقط ⇒ مرتجع رجعي يمر والمجموع 20
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-band2-store-'));
  fs.cpSync('src', path.join(tmp, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'electron'), { recursive: true });
  fs.copyFileSync('electron/licenseTypes.json', path.join(tmp, 'electron', 'licenseTypes.json'));
  fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
  const ctxPath = path.join(tmp, 'src', 'store', 'AppContext.tsx');
  let mutated = fs.readFileSync(ctxPath, 'utf8');
  assert.ok(mutated.includes('receivedTotalByProduct'), 'مرساة تحكم سلبي 3');
  mutated = mutated.replace('(receivedTotalByProduct[pid] || 0) - (returnedTotalByProduct[pid] || 0)', 'Infinity');
  // عالي 4: تعطيل حفظ الختم — المنطق انتقل لمساعد mergeReallocatedLineCost في accounting.ts
  // (الشرائح المختومة تُحفظ بحرفها)، فالتعطيل على شرط «معروف بالكامل» هناك.
  fs.writeFileSync(ctxPath, mutated);
  const accPath = path.join(tmp, 'src', 'lib', 'accounting.ts');
  let accMutated = fs.readFileSync(accPath, 'utf8');
  assert.ok(accMutated.includes('if (!opts.forceChronology && qty > SEG_EPS && knownQty >= qty - SEG_EPS'), 'مرساة تحكم سلبي 4');
  accMutated = accMutated.replace('if (!opts.forceChronology && qty > SEG_EPS && knownQty >= qty - SEG_EPS', 'if (false && qty > SEG_EPS && knownQty >= qty - SEG_EPS');
  fs.writeFileSync(accPath, accMutated);
  const outfile = path.join(tmp, 'appcontext.cjs');
  await esbuild.build({
    entryPoints: [ctxPath], bundle: true, format: 'cjs', platform: 'node', outfile,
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
    bundlePath: outfile,
    initialData: seedStore({
      products: [{ ...seedStore().products[0], currentStock: 0 }],
      stockReceipts: [receipt('rec1', 10, 60, '2026-12-01')],
      representativeReturns: [{
        id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أول',
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 60, total: 600 }],
        totalValue: 600, paidAmount: 0, date: '2026-12-10', notes: '', createdAt: '2026-12-10'
      }],
      inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 60, receiptId: 'rec1', date: '2026-12-01', seq: 1, createdAt: DAY }]
    })
  }); await h.settle(80);
  const back = await h.ctx().addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 60, total: 600 }],
    totalValue: 600, paidAmount: 0, date: '2026-12-05', notes: ''
  }); await h.settle(80);
  eq(back, true, 'تحكم سلبي 3: بلا سقف المجموع المرتجع الرجعي يمر (العيب يظهر)');
  eq(h.ctx().data.representativeReturns.reduce((s, r) => s + r.items[0].quantity, 0), 20, 'تحكم سلبي 3: المجموع 20 من مستلم 10');
  // تحكم سلبي 4: نفس النسخة المعطّلة الختم — تعديل الاستلام يحرّك الربح 40←30
  const h4 = await mountAppProvider({
    bundlePath: outfile,
    initialData: seedStore({
      products: [{ ...seedStore().products[0], currentStock: 9 }],
      stockReceipts: [receipt('rec1', 10, 60, DAY)],
      invoices: [{
        id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد',
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60 }],
        subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-12-02', createdAt: '2026-12-02', updatedAt: '2026-12-02'
      }],
      inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 9, unitCost: 60, receiptId: 'rec1', date: DAY, seq: 1, createdAt: DAY }]
    })
  }); await h4.settle(80);
  await h4.ctx().updateStockReceipt('rec1', {
    representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 70 }],
    paidAmount: 0, date: DAY, notes: ''
  }); await h4.settle(80);
  eq(h4.ctx().data.invoices[0].items[0].costAtSale, 70, 'تحكم سلبي 4: بلا حفظ الختم التكلفة 70 والربح 30 (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}
{
  // (ب) قاعدة: تعطيل رفض الأقواس + تعطيل بذرة الدفعات الحالية
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-band2-db-'));
  fs.cpSync('electron', path.join(tmp, 'electron'), { recursive: true });
  const dbPath = path.join(tmp, 'electron', 'db.cjs');
  let mutated = fs.readFileSync(dbPath, 'utf8');
  assert.ok(mutated.includes('أقواس'), 'مرساة تحكم سلبي 13');
  mutated = mutated.replace(/\/\^\\\(\.\*\\\)\$\/\.test\(text\)/g, 'false');
  assert.ok(mutated.includes('function currentLinkedPayments() {'), 'مرساة تحكم سلبي 11');
  mutated = mutated.replace('function currentLinkedPayments() {',
    'function currentLinkedPayments() { return { sum: new Map(), ids: new Set() }; // NEG-CONTROL');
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
  const bad = basePayload({
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 1000, total: 1000, costAtSale: 100 }],
      subtotal: 1000, discount: 0, total: '(1000)', notes: '', date: '2026-11-02', createdAt: DAY, updatedAt: DAY }]
  });
  const v = negDb.validateAndSanitizeImportPayload(bad);
  ok(v.ok === true || !/أقواس/.test(JSON.stringify(v.errors || '')),
    'تحكم سلبي 13: بلا بوابة الأقواس لا رفض مسمّى بالأقواس (العيب يظهر): ' + JSON.stringify(v).slice(0, 200));
  // تحكم سلبي 11: بلا بذرة الدفعات الحالية يظهر صف ترحيل مكرر
  const rec = { id: 'rec1', representativeId: 'r1', representativeName: 'مندوب أول',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 4, unitCost: 100 }],
    totalValue: 400, paidAmount: 400, date: '2026-11-01', notes: '', createdAt: DAY };
  const seed = basePayload({
    representatives: [{ id: 'r1', name: 'مندوب أول', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: DAY, updatedAt: DAY }],
    stockReceipts: [rec], invoices: [], collections: [], stockMovements: [], inventoryLayers: [],
    payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب أول', amount: 400, stockReceiptId: 'rec1', date: '2026-11-02', notes: '', createdAt: DAY }]
  });
  ok(negDb.saveAllData(clone(seed), { internal: true, replaceAll: true, fullRestore: true }).success, 'تحكم سلبي 11: زرع');
  const noPayments = clone(seed); delete noPayments.payments;
  const v11 = negDb.validateAndSanitizeImportPayload(noPayments);
  const pays11 = ((v11.data || v11.sanitized)?.payments || []);
  ok(pays11.some(p => String(p.id).startsWith('legacy-paid-')),
    'تحكم سلبي 11: بلا البذرة صف legacy-paid مكرر يظهر (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}

{
  // تحكم سلبي 14+15+31+30: تعطيل الحكم الحاكم في نسخة مؤقتة من المكتبات
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-band2-lib-'));
  fs.cpSync('src', path.join(tmp, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'electron'), { recursive: true });
  fs.copyFileSync('electron/licenseTypes.json', path.join(tmp, 'electron', 'licenseTypes.json'));
  fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
  const accPath = path.join(tmp, 'src', 'lib', 'accounting.ts');
  let acc = fs.readFileSync(accPath, 'utf8');
  assert.ok(acc.includes('export function isExplicitZeroCost'), 'مرساة تحكم سلبي 14');
  acc = acc.replace('export function isExplicitZeroCost(item: any, raw?: any): boolean {',
    'export function isExplicitZeroCost(item: any, raw?: any): boolean { return false; // NEG-CONTROL');
  acc = acc.replaceAll("String(s.representativeId ?? '') === String(repId)", "s.representativeId === repId");
  acc = acc.replaceAll("String(r.representativeId ?? '') === String(repId)", "r.representativeId === repId");
  acc = acc.replaceAll("String(p.representativeId ?? '') === String(repId)", "p.representativeId === repId");
  fs.writeFileSync(accPath, acc);
  const syncPath = path.join(tmp, 'src', 'lib', 'syncApply.ts');
  let sync = fs.readFileSync(syncPath, 'utf8');
  assert.ok(sync.includes('const discount = Math.min(wantedDiscount, subtotal);'), 'مرساة تحكم سلبي 31');
  sync = sync.replace('const discount = Math.min(wantedDiscount, subtotal);', 'const discount = wantedDiscount;');
  fs.writeFileSync(syncPath, sync);
  const storagePath = path.join(tmp, 'src', 'db', 'storage.ts');
  let storage = fs.readFileSync(storagePath, 'utf8');
  assert.ok(storage.includes('أرصدة سالبة عند ملء الناقص'), 'مرساة تحكم سلبي 30');
  storage = storage.replace('if (filledNegative.length) warnings.push', 'if (false) warnings.push');
  fs.writeFileSync(storagePath, storage);
  const outfile = path.join(tmp, 'lib.cjs');
  await esbuild.build({
    stdin: {
      contents: `export { getProfitSummary, getRepresentativeBalance } from './src/lib/accounting.ts';
export { syncInvoiceInput } from './src/lib/syncApply.ts';
export { reallocateImportCosts } from './src/db/storage.ts';`,
      resolveDir: tmp, loader: 'ts'
    },
    bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent'
  });
  const neg = require(outfile);
  const gift = neg.getProfitSummary([{
    id: 'i1', customerId: 'c1', total: 600, discount: 0, date: DAY,
    items: [{ productId: 'p1', quantity: 1, unitPrice: 600, total: 600, costAtSale: 0, costKnownZero: true, costUnknown: false }]
  }], [], [], 0);
  ok(gift.netProfit !== 600, 'تحكم سلبي 14: بلا حكم الصفر المعروف ربح الهدية ليس مؤكداً 600 (مقاس ' + gift.netProfit + ')');
  const bal = neg.getRepresentativeBalance('5', {
    stockReceipts: [{ id: 'rec1', representativeId: 5, totalValue: 2000, paidAmount: 0, date: DAY, items: [] }],
    representativeReturns: [{ id: 'rr1', representativeId: 5, totalValue: 200, date: DAY, items: [] }],
    payments: [{ id: 'pay1', representativeId: 5, amount: 300, date: DAY }],
    openingInventoryDocs: []
  });
  ok(bal.balance !== 1500, 'تحكم سلبي 15: بمقارنة صارمة الرصيد ليس 1500 (مقاس ' + bal.balance + ')');
  const s = neg.syncInvoiceInput({ opId: 'x', kind: 'invoice.create', at: DAY + 'T10:00:00.000Z',
    payload: { customerId: 'c1', date: DAY, discount: 50,
      items: [{ productId: 'p1', quantity: 1, unitPrice: 10 }] } });
  eq(s.invoice.discount, 50, 'تحكم سلبي 31: بلا التقييد الخصم المحفوظ 50 فوق بنود 10 (العيب يظهر)');
  const file = {
    products: [{ id: 'ec-p03', name: 'صنف ناقص', unit: 'عبوة', purchasePrice: 100, salePrice: 150, createdAt: DAY }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد',
      items: [{ productId: 'ec-p03', productName: 'صنف ناقص', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
      subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-02', createdAt: DAY, updatedAt: DAY }],
    stockReceipts: [], returns: [], representativeReturns: [], inventoryLayers: [],
    openingInventoryDocs: [], openingInventoryAdjustments: []
  };
  const re = neg.reallocateImportCosts(clone(file), { rawProducts: file.products });
  ok(!re.warnings.some(w => /أرصدة سالبة عند ملء الناقص/.test(w)),
    'تحكم سلبي 30: بلا التحذير الملء السالب صامت (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`guard-1767-merged-high-3-4-11-13-medium-14-15-30-31: ${checks} فحص ناجح`);
process.exit(0);
