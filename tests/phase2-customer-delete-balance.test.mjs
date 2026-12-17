/**
 * المرحلة 2 — ص9: حذف عميل.
 *
 * قرار المالك (10 ديسمبر): عميل عليه رصيد افتتاحي غير صفري ما يتاحش حذفه — الحذف بيشيل فلوس من كل
 * الصفحات ويسيب سطر تدقيق نصي وحده. الرفض بيسمّي المبلغ وبيدّي طريقتين للخروج. والعميل اللي رصيده
 * صفر بيتحذف عادي، وسطر حذفه بيحمل رصيده صراحةً (صفر) زي ما بيحمل حذف التحصيل مبلغه.
 *
 * (كان الاختبار ده بيطلب حذف عميل رصيده 250 — السلوك القديم اللي اتغيّر بقرار المالك، فبقى بيقيس
 * الرفض بدل الحذف. سطر «الرصيد عند الحذف» لسه مقيس، على الحالة اللي الحذف فيها مسموح.)
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const customer = (id, openingBalance) => ({ id, name: `عميل ${id}`, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance, createdAt: DAY, updatedAt: DAY });
const initialData = {
  customers: [customer('c1', 250), customer('c2', 0)],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
};
const lastAudit = (h) => {
  const payload = h.saveCalls[h.saveCalls.length - 1] || {};
  return (payload.auditLogs || [])[0] || null;
};

console.log('\n=== ص9: حذف عميل — رفض اللي عليه رصيد، وسطر الرصيد للباقي ===\n');

await test('ص9.1 عميل رصيده 250: الحذف مرفوض والعميل باقٍ في القائمة', async () => {
  const h = await mountAppProvider({ initialData });
  const result = await h.ctx().deleteCustomer('c1');
  await h.settle(80);
  assert.equal(result, false, 'الحذف رجع نجاح لعميل عليه رصيد');
  assert.equal(h.ctx().data.customers.some(c => c.id === 'c1'), true, 'العميل اتحذف رغم الرصيد');
});

await test('ص9.2 عميل رصيده صفر: الحذف مسموح، والسطر يقول 0 صراحةً ويحمل المعرّف والاسم', async () => {
  const h = await mountAppProvider({ initialData });
  const result = await h.ctx().deleteCustomer('c2');
  await h.settle(80);
  assert.equal(result, true, 'حذف عميل رصيده صفر اترفض');
  const audit = lastAudit(h);
  assert.ok(audit, 'لا سطر تدقيق للحذف');
  const details = String(audit.details || '');
  assert.ok(details.includes('c2'), 'السطر بلا معرّف العميل: ' + details);
  assert.ok(/الرصيد عند الحذف: 0/.test(details), 'السطر بلا رصيد صريح: ' + details);
  assert.ok(details.includes('عميل c2'), 'السطر بلا اسم العميل: ' + details);
});

await test('ص9.3 العميل صفر الرصيد يُحذف فعلاً والقائمة تخلو منه', async () => {
  const h = await mountAppProvider({ initialData });
  await h.ctx().deleteCustomer('c2');
  await h.settle(80);
  assert.equal(h.ctx().data.customers.some(c => c.id === 'c2'), false, 'العميل ما زال في القائمة');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
