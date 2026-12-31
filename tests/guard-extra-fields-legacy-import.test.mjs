/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 *  ١) الحقول المستقبلية/المجهولة لكل كيان تنجو حرفيًا حفظًا وإعادة فتح
 *     وتصديرًا كاملًا واستيرادًا، وتسقط من المنقّح وحده مسمّاة (قائمة
 *     سماح بالمخطط المعروف)، والسرّي الاسم لا يخرج منقّحًا
 *     ولا يغيّر كلمة سر/تفعيلًا.
 *  ٢) JSON قديم بلا exportMeta/بصمة، وformatVersion 1 (نصي ببصمة v1)،
 *     وformatVersion 2 (متدفق كامل/منقّح) — بأرقام محسوبة يدويًا:
 *     رصيد عميل ٧٥٠، رصيد مندوب ٥٠٠، مخزون ٥ وطبقة ٥×٥٠،
 *     ربح مختوم التكلفة ١٠٠٠−٦٠٠−٣٠ مصروف = ٣٧٠.
 *     مدفوع قديم على الفاتورة (paidAmount ٣٠٠ وتحصيل مربوط ٢٥٠)
 *     يُرحَّل ٥٠، وpaidAmount الاستلام (٢٠٠ ودفعة مربوطة ١٠٠) يُرحَّل ١٠٠.
 *  ٣) قسم غائب يبقي الحالي، وقسم فارغ صريح يمسح. تكرار الاستيراد لا
 *     يغيّر شيئًا. ملف تالف/مقطوع يُرفض مسمّى بلا كتابة جزئية.
 * ضابط سلبي: إسقاط extra_json أو ترحيل المدفوع القديم يسقط الأرقام هنا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const { db, work } = loadDbModule({ tag: 'extra-legacy' });
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true };
const OLD = '2026-11-02T09:15:00.000Z';

