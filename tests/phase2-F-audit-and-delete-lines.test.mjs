/**
 * المرحلة 2 — F (د3): سطر التدقيق يقول قبل/بعد، وسطر الحذف يقول المبلغ ومعرّف العميل.
 *
 * العيب المقيس: كان التدقيق يقول «تعديل عميل» بلا الرقمين، والحذف بلا مبلغ ولا معرّف، فلا يعرف
 * المحل ماذا تغيّر ولا على من. القاعدة: كل سطر يحمل الرقمين، وكل حذف يحمل قيمته وصاحبه.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const initialData = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 100, createdAt: DAY, updatedAt: DAY }],
  representatives: [], products: [], invoices: [], collections: [
    { id: 'col1', customerId: 'c1', customerName: 'عميل', amount: 150.5, date: DAY, notes: '', createdAt: DAY }
  ], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
};
const lastAudit = (h) => {
  const payload = h.saveCalls[h.saveCalls.length - 1] || {};
  return (payload.auditLogs || [])[0] || null;
};

console.log('\n=== F: سطور التدقيق والحذف ===\n');

await test('تعديل رصيد افتتاحي 100 ← 250: السطر يحمل الرقمين', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().updateCustomer('c1', { openingBalance: 250 });
  await h.settle(40);
  assert.equal(ok, true, 'لم يُقبل التعديل: ' + JSON.stringify(h.alerts));
  const audit = lastAudit(h);
  assert.ok(audit, 'لا سطر تدقيق');
  const details = String(audit.details || '');
  assert.ok(details.includes('100'), 'السطر بلا الرقم القديم: ' + details);
  assert.ok(details.includes('250'), 'السطر بلا الرقم الجديد: ' + details);
});

await test('حذف تحصيل 150.50: السطر يحمل المبلغ ومعرّف العميل', async () => {
  const h = await mountAppProvider({ initialData });
  await h.ctx().deleteCollection('col1');
  await h.settle(80);
  const audit = lastAudit(h) || (h.saveCalls.flatMap(p => p.auditLogs || [])[0] || null);
  assert.ok(audit, 'لا سطر تدقيق للحذف');
  const details = String(audit.details || '');
  assert.ok(details.includes('c1'), 'السطر بلا معرّف العميل: ' + details);
  assert.ok(/150\.5/.test(details), 'السطر بلا المبلغ: ' + details);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
