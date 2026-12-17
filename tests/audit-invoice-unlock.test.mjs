/**
 * فتح الفاتورة بعد إلغاء مرتجعها — **معاد كتابته على المسار الحالي** (كان بينادي `cancelReturn`
 * اللي اتشال؛ البديل `updateReturn` بحالة `cancelled` + السبب + التاريخ).
 *
 * القاعدة: مرتجع **ساري** بيقفل الفاتورة (مفيش تعديل ولا حذف). بعد إلغاء المرتجع الفاتورة ترجع
 * تتعدّل وتتمسح. الحارس بيمشي على الستور الحقيقي (هارنس `app-context-harness`) وبينادي نفس
 * الدوال اللي الشاشة بتنادي عليها، وبيقرا آخر حفظ وصل (`saveCalls`) مش حالة داخلية.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const today = new Date().toLocaleDateString('en-CA');
const initialData = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: today, updatedAt: today }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 50, createdAt: today, updatedAt: today }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: new Date().toISOString()
};

const { ctx, settle, saveCalls, alerts } = await mountAppProvider({ initialData });
const api = ctx();
const lastData = () => saveCalls[saveCalls.length - 1] || initialData;
const invoiceById = (id) => (lastData().invoices || []).find((i) => i.id === id);

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const makeInvoice = async () => {
  const before = new Set((lastData().invoices || []).map((i) => i.id));
  await api.addInvoice({
    customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 100, total: 200 }],
    subtotal: 200, discount: 0, total: 200, notes: '', date: today
  }, 0);
  await settle(80);
  const inv = (lastData().invoices || []).find((i) => !before.has(i.id));
  assert.ok(inv, 'الفاتورة ما اتحفظتش');
  return inv;
};
const addReturnOn = async (invId) => {
  await api.addReturn({
    customerId: 'c1', customerName: 'عميل', invoiceId: invId,
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }],
    total: 100, refundAmount: 0, notes: '', date: today
  });
  await settle(80);
  return (lastData().returns || []).find((r) => r.invoiceId === invId);
};
const cancelReturn = async (ret) => {
  const body = Object.fromEntries(Object.entries(ret).filter(([k]) => !['id', 'createdAt', 'totalCost'].includes(k)));
  const ok = await api.updateReturn(ret.id, { ...body, cancelled: true, cancelReason: 'إلغاء لفتح الفاتورة', cancelledAt: today });
  await settle(100);
  return ok;
};

let inv = await makeInvoice();
const liveRet = await addReturnOn(inv.id);
assert.ok(liveRet, 'المرتجع ما اتحفظش');

await test('مرتجع ساري ⇒ تعديل الفاتورة مرفوض', async () => {
  alerts.length = 0;
  const edit = await api.updateInvoice(inv.id, {
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }],
    subtotal: 100, discount: 0, total: 100
  }, { items: [] });
  await settle(80);
  assert.equal(edit, false, 'الفاتورة اتعدّلت وفيها مرتجع ساري');
});

await test('مرتجع ساري ⇒ حذف الفاتورة مرفوض (الفاتورة لسه موجودة)', async () => {
  alerts.length = 0;
  await api.deleteInvoice(inv.id);
  await settle(100);
  assert.ok(invoiceById(inv.id), 'الفاتورة اتمسحت وفيها مرتجع ساري');
});

await test('بعد إلغاء المرتجع ⇒ الفاتورة ترجع تتعدّل والملاحظات تتكتب', async () => {
  const ok = await cancelReturn(liveRet);
  assert.equal(ok, true, 'إلغاء المرتجع فشل');
  alerts.length = 0;
  const edit = await api.updateInvoice(inv.id, {
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }],
    subtotal: 100, discount: 0, total: 100, notes: 'تعديل بعد الإلغاء'
  }, { items: [] });
  await settle(100);
  assert.equal(edit, true, 'التعديل اترفض بعد الإلغاء: ' + (alerts.slice(-1)[0] || ''));
  assert.equal(invoiceById(inv.id)?.notes, 'تعديل بعد الإلغاء', 'التعديل ما اتكتبش');
});

await test('بعد الإلغاء ⇒ حذف الفاتورة بينجح', async () => {
  await api.deleteInvoice(inv.id);
  await settle(120);
  assert.equal(invoiceById(inv.id), undefined, 'الفاتورة ما اتمسحتش بعد إلغاء المرتجع');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
// هارنس الستور بيسيب مؤقتات/مستمعين — الحارس بيخرج بنفسه بدل ما يعلّق العملية.
process.exit(failed === 0 ? 0 : 1);