function legacyPayload() {
  const p = basePayload();
  p.customers = [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active',
    openingBalance: 100, createdAt: OLD, updatedAt: OLD,
    futureCustomer: { tier: 'gold', score: 7 }, futureNull: null, backupToken: 'tok-secret-1', profitPassword: 'hacked' }];
  p.representatives = [{ id: 'rep1', name: 'مندوب', phone: '', company: 'شركة', region: '', notes: '',
    openingBalance: 200, createdAt: OLD, updatedAt: OLD, futureRep: 'rep-x' }];
  p.products = [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '',
    unit: 'عبوة', purchasePrice: 50, salePrice: 200, minStock: 0, currentStock: 5, category: 'insecticide',
    notes: '', createdAt: OLD, updatedAt: OLD, futureProduct: 'barcode-xyz' }];
  p.invoices = [{ id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 120, futureLine: 42 }],
    subtotal: 1000, discount: 0, total: 1000, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD,
    paidAmount: 300, futureInvoice: { channel: 'whatsapp' } }];
  p.collections = [{ id: 'col1', customerId: 'c1', customerName: 'عميل', amount: 250, invoiceId: 'inv1',
    date: '2026-11-03', notes: '', createdAt: OLD, futureCollection: 'bank-ref' }];
  p.customerSettlements = [{ id: 'set1', customerId: 'c1', customerName: 'عميل', amount: 50, invoiceId: 'inv1',
    invoiceNumber: 'INV-1', date: '2026-11-04', notes: '', createdAt: OLD, updatedAt: OLD, futureSettlement: true }];
  p.returns = [{ id: 'ret1', invoiceId: '', customerId: 'c1', customerName: 'عميل', items: [], total: 0,
    totalCost: 0, refundAmount: 0, discount: 0, date: '2026-11-05', notes: '', createdAt: OLD, futureReturn: [1, 2] }];
  p.stockReceipts = [{ id: 'rec1', representativeId: 'rep1', representativeName: 'مندوب',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 50, futureReceiptLine: 'r' }],
    totalValue: 500, paidAmount: 200, date: '2026-11-01', notes: '', createdAt: OLD, futureReceipt: 'rec-x' }];
  p.representativeReturns = [{ id: 'rret1', representativeId: 'rep1', representativeName: 'مندوب', items: [],
    totalValue: 0, paidAmount: 0, date: '2026-11-05', notes: '', createdAt: OLD, futureRepReturn: 'rr' }];
  p.payments = [{ id: 'pay1', representativeId: 'rep1', representativeName: 'مندوب', amount: 100,
    stockReceiptId: 'rec1', date: '2026-11-03', notes: '', createdAt: OLD, futurePayment: 'pay-x' }];
  p.expenses = [{ id: 'exp1', category: 'نقل', amount: 30, date: '2026-11-04', notes: '',
    createdAt: OLD, updatedAt: OLD, futureExpense: 'exp-x' }];
  p.stockMovements = [{ id: 'sm1', productId: 'p1', productName: 'مبيد', type: 'out', quantity: 5,
    reference: 'INV-1', date: '2026-11-02', notes: '', futureMovement: 'sm-x' }];
  p.inventoryLayers = [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 50, receiptId: 'rec1',
    date: '2026-11-01', seq: 1, createdAt: OLD, futureLayer: 'layer-x' }];
  p.openingInventoryDocs = [{ id: 'doc1', docNumber: 'OP-1', openingDate: '2026-11-01', createdAt: OLD,
    updatedAt: OLD, createdBy: '', status: 'draft', entryMode: 'manual', groups: [], items: [],
    itemCount: 0, totalQuantity: 0, totalValuedAmount: 0, unknownCostCount: 0, notes: '', futureDoc: 'doc-x' }];
  p.openingInventoryAdjustments = [{ id: 'adj1', docId: 'doc1', docNumber: 'OP-1',
    adjustmentType: 'reconciliation', reason: '', adjustedBy: '', date: '2026-11-01', createdAt: OLD,
    items: [], notes: '', futureAdj: 'adj-x' }];
  p.auditLogs = [{ id: 'a1', action: 'create', entity: 'invoice', entityId: 'inv1', details: 'INV-1',
    timestamp: OLD, futureAudit: 'aud-x' }];
  p.settings = { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '', futureSetting: 'set-x' };
  delete p.exportMeta;
  return p;
}
const writeJson = (name, payload) => {
  const file = path.join(work, name);
  fs.writeFileSync(file, typeof payload === 'string' ? payload : JSON.stringify(payload));
  return file;
};
function numbers(d) {
  const cust = d.customers.find((c) => c.id === 'c1');
  const rep = d.representatives.find((r) => r.id === 'rep1');
  const invTotal = d.invoices.reduce((s, i) => s + Number(i.total || 0), 0);
  const colTotal = d.collections.reduce((s, c) => s + Number(c.amount || 0), 0);
  const settTotal = d.customerSettlements.reduce((s, c) => s + Number(c.amount || 0), 0);
  const retNet = d.returns.filter((r) => !r.cancelled)
    .reduce((s, r) => s + (Number(r.total || 0) - Number(r.refundAmount || 0)), 0);
  const customerBalance = Number(cust.openingBalance || 0) + invTotal - colTotal - settTotal - retNet;
  const receiptTotal = d.stockReceipts.reduce((s, r) => s + Number(r.totalValue || 0), 0);
  const payTotal = d.payments.reduce((s, r) => s + Number(r.amount || 0), 0);
  const repBalance = Number(rep.openingBalance || 0) + receiptTotal - payTotal;
  const stampedCost = d.invoices.flatMap((i) => i.items || [])
    .reduce((s, it) => s + Number(it.quantity || 0) * Number(it.costAtSale || 0), 0);
  const expTotal = d.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
  return {
    customerBalance, repBalance, invTotal, colTotal, settTotal, payTotal,
    stock: d.products.find((x) => x.id === 'p1').currentStock,
    layerQty: d.inventoryLayers.reduce((s, l) => s + Number(l.quantity || 0), 0),
    layerCost: d.inventoryLayers[0] && d.inventoryLayers[0].unitCost,
    profit: invTotal - stampedCost - expTotal,
    counts: [d.invoices.length, d.collections.length, d.payments.length, d.customerSettlements.length]
  };
}
const EXPECTED = { customerBalance: 750, repBalance: 500, invTotal: 1000, colTotal: 300, settTotal: 50,
  payTotal: 200, stock: 5, layerQty: 5, layerCost: 50, profit: 370, counts: [1, 2, 2, 1] };

