/**
 * 1.7.59 — دليل خارجي على 1.7.55 (repdel) مقابل إصلاح 1.7.58 + توصية الحفظ التفاضلي.
 * أ: دفعة كاملة · ب: باقي جزء · ج: إعادة تشغيل · د: تصدير/استيراد ثم حذف ·
 * هـ: مرتجع قديم بلا أجزاء · و/ز: أجزاء قديمة بلا productId (كاملة/جزئية) ·
 * تكرار معرّف داخل upsert تفاضلي، وطيّ المكرر في بناء الـdelta.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
let checks = 0; const eq = (a, b, m) => { checks++; assert.equal(a, b, m); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const DAY = '2026-12-01';
const rep = { id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active', createdAt: DAY, updatedAt: DAY };
const prod = (stock) => ({ id: 'p1', name: 'p1', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: stock, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY });
const layer = (qty, cost = 100) => ({ id: 'L1', productId: 'p1', quantity: qty, unitCost: cost, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY });
function data({ stock = 7, layers = [layer(7)], returns = [], receiptCost = 100 } = {}) {
  return { customers: [], representatives: [rep], products: [prod(stock)], invoices: [], collections: [], returns: [],
    stockReceipts: [{ id: 'R1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'p1', quantity: 10, unitCost: receiptCost }], totalValue: 10 * receiptCost, paidAmount: 0, notes: '', createdAt: DAY }],
    inventoryLayers: layers, representativeReturns: returns, payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    expenses: [], auditLogs: [], trialStart: DAY, settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '' } };
}
const summary = (h) => h.ctx().data.inventoryLayers.map((l) => [l.id, l.productId, l.quantity, l.unitCost, !!l.costUnknown]);
const value = (h) => h.ctx().data.inventoryLayers.filter((l) => !l.costUnknown).reduce((s, l) => s + l.quantity * l.unitCost, 0);
async function addThenDelete(qty, initial) {
  const h = await mountAppProvider({ initialData: initial });
  eq(await h.ctx().addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'p1', quantity: qty, unitPrice: 150 }], totalValue: 0, paidAmount: 0 }), true, 'حفظ مرتجع ' + qty);
  await h.settle(60);
  const parts = h.ctx().data.representativeReturns[0].items[0].consumedLayers;
  ok(parts.every((p) => p.productId === 'p1' && p.seq === 1), 'أجزاء بهوية كاملة');
  eq(await h.ctx().deleteRepresentativeReturn(h.ctx().data.representativeReturns[0].id), true, 'حذف مرتجع ' + qty);
  await h.settle(400);
  return h;
}
// أ + ب: استلام 10×100 بيع 3 (طبقة 7) — مرتجع 7 كاملة، ومرتجع 5 باقي 2.
for (const qty of [7, 5]) {
  const h = await addThenDelete(qty, data());
  eq(JSON.stringify(summary(h)), JSON.stringify([['L1', 'p1', 7, 100, false]]), 'أ/ب طبقة واحدة 7@100');
  eq(value(h), 700, 'أ/ب قيمة 700'); eq(h.ctx().data.products[0].currentStock, 7, 'أ/ب رصيد 7');
}
// ج: إنشاء ثم إعادة تركيب من الحالة المحفوظة ثم حذف.
{
  const h = await mountAppProvider({ initialData: data() });
  await h.ctx().addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'p1', quantity: 7, unitPrice: 150 }], totalValue: 0, paidAmount: 0 });
  await h.settle(400);
  const h2 = await mountAppProvider({ initialData: JSON.parse(JSON.stringify(h.savedState())) });
  eq(await h2.ctx().deleteRepresentativeReturn(h2.ctx().data.representativeReturns[0].id), true, 'ج حذف بعد إعادة تشغيل');
  await h2.settle(400);
  eq(JSON.stringify(summary(h2)), JSON.stringify([['L1', 'p1', 7, 100, false]]), 'ج طبقة 7@100');
}
// هـ: مرتجع قديم بلا consumedLayers وسعر صفر — كمية ترجع وقيمة لا تُختلق.
{
  const ret = { id: 'rrOld', representativeId: 'r1', representativeName: 'مندوب', date: DAY, items: [{ productId: 'p1', productName: 'p1', quantity: 2, unitPrice: 0, total: 0 }], totalValue: 0, paidAmount: 0, notes: '', createdAt: DAY };
  const h = await mountAppProvider({ initialData: data({ stock: 8, layers: [layer(8, 200)], returns: [ret], receiptCost: 200 }) });
  eq(await h.ctx().deleteRepresentativeReturn('rrOld'), true, 'هـ حذف');
  await h.settle(400);
  eq(value(h), 1600, 'هـ قيمة معروفة 1600');
  eq(h.ctx().data.inventoryLayers.filter((l) => l.costUnknown).reduce((s, l) => s + l.quantity, 0), 2, 'هـ وحدتان مجهولتان');
  eq(h.ctx().data.products[0].currentStock, 10, 'هـ رصيد 10');
}
// و + ز: أجزاء محفوظة بلا productId — دفعة كاملة وباقي 2.
for (const [label, qty, layerQty, stock] of [['و', 7, 0, 0], ['ز', 5, 2, 2]]) {
  const ret = { id: 'rr' + label, representativeId: 'r1', representativeName: 'مندوب', date: DAY,
    items: [{ productId: 'p1', productName: 'p1', quantity: qty, unitPrice: 100, total: qty * 100,
      consumedLayers: [{ layerId: 'L1', quantity: qty, unitCost: 100, costUnknown: false, date: '2026-11-01', seq: 1, receiptId: 'R1' }] }],
    totalValue: qty * 100, paidAmount: 0, notes: '', createdAt: DAY };
  const h = await mountAppProvider({ initialData: data({ stock, layers: layerQty ? [layer(layerQty)] : [], returns: [ret] }) });
  eq(await h.ctx().deleteRepresentativeReturn(ret.id), true, label + ' حذف');
  await h.settle(400);
  eq(JSON.stringify(summary(h)), JSON.stringify([['L1', 'p1', 7, 100, false]]), label + ' طبقة p1 واحدة 7@100 بلا يتيم/مكرر');
  eq(value(h), 700, label + ' قيمة 700'); eq(h.ctx().data.products[0].currentStock, 7, label + ' رصيد 7');
}
// د: تصدير JSON واستيراد في قاعدة جديدة ثم حذف هناك.
{
  const ret = { id: 'rrD', representativeId: 'r1', representativeName: 'مندوب', date: DAY,
    items: [{ productId: 'p1', productName: 'p1', quantity: 7, unitPrice: 100, total: 700,
      consumedLayers: [{ layerId: 'L1', productId: 'p1', quantity: 7, unitCost: 100, costUnknown: false, date: '2026-11-01', seq: 1, receiptId: 'R1' }] }],
    totalValue: 700, paidAmount: 0, notes: '', createdAt: DAY };
  const payload = basePayload({ customers: [], invoices: [], collections: [], stockMovements: [], auditLogs: [],
    representatives: [rep], products: [prod(0)], stockReceipts: data().stockReceipts, inventoryLayers: [], representativeReturns: [ret] });
  const a = loadArchiveModule({ tag: 'guard-1759-d1' });
  const r0=a.db.saveAllData(payload, { replaceAll: true, destructiveConfirmed: true }); ok(r0.success, 'د حفظ أول '+JSON.stringify(r0).slice(0,500));
  const exp = a.db.exportJson({ mode: 'full' });
  const file = path.join(a.work, 'd.json');
  fs.writeFileSync(file, typeof exp === 'string' ? exp : JSON.stringify(exp));
  const b = loadArchiveModule({ tag: 'guard-1759-d2' });
  ok(b.db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }).success, 'د استيراد قاعدة جديدة');
  const loaded = b.db.loadAllData(); const dta = loaded.data || loaded;
  const h = await mountAppProvider({ initialData: dta });
  eq(await h.ctx().deleteRepresentativeReturn('rrD'), true, 'د حذف بعد الاستيراد');
  await h.settle(400);
  eq(JSON.stringify(summary(h)), JSON.stringify([['L1', 'p1', 7, 100, false]]), 'د طبقة 7@100 drift صفر');
}
// توصية التفاضلي ١: معرّف مكرر داخل upsert يُرفض قبل الكتابة في كل جدول غير الطبقات.
{
  const { db } = loadArchiveModule({ tag: 'guard-1759-delta' });
  const payload = basePayload({ representatives: [rep] });
  ok(db.saveAllData(payload, { replaceAll: true, destructiveConfirmed: true }).success, 'تفاضلي قاعدة');
  const delta = (tables) => db.saveDeltaData({ __delta: { tables, settings: payload.settings, license: payload.license, trialStart: payload.trialStart } }, { destructiveConfirmed: true });
  for (const [table, row] of [['customers', payload.customers[0]], ['products', payload.products[0]], ['invoices', payload.invoices[0]]]) {
    const r = delta({ [table]: { upsert: [row, { ...row, name: 'مكرر' }], deleteIds: [] } });
    eq(r.success, false, 'تفاضلي مكرر مرفوض ' + table);
    ok(String(r.error).includes('المعرّف نفسه'), 'تفاضلي رسالة مسمّاة ' + table);
  }
  eq(db.liveDatabase().prepare('SELECT name FROM customers WHERE id=?').get('c1').name, payload.customers[0].name, 'تفاضلي لا كتابة عند الرفض');
  // طبقات مكررة مختلفة الكمية: ترميم مسمّى يحفظ المجموع، لا سحق صامت.
  const l1 = { id: 'LX', productId: 'p1', quantity: 2, unitCost: 100, receiptId: 'R1', date: DAY, seq: 9, createdAt: DAY };
  const r = delta({ inventoryLayers: { upsert: [l1, { ...l1, quantity: 5 }], deleteIds: [] } });
  ok(r.success, 'طبقات مكررة ترميم');
  ok((r.warnings || []).some((w) => w.includes('ترميم طبقات')), 'طبقات مكررة تحذير مسمّى');
  eq(db.liveDatabase().prepare('SELECT quantity FROM inventory_layers WHERE id=?').get('LX').quantity, 7, 'طبقات مكررة مجموع محفوظ 7');
}
// توصية التفاضلي ٢: حالة شاشة فيها مكرر لا تُطوى في delta — حفظ كامل يرفضه مسمّى.
{
  const dup = data({ stock: 7 });
  dup.products = [prod(7), { ...prod(7), name: 'p1-مكرر' }];
  const h = await mountAppProvider({ initialData: dup });
  await h.ctx().addCustomer({ name: 'عميل', phone: '', address: '', notes: '', status: 'active', openingBalance: 0 });
  await h.settle(400);
  const last = h.rawSaveCalls[h.rawSaveCalls.length - 1];
  ok(last && !last.__delta, 'مكرر في الحالة ⇒ لا delta مطوي');
  const { db } = loadArchiveModule({ tag: 'guard-1759-full' });
  const r = db.saveAllData(last, { destructiveConfirmed: true });
  eq(r.success, false, 'حفظ كامل يرفض المكرر');
  ok(String(r.error).includes('المعرّف نفسه'), 'رفض المكرر مسمّى');
}
console.log(`guard-1759: ${checks} checks passed`);
process.exit(0);
