/**
 * 1.7.61 — قرار المالك 2026-12-29: تعديل وحذف المرتجعات في النوعين.
 * أرقام محسوبة بالإيد:
 *  عميل: مخزون 10 بتكلفة 100، بيع 5×300، مرتجع 2×300 ⇒ مخزون 7، رصيد 900، ربح 600.
 *        حذف المرتجع ⇒ مخزون 5، رصيد 1500، ربح 1000 (ما قبل المرتجع حرفيًا).
 *        بيع البضاعة الراجعة تاني ⇒ الحذف مرفوض مسمّى والمستند باقٍ.
 *  مندوب: طبقات 5×100 + 5×200، مرتجع 7 = 900، تعديل لـ4 = 400 (طبقات 1×100+5×200)،
 *        ثم حذف ⇒ الطبقات الأصلية حرفيًا. ويدوي مجهول الطبقة: 2×60 ثم تعديل 3×70.
 *  تصدير/استيراد بعد التعديل والحذف: الدورة تنجح والطبقات بلا معرّف مكرر/يتيم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, m + ` — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const DAY = '2026-12-01';
const product = (id, stock, cost = 100) => ({ id, name: id, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: cost, salePrice: 300, minStock: 0, currentStock: stock, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY });
const layerVal = (d, pid = 'p1') => Math.round((d.inventoryLayers || []).filter(l => l.productId === pid).reduce((s, l) => s + l.quantity * l.unitCost, 0) * 100) / 100;
const layerQty = (d, pid = 'p1') => (d.inventoryLayers || []).filter(l => l.productId === pid).reduce((s, l) => s + l.quantity, 0);
const stock = (d, pid = 'p1') => d.products.find(p => p.id === pid).currentStock;
// ربح/رصيد من المستندات نفسها (تعريف الشاشات): بيع − مرتجع سارٍ، تكلفة بيع − تكلفة مرتجع.
const profit = (d) => {
  const sales = d.invoices.reduce((s, i) => s + i.total, 0) - d.returns.filter(r => !r.cancelled).reduce((s, r) => s + r.total, 0);
  const cost = d.invoices.flatMap(i => i.items).reduce((s, i) => s + i.quantity * (i.costAtSale || 0), 0)
    - d.returns.filter(r => !r.cancelled).reduce((s, r) => s + (r.totalCost || 0), 0);
  return Math.round((sales - cost) * 100) / 100;
};
const custBalance = (d) => d.invoices.reduce((s, i) => s + i.total, 0)
  - d.collections.reduce((s, c) => s + c.amount, 0)
  - d.returns.filter(r => !r.cancelled).reduce((s, r) => s + r.total - (r.refundAmount || 0), 0);

// ── عميل: حذف يعيد ما قبل المرتجع حرفيًا ──
{
  const seed = {
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
    representatives: [], products: [product('p1', 10)], invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [], trialStart: DAY,
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'R0', date: '2026-11-01', seq: 1, createdAt: DAY }],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }
  };
  const h = await mountAppProvider({ initialData: seed }); await h.settle(80);
  eq(await h.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitPrice: 300, total: 1500 }], subtotal: 1500, discount: 0, total: 1500, notes: '', date: '2026-12-02' }, 0), true, 'بيع 5×300');
  await h.settle(80);
  const invId = h.ctx().data.invoices[0].id;
  eq(await h.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'p1', quantity: 2, unitPrice: 300, total: 600 }], total: 600, refundAmount: 0, notes: '', date: '2026-12-03' }), true, 'مرتجع 2');
  await h.settle(80);
  let d = h.ctx().data;
  eq(stock(d), 7, 'مخزون بعد المرتجع'); eq(layerVal(d), 700, 'قيمة طبقات بعد المرتجع');
  eq(custBalance(d), 900, 'رصيد بعد المرتجع'); eq(profit(d), 600, 'ربح بعد المرتجع = 3×200');
  const retId = d.returns[0].id;
  eq(await h.ctx().deleteReturn(retId), true, 'حذف المرتجع');
  await h.settle(120);
  d = h.ctx().data;
  eq(d.returns.length, 0, 'المستند اتحذف');
  eq(stock(d), 5, 'مخزون رجع لما قبل المرتجع'); eq(layerQty(d), 5, 'كمية طبقات رجعت');
  eq(layerVal(d), 500, 'قيمة طبقات رجعت'); eq(custBalance(d), 1500, 'رصيد رجع');
  eq(profit(d), 1000, 'ربح رجع = 5×200');
  eq((d.stockMovements || []).filter(m => m.reference === retId).length, 0, 'حركات المرتجع اتشالت');
  const audit = (d.auditLogs || []).find(a => a.action === 'delete_return');
  ok(audit && /قبل:/.test(audit.details) && /الصافي 600/.test(audit.details) && /بعد: محذوف/.test(audit.details), 'تدقيق حذف بقبل/بعد ' + JSON.stringify(audit));
  ok(h.confirms.some(c => c.includes('عميل') && c.includes('600')), 'تأكيد الحذف يسمّي العميل والمبلغ');
}

// ── عميل: البضاعة الراجعة اتباعت تاني ⇒ رفض مسمّى ──
{
  const seed = {
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
    representatives: [], products: [product('p1', 10)], invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [], trialStart: DAY,
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'R0', date: '2026-11-01', seq: 1, createdAt: DAY }],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }
  };
  const h = await mountAppProvider({ initialData: seed }); await h.settle(80);
  await h.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitPrice: 300, total: 1500 }], subtotal: 1500, discount: 0, total: 1500, notes: '', date: '2026-12-02' }, 0);
  await h.settle(80);
  const invId = h.ctx().data.invoices[0].id;
  await h.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'p1', quantity: 2, unitPrice: 300, total: 600 }], total: 600, refundAmount: 0, notes: '', date: '2026-12-03' });
  await h.settle(80);
  const retId = h.ctx().data.returns[0].id;
  // بيع كل المخزون (7) بعد المرتجع — البضاعة الراجعة خرجت.
  eq(await h.ctx().addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'p1', quantity: 7, unitPrice: 300, total: 2100 }], subtotal: 2100, discount: 0, total: 2100, notes: '', date: '2026-12-04' }, 0), true, 'بيع المخزون كله');
  await h.settle(80);
  eq(stock(h.ctx().data), 0, 'مخزون صفر بعد البيع');
  h.alerts.length = 0;
  eq(await h.ctx().deleteReturn(retId), false, 'حذف مرتجع بضاعته اتباعت مرفوض');
  await h.settle(80);
  ok(h.alerts.some(a => /اتباعت تاني|مش كلها موجودة/.test(a)), 'الرفض مسمّى: ' + h.alerts.join(' | '));
  eq(h.ctx().data.returns.length, 1, 'المستند باقٍ بعد الرفض');
  eq(stock(h.ctx().data), 0, 'المخزون ما اتغيّرش بالرفض');
}

// ── عميل: ملغي قديم — إزالة سجل بلا عكس ثانٍ، وكاش محتجز يمنع ──
{
  const base = {
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
    representatives: [], products: [product('p1', 5)], invoices: [], collections: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [], trialStart: DAY,
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R0', date: '2026-11-01', seq: 1, createdAt: DAY }],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }
  };
  const cancelled = { id: 'retOld', customerId: 'c1', customerName: 'عميل', invoiceId: '', items: [{ productId: 'p1', productName: 'p1', quantity: 2, unitPrice: 300, total: 600 }], total: 600, refundAmount: 0, notes: '', date: '2026-11-10', createdAt: DAY, cancelled: true, cancelledAt: '2026-11-12', cancelReason: 'غلط' };
  const h = await mountAppProvider({ initialData: { ...base, returns: [cancelled] } }); await h.settle(80);
  eq(await h.ctx().deleteReturn('retOld'), true, 'حذف سجل ملغي');
  await h.settle(100);
  eq(h.ctx().data.returns.length, 0, 'السجل اتشال');
  eq(stock(h.ctx().data), 5, 'بلا عكس ثانٍ للمخزون'); eq(layerVal(h.ctx().data), 500, 'بلا عكس ثانٍ للطبقات');
  const h2 = await mountAppProvider({ initialData: { ...base, returns: [{ ...cancelled, id: 'retCash', refundAmount: 600, cashNotReturned: 200, notes: '[كاش لم يُرَد: 200.00]' }] } });
  await h2.settle(80);
  eq(await h2.ctx().deleteReturn('retCash'), false, 'ملغي عليه كاش محتجز لا يُحذف');
  ok(h2.alerts.some(a => /كاش لم يُرَد 200/.test(a)), 'رفض الكاش مسمّى بالمبلغ');
  eq(h2.ctx().data.returns.length, 1, 'سجل الكاش باقٍ');
}

// ── مندوب: تعديل FIFO ثم حذف = الأصل حرفيًا ──
const repSeed = () => ({
  customers: [], representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active', createdAt: DAY, updatedAt: DAY }],
  products: [product('p1', 10, 100)], invoices: [], collections: [], returns: [], payments: [],
  stockReceipts: [
    { id: 'R1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: DAY },
    { id: 'R2', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-20', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitCost: 200 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: DAY }
  ],
  inventoryLayers: [
    { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY },
    { id: 'L2', productId: 'p1', quantity: 5, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY }
  ],
  representativeReturns: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  expenses: [], auditLogs: [], trialStart: DAY,
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }
});
const repBalance = (d) => d.stockReceipts.reduce((s, r) => s + r.totalValue, 0)
  - d.representativeReturns.reduce((s, r) => s + r.totalValue, 0)
  - d.payments.reduce((s, p) => s + p.amount, 0);
{
  const h = await mountAppProvider({ initialData: repSeed() }); await h.settle(80);
  const payload = (qty) => ({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'p1', quantity: qty, unitPrice: 0, manualUnitCost: 0 }], totalValue: 0 });
  eq(await h.ctx().addRepresentativeReturn(payload(7)), true, 'مرتجع مندوب 7');
  await h.settle(80);
  let d = h.ctx().data;
  eq(d.representativeReturns[0].totalValue, 900, 'قيمة 7 = 5×100+2×200');
  eq(stock(d), 3, 'مخزون بعد مرتجع المندوب'); eq(layerVal(d), 600, 'طبقات 3×200');
  eq(repBalance(d), 600, 'رصيد مندوب 1500−900');
  const retId = d.representativeReturns[0].id;
  eq(await h.ctx().updateRepresentativeReturn(retId, payload(4)), true, 'تعديل مرتجع المندوب لـ4');
  await h.settle(100);
  d = h.ctx().data;
  eq(d.representativeReturns.length, 1, 'التعديل على نفس المستند');
  eq(d.representativeReturns[0].id, retId, 'نفس المعرّف');
  eq(d.representativeReturns[0].totalValue, 400, 'قيمة 4 = 4×100 FIFO');
  eq(stock(d), 6, 'مخزون بعد التعديل'); eq(layerVal(d), 1100, 'طبقات 1×100+5×200');
  eq(repBalance(d), 1100, 'رصيد مندوب 1500−400');
  const ids = d.inventoryLayers.map(l => l.id);
  eq(new Set(ids).size, ids.length, 'بلا معرّف طبقة مكرر بعد التعديل');
  ok(d.inventoryLayers.every(l => l.productId === 'p1'), 'بلا طبقة يتيمة بعد التعديل');
  const parts = d.representativeReturns[0].items[0].consumedLayers;
  ok(parts.every(p => p.productId === 'p1' && typeof p.seq === 'number'), 'أجزاء التعديل بهوية كاملة');
  const audit = (d.auditLogs || []).find(a => a.action === 'update_representative_return');
  ok(audit && /قبل:/.test(audit.details) && /القيمة 900/.test(audit.details) && /بعد:/.test(audit.details) && /القيمة 400/.test(audit.details), 'تدقيق تعديل مندوب بقبل/بعد');
  // تعديل راجع لـ7 ثم حذف: الأصل حرفيًا
  eq(await h.ctx().updateRepresentativeReturn(retId, payload(7)), true, 'تعديل راجع لـ7');
  await h.settle(100);
  eq(h.ctx().data.representativeReturns[0].totalValue, 900, 'قيمة راجعة 900');
  eq(await h.ctx().deleteRepresentativeReturn(retId), true, 'حذف بعد تعديل');
  await h.settle(150);
  d = h.ctx().data;
  eq(stock(d), 10, 'مخزون رجع 10'); eq(layerVal(d), 1500, 'قيمة طبقات رجعت 1500');
  eq(JSON.stringify(d.inventoryLayers.map(l => [l.id, l.productId, l.quantity, l.unitCost, l.seq]).sort()),
     JSON.stringify([['L1', 'p1', 5, 100, 1], ['L2', 'p1', 5, 200, 2]]), 'الطبقات الأصلية حرفيًا');
  eq(repBalance(d), 1500, 'رصيد مندوب رجع');
}

// ── مندوب: تكلفة يدوية لطبقة مجهولة — تعديل الكمية والتكلفة ──
{
  const seed = repSeed();
  seed.products = [product('p1', 4, 100)];
  seed.stockReceipts = [{ id: 'R1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'p1', quantity: 4, unitCost: 100 }], totalValue: 400, paidAmount: 0, notes: '', createdAt: DAY }];
  seed.inventoryLayers = [{ id: 'LX', productId: 'p1', quantity: 4, unitCost: 100, receiptId: 'unknown-old', date: '2026-11-01', seq: 1, createdAt: DAY }];
  const h = await mountAppProvider({ initialData: seed }); await h.settle(80);
  const payload = (qty, manual) => ({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'p1', quantity: qty, unitPrice: 0, manualUnitCost: manual }], totalValue: 0 });
  eq(await h.ctx().addRepresentativeReturn(payload(2, 0)), false, 'يدوي فارغ لا يحفظ');
  eq(await h.ctx().addRepresentativeReturn(payload(2, 60)), true, 'مرتجع يدوي 2×60');
  await h.settle(80);
  let d = h.ctx().data;
  eq(d.representativeReturns[0].totalValue, 120, 'قيمة يدوية 120'); eq(stock(d), 2, 'مخزون يدوي');
  const retId = d.representativeReturns[0].id;
  eq(await h.ctx().updateRepresentativeReturn(retId, payload(3, 70)), true, 'تعديل يدوي 3×70');
  await h.settle(100);
  d = h.ctx().data;
  eq(d.representativeReturns[0].totalValue, 210, 'قيمة معدّلة 210');
  eq(d.representativeReturns[0].items[0].manualUnitCost, 70, 'التكلفة اليدوية المعدّلة محفوظة');
  eq(stock(d), 1, 'مخزون بعد تعديل يدوي');
  eq(await h.ctx().deleteRepresentativeReturn(retId), true, 'حذف يدوي بعد تعديل');
  await h.settle(150);
  d = h.ctx().data;
  eq(stock(d), 4, 'مخزون يدوي رجع');
  const ids = d.inventoryLayers.map(l => l.id);
  eq(new Set(ids).size, ids.length, 'يدوي بلا معرّف مكرر');
  ok(d.inventoryLayers.every(l => l.productId === 'p1'), 'يدوي بلا طبقة يتيمة');
}

// ── تصدير/استيراد بعد تعديل مندوب وحذف عميل ──
{
  const h = await mountAppProvider({ initialData: repSeed() }); await h.settle(80);
  const payload = (qty) => ({ representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', items: [{ productId: 'p1', productName: 'p1', quantity: qty, unitPrice: 0, manualUnitCost: 0 }], totalValue: 0 });
  await h.ctx().addRepresentativeReturn(payload(7)); await h.settle(80);
  const retId = h.ctx().data.representativeReturns[0].id;
  await h.ctx().updateRepresentativeReturn(retId, payload(4)); await h.settle(100);
  const d = h.ctx().data;
  const { db, work } = loadArchiveModule({ tag: 'guard-1761' });
  const exported = basePayload({
    customers: [], representatives: d.representatives, products: d.products, invoices: [],
    collections: [], returns: [], stockReceipts: d.stockReceipts,
    representativeReturns: d.representativeReturns, inventoryLayers: d.inventoryLayers,
    stockMovements: d.stockMovements, auditLogs: d.auditLogs
  });
  const file = path.join(work, 'after-edit.json');
  fs.writeFileSync(file, JSON.stringify(exported));
  let res = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'استيراد بعد تعديل مندوب ' + JSON.stringify(res).slice(0, 300));
  const out = db.exportJson({ mode: 'full' });
  const file2 = path.join(work, 'roundtrip.json');
  fs.writeFileSync(file2, typeof out === 'string' ? out : JSON.stringify(out));
  res = db.importJsonFromFile(file2, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'دورة تصدير/استيراد بعد التعديل ' + JSON.stringify(res).slice(0, 300));
  const layers = db.liveDatabase().prepare('SELECT id, product_id, quantity, unit_cost FROM inventory_layers ORDER BY id').all();
  eq(JSON.stringify(layers.map(l => [l.id, l.product_id, l.quantity, l.unit_cost])),
     JSON.stringify([['L1', 'p1', 1, 100], ['L2', 'p1', 5, 200]]), 'طبقات بعد الدورة 1×100+5×200');
}

console.log(`guard-1761 returns edit/delete: ${checks} checks passed`);
process.exit(0);