test('JSON قديم بلا exportMeta/بصمة (باب متدفق): أرقام وترحيل مدفوع وحقول مستقبلية', () => {
  const file = writeJson('legacy.json', legacyPayload());
  const res = db.importJsonFromFile(file, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.ok((res.warnings || []).some((w) => /بلا بصمة|مدفوع/.test(w)), 'تحذير مسمّى للملف القديم/الترحيل');
  const d = db.loadAllData();
  assert.deepEqual(numbers(d), EXPECTED);
  assert.deepEqual(d.customers[0].futureCustomer, { tier: 'gold', score: 7 });
  assert.equal(d.customers[0].futureNull, null);
  assert.equal(d.customers[0].backupToken, 'tok-secret-1');
  assert.notEqual(d.settings.profitPassword, 'hacked');
  assert.equal(d.products[0].futureProduct, 'barcode-xyz');
  assert.deepEqual(d.invoices[0].futureInvoice, { channel: 'whatsapp' });
  assert.equal(d.invoices[0].items[0].futureLine, 42);
  assert.equal(d.invoices[0].paidAmount, 300);
  assert.equal(d.collections.find((c) => c.id === 'col1').futureCollection, 'bank-ref');
  assert.equal(d.collections.find((c) => c.id === 'import-paid-inv1').amount, 50);
  assert.equal(d.customerSettlements[0].futureSettlement, true);
  assert.deepEqual(d.returns[0].futureReturn, [1, 2]);
  assert.equal(d.stockReceipts[0].futureReceipt, 'rec-x');
  assert.equal(d.representativeReturns[0].futureRepReturn, 'rr');
  assert.equal(d.payments.find((x) => x.id === 'legacy-paid-rec1').amount, 100);
  assert.equal(d.payments.find((x) => x.id === 'pay1').futurePayment, 'pay-x');
  assert.equal(d.expenses[0].futureExpense, 'exp-x');
  assert.equal(d.stockMovements[0].futureMovement, 'sm-x');
  assert.equal(d.inventoryLayers[0].futureLayer, 'layer-x');
  assert.equal(d.openingInventoryDocs[0].futureDoc, 'doc-x');
  assert.equal(d.openingInventoryAdjustments[0].futureAdj, 'adj-x');
  assert.equal(d.auditLogs.find((a) => a.id === 'a1').futureAudit, 'aud-x');
  assert.equal(d.settings.futureSetting, 'set-x');
});

test('إغلاق/إعادة فتح + تكرار نفس الاستيراد: لا تغيير', () => {
  db.closeDb();
  const d = db.loadAllData();
  assert.deepEqual(numbers(d), EXPECTED);
  assert.equal(d.customers[0].futureCustomer.tier, 'gold');
  const res = db.importJsonFromFile(path.join(work, 'legacy.json'), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), EXPECTED);
});

test('تعديل معروف بلا ذكر المجهول لا يمسحه، وundefined الصريح يحذفه وحده', () => {
  const d = db.loadAllData();
  const payload = { ...d, customers: d.customers.map((c) => {
    const { futureCustomer, backupToken, ...rest } = c;
    return { ...rest, phone: '0100' };
  }) };
  assert.equal(db.saveAllData(payload, { replaceAll: true }).success, true);
  let after = db.loadAllData();
  assert.deepEqual(after.customers[0].futureCustomer, { tier: 'gold', score: 7 });
  assert.equal(after.customers[0].backupToken, 'tok-secret-1');
  const payload2 = { ...after, customers: after.customers.map((c) => ({ ...c, futureCustomer: undefined })) };
  assert.equal(db.saveAllData(payload2, { replaceAll: true }).success, true);
  after = db.loadAllData();
  assert.equal(after.customers[0].futureCustomer, undefined);
  assert.equal(after.customers[0].backupToken, 'tok-secret-1');
  assert.deepEqual(numbers(after), EXPECTED);
});

test('formatVersion 2 كامل: تصدير متدفق وإعادة استيراد بنفس الأرقام والحقول', () => {
  const file = path.join(work, 'full-v2.json');
  const exp = db.exportJsonToFile(file, { mode: 'full' });
  assert.equal(exp.success, true, exp.error || '');
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(parsed.exportMeta.formatVersion, 2);
  assert.equal(parsed.customers[0].backupToken, 'tok-secret-1');
  const res = db.importJsonFromFile(file, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const d = db.loadAllData();
  assert.deepEqual(numbers(d), EXPECTED);
  assert.equal(d.invoices[0].futureInvoice.channel, 'whatsapp');
});

test('formatVersion 1 نصي ببصمة v1: باب نصي وباب متدفق', () => {
  const text = db.exportJson({ mode: 'full' });
  const parsed = JSON.parse(text);
  assert.equal(parsed.exportMeta.formatVersion, undefined);
  assert.ok(parsed.exportMeta.digest);
  const resText = db.importJson(text, [], CONFIRM);
  assert.equal(resText.success, true, resText.error || resText.message || '');
  assert.deepEqual(numbers(db.loadAllData()), EXPECTED);
  const file = writeJson('full-v1.json', text);
  const resFile = db.importJsonFromFile(file, CONFIRM);
  assert.equal(resFile.success, true, resFile.error || '');
  assert.deepEqual(numbers(db.loadAllData()), EXPECTED);
});

test('منقّح v2: السرّي والتكلفة والمجهول لا يخرجون (المجهول مسمّى)، والأرصدة ثابتة', () => {
  const file = path.join(work, 'sanitized-v2.json');
  assert.equal(db.exportJsonToFile(file, { mode: 'sanitized' }).success, true);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('tok-secret-1'), 'توكن مستقبلي تسرب منقّحًا');
  assert.ok(!raw.includes('costAtSale'), 'تكلفة مختومة تسربت منقّحًا');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.exportMeta.mode, 'sanitized');
  assert.equal(parsed.products[0].futureProduct, undefined,
    'مجهول بريء خرج في المنقّح (قائمة سماح)');
  assert.ok(parsed.exportMeta.sanitizedDropped.unknownNames
    .includes('products.futureProduct'), 'سقوط المجهول غير مسمّى في المنقّح');
  const res = db.importJsonFromFile(file, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const d = db.loadAllData();
  const n = numbers(d);
  assert.equal(n.customerBalance, 750);
  // المنقّح ينزع قيمة الاستلام (تكلفة) فلا يدّعي رصيد مندوب: ٢٠٠ افتتاحي − ٢٠٠ دفعات = ٠
  assert.equal(n.repBalance, 0);
  assert.equal(n.stock, 5);
  assert.equal(d.customers[0].backupToken, undefined);
  // الاستيراد: الملف مرجع — غياب المجهول من المنقّح لا يُحيي قيمة الهدف
  // (نفس قاعدة التوكن)، وسقوطه مسمّى في تقرير الملف أعلاه. الكامل وحده
  // يحتفظ به حرفيًا (مثبت في اختبار formatVersion 2 الكامل).
  assert.equal(d.products[0].futureProduct, undefined);
});

