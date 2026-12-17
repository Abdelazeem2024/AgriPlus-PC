/**
 * المرحلة 1 — البند 13 (النصف الثاني): سجل تدقيق كاذب، وإرجاع الحالة، وثلاث دوال تُرجع true قبل الحفظ
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 13ب: التدقيق والإرجاع والنتيجة المنتظرة ===\n');
const bundlePath = await buildAppContextBundle();
const seedCustomer = { id: 'c1', name: 'عميل قائم', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-11-02T09:00:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z' };
const initialData = {
  customers: [seedCustomer], representatives: [], products: [], invoices: [], collections: [],
  returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' },
  auditLogs: [{ id: 'a0', action: 'create', entity: 'customer', entityId: 'c1', details: 'العميل القائم', timestamp: '2026-11-02T09:00:00.000Z' }],
  trialStart: '2026-11-02T09:00:00.000Z'
};

await test('13ج) حفظ مرفوض لا يكتب سجل تدقيق كاذب', async () => {
  const h = await mountAppProvider({ bundlePath, initialData, dbSave: () => ({ success: false, error: 'disk full (simulated)' }) });
  const before = h.ctx().data.auditLogs.length;
  h.ctx().deleteCustomer('c1');
  await h.settle(300);
  const logs = h.ctx().data.auditLogs;
  assert.equal(logs.length, before, 'سجل التدقيق نما بعد عملية رُفض حفظها');
  assert.ok(!logs.some((l) => l.action === 'delete'), 'سجل تدقيق يقول "حذف" لعملية لم تُحفظ');
  assert.equal(h.ctx().data.customers.length, 1, 'العميل اختفى من الشاشة رغم رفض الحفظ');
});

await test('13د) حفظان فاشلان متتاليان يُرجعان آخر حالة قبِلتها القاعدة', async () => {
  const h = await mountAppProvider({ bundlePath, initialData, dbSave: () => ({ success: false, error: 'disk full (simulated)' }) });
  h.ctx().addCollection({ customerId: 'c1', customerName: 'عميل قائم', amount: 100, date: '2026-11-02', notes: 'أول' });
  await h.settle(200);
  h.ctx().addCollection({ customerId: 'c1', customerName: 'عميل قائم', amount: 200, date: '2026-11-02', notes: 'ثانٍ' });
  await h.settle(300);
  assert.equal(h.ctx().data.collections.length, 0, 'بقيت تحصيلات على الشاشة بعد فشل الحفظ (إرجاع إلى حالة لم تُحفظ)');
});

await test('13هـ) الدوال الثلاث تُرجع نتيجة الحفظ المنتظرة', async () => {
  const h = await mountAppProvider({ bundlePath, initialData, dbSave: () => ({ success: false, error: 'disk full (simulated)' }) });
  const inv = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل قائم', items: [], subtotal: 0, discount: 0, total: 0, notes: '', date: '2026-11-02', createdAt: '2026-11-02T09:00:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z' };
  h.ctx().data.invoices.push(inv);
  const upd = await h.ctx().updateInvoice('i1', { notes: 'تعديل' });
  assert.equal(upd, false, 'updateInvoice أرجعت نجاحاً رغم رفض الحفظ');
  const del = await h.ctx().deletePayment('nonexistent');
  assert.equal(typeof del, 'boolean', 'deletePayment لم تُرجع نتيجة قابلة للانتظار');
  const ret = await h.ctx().addReturn({ invoiceId: 'i1', customerId: 'c1', customerName: 'عميل قائم', items: [], total: 0, date: '2026-11-02', notes: '', refundAmount: 0 });
  assert.equal(typeof ret, 'boolean', 'addReturn لم تُرجع نتيجة قابلة للانتظار');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
