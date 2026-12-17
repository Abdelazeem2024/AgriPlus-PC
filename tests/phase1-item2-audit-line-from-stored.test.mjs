/**
 * المرحلة 1 — البند 2: سطر التدقيق من القيمة المخزَّنة لا من حساب الشاشة.
 *
 * العيب: الحفظ كان يُرجع { success, keptTables, warnings } فقط، فسطر التدقيق يكتب «المجموع القديم ←
 * ما حسبته الشاشة»، وقد يخزّن الحفظ رقماً آخر (بنود لم تتغيّر، أو خصم، أو صف مجمَّد تالف).
 * الإصلاح: الحفظ يُرجع لكل فاتورة تغيّرت ما خزّنه فعلاً، والشاشة تبني السطر منه.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 2: سطر التدقيق من المخزَّن ===\n');

function invoiceAt(total, subtotal) {
  return {
    id: 'i1', number: 'INV-261209-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
    subtotal, discount: 0, total, notes: '', date: '2026-12-09',
    createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
  };
}

const { db } = loadDbModule({ tag: 'p1i2' });
assert.equal(db.saveAllData(basePayload({ invoices: [invoiceAt(300, 300)] }), { replaceAll: true }).success, true);

await test('2أ) حمولة تقول 999 على بنود لم تتغيّر: السطر يحمل المخزَّن لا المُرسَل', () => {
  const res = db.saveAllData(basePayload({ invoices: [invoiceAt(999, 999)] }), { replaceAll: true });
  assert.equal(res.success, true, 'الحفظ فشل: ' + res.error);
  assert.ok(Array.isArray(res.changedInvoices), 'الحفظ لا يُرجع الصفوف التي كتبها');
  const entry = res.changedInvoices.find((c) => c.id === 'i1');
  assert.ok(entry, 'الفاتورة غابت عن قائمة ما كُتب');
  assert.equal(entry.storedTotal, 300, 'المجموع المخزَّن ' + entry.storedTotal + ' بدل 300');
  assert.equal(entry.differsFromPayload, true, 'الحفظ لم يلاحظ أن المُرسَل يخالف المخزَّن');
  const stored = db.loadAllData().invoices.find((i) => i.id === 'i1');
  assert.equal(Number(stored.total), 300, 'القاعدة خزّنت 999 بدل 300');
});

await test('2ب) تعديل خصم فقط: السطر يحمل زوج المخزَّن (المجموع الفرعي والخصم)', () => {
  const payload = basePayload({ invoices: [invoiceAt(999, 999)] });
  payload.invoices[0].discount = 50;
  payload.invoices[0].total = 999;
  const res = db.saveAllData(payload, { replaceAll: true });
  assert.equal(res.success, true, 'الحفظ فشل: ' + res.error);
  const entry = res.changedInvoices.find((c) => c.id === 'i1');
  assert.ok(entry, 'تعديل الخصم لم يظهر في ما كُتب');
  assert.equal(entry.storedSubtotal, 300, 'المجموع الفرعي المخزَّن ' + entry.storedSubtotal);
  assert.equal(entry.storedDiscount, 50, 'الخصم المخزَّن ' + entry.storedDiscount);
  assert.equal(entry.storedTotal, 250, 'المجموع المخزَّن ' + entry.storedTotal + ' بدل 250');
  assert.equal(entry.differsFromPayload, true, 'المُرسَل 999 والمخزَّن 250 ولم يُلاحظ الفرق');
});

await test('2ج) فاتورة لم تتغيّر لا تظهر في ما كُتب (ولا يُعاد كتابتها)', () => {
  const same = db.loadAllData().invoices.find((i) => i.id === 'i1');
  const payload = basePayload({ invoices: [{
    id: same.id, number: same.number, customerId: same.customerId, customerName: same.customerName,
    items: same.items, subtotal: same.subtotal, discount: same.discount, total: same.total,
    notes: same.notes, date: same.date, createdAt: same.createdAt, updatedAt: same.updatedAt
  }] });
  const res = db.saveAllData(payload, { replaceAll: true });
  assert.equal(res.success, true, 'الحفظ فشل: ' + res.error);
  const entry = (res.changedInvoices || []).find((c) => c.id === 'i1');
  assert.equal(entry, undefined, 'فاتورة لم تتغيّر ظهرت في ما كُتب: ' + JSON.stringify(entry));
});

await test('2د) حفظ مرفوض لا يكتب سطر تدقيق، ولا يُرجع صفوفاً', async () => {
  const bundlePath = await buildAppContextBundle();
  const seed = {
    id: 'i1', number: 'INV-261209-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
    subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-09',
    createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
  };
  const h = await mountAppProvider({
    bundlePath,
    initialData: {
      customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z' }],
      representatives: [], products: [], invoices: [seed], collections: [], returns: [], stockReceipts: [],
      inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
      license: { activated: false, type: 'trial', machineId: '' },
      auditLogs: [], trialStart: '2026-12-09T09:00:00.000Z'
    },
    dbSave: () => ({ success: false, error: 'قاعدة البيانات رفضت الصف' })
  });
  const before = h.ctx().data.auditLogs.length;
  const ok = await h.ctx().updateInvoice('i1', { notes: 'ملاحظة' });
  await h.settle(300);
  assert.equal(ok, false, 'تعديل فاتورة رُفض حفظه أُعلن نجاحاً');
  assert.equal(h.ctx().data.auditLogs.length, before, 'سطر تدقيق كُتب لحفظ مرفوض');
});

await test('2هـ) الشاشة تكتب في السطر ما أرجعه الحفظ، لا حسابها', async () => {
  const bundlePath = await buildAppContextBundle();
  const seed = {
    id: 'i1', number: 'INV-261209-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
    subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-09',
    createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
  };
  // القاعدة تخزّن 240 وتقول ذلك؛ الشاشة حسبت 250 من الخصم الذي أرسلته — رقمان مختلفان.
  const h = await mountAppProvider({
    bundlePath,
    initialData: {
      customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z' }],
      representatives: [], products: [], invoices: [seed], collections: [], returns: [], stockReceipts: [],
      inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
      license: { activated: false, type: 'trial', machineId: '' },
      auditLogs: [], trialStart: '2026-12-09T09:00:00.000Z'
    },
    dbSave: () => ({
      success: true,
      changedInvoices: [{ id: 'i1', number: 'INV-261209-0001', storedTotal: 240, storedSubtotal: 300, storedDiscount: 50, differsFromPayload: true }]
    })
  });
  const ok = await h.ctx().updateInvoice('i1', { discount: 50, total: 300 });
  await h.settle(400);
  assert.equal(ok, true, 'التعديل لم يُقبل');
  const audit = h.ctx().data.auditLogs.find((l) => l.action === 'update' && l.entity === 'invoice');
  assert.ok(audit, 'لا سطر تدقيق للتعديل');
  assert.match(String(audit.details), /← 240/, 'السطر يحمل حساب الشاشة لا المخزَّن: ' + audit.details);
  assert.doesNotMatch(String(audit.details), /← 250/, 'السطر يقول 250 (حساب الشاشة) والقاعدة خزّنت 240: ' + audit.details);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