test('قسم غائب يبقي الحالي وقسم فارغ صريح يمسح (باب متدفق)', () => {
  const before = db.loadAllData();
  assert.equal(before.collections.length, 2);
  const absent = legacyPayload();
  delete absent.collections; delete absent.customerSettlements;
  // فاتورة بلا paidAmount حتى لا يُرحَّل تحصيل جديد فوق الحالي
  delete absent.invoices[0].paidAmount;
  let res = db.importJsonFromFile(writeJson('absent.json', absent), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  let d = db.loadAllData();
  assert.equal(d.collections.length, 2, 'الغائب مسح التحصيلات');
  assert.equal(d.customerSettlements.length, 1, 'الغائب مسح التسويات');
  const empty = legacyPayload();
  empty.collections = []; empty.customerSettlements = [];
  delete empty.invoices[0].paidAmount;
  res = db.importJsonFromFile(writeJson('empty.json', empty), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  d = db.loadAllData();
  assert.equal(d.collections.length, 0, 'الفارغ الصريح لم يمسح التحصيلات');
  assert.equal(d.customerSettlements.length, 0, 'الفارغ الصريح لم يمسح التسويات');
});

test('دمج أرشيف: مستند ناقص بحقول مستقبلية يرجع بها، والتكرار لا يكرر', () => {
  const p = legacyPayload();
  p.customers = [{ ...p.customers[0], id: 'c2', name: 'عميل أرشيف', openingBalance: 0 }];
  p.invoices = [{ ...p.invoices[0], id: 'inv2', number: 'INV-2', customerId: 'c2',
    customerName: 'عميل أرشيف', total: 1000 }];
  delete p.invoices[0].paidAmount;
  p.collections = [{ ...p.collections[0], id: 'col2', customerId: 'c2', invoiceId: 'inv2', amount: 400 }];
  p.customerSettlements = []; p.returns = [];
  const file = writeJson('merge.json', p);
  const res = db.mergeArchiveFile(file, {});
  assert.equal(res.success, true, res.error || '');
  let d = db.loadAllData();
  const c2 = d.customers.find((c) => c.id === 'c2');
  assert.deepEqual(c2.futureCustomer, { tier: 'gold', score: 7 });
  assert.equal(d.invoices.find((i) => i.id === 'inv2').futureInvoice.channel, 'whatsapp');
  assert.equal(d.collections.find((c) => c.id === 'col2').futureCollection, 'bank-ref');
  const res2 = db.mergeArchiveFile(file, {});
  assert.equal(res2.success, true, res2.error || '');
  d = db.loadAllData();
  assert.equal(d.invoices.filter((i) => i.id === 'inv2').length, 1);
  assert.equal(d.collections.filter((c) => c.id === 'col2').length, 1);
});

test('تالف/مقطوع: رفض مسمّى بلا كتابة جزئية (متدفق ونصي)', () => {
  const before = numbers(db.loadAllData());
  const truncated = writeJson('truncated.json', '{"customers":[{"id":"c1"');
  const res = db.importJsonFromFile(truncated, CONFIRM);
  assert.equal(res.success, false);
  assert.ok(/تالف|غير صالح/.test(res.error || ''), res.error);
  assert.ok(!(res.error || '').includes('✓'));
  const resText = db.importJson('{"customers": [', [], CONFIRM);
  assert.equal(resText.success, false);
  assert.ok(/تالف|غير صالح/.test(resText.message || resText.error || ''));
  assert.deepEqual(numbers(db.loadAllData()), before);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
