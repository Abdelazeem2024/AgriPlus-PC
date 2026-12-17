/**
 * AGP-010 (PC-048) — «التاريخ المستقبلي يمّر بلا تأكيد، وغياب التاريخ أصلاً يمّر ويُختم بيوم الحفظ».
 *
 * المقاس على الستور الحقيقي (نفس ما الشاشة بتنادي عليه):
 *  ١) فاتورة بتاريخ مستقبلي ورفض المستخدم للتأكيد ⇒ **مفيش حفظ**.
 *  ٢) فاتورة بتاريخ مستقبلي وقبول التأكيد ⇒ بتتحفظ بالتاريخ اللي المستخدم أكّده (مش بيوم الحفظ).
 *  ٣) فاتورة بلا تاريخ ⇒ **مفيش حفظ**، ورسالة بتقول إن التاريخ مطلوب (مفيش ختم صامت بيوم الحفظ).
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const today = new Date().toLocaleDateString('en-CA');
const future = (() => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toLocaleDateString('en-CA'); })();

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

const { ctx, settle, saveCalls, alerts, api, env } = await mountAppProvider({ initialData });
const store = ctx();
const invoiceCount = () => (saveCalls[saveCalls.length - 1]?.invoices || []).length;

const make = (date) => ({
  customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }],
  subtotal: 100, discount: 0, total: 100, notes: '', date
});

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

await test('تاريخ مستقبلي + رفض التأكيد ⇒ مفيش حفظ', async () => {
  const before = invoiceCount();
  env.win.electronAPI.showConfirmSync = () => false;
  alerts.length = 0;
  const ok = await store.addInvoice(make(future), 0);
  await settle(120);
  assert.equal(ok, false, 'الفاتورة اتحفظت بتاريخ مستقبلي بلا تأكيد');
  assert.equal(invoiceCount(), before, 'عدد الفواتير اتغيّر');
});

await test('تاريخ مستقبلي + قبول التأكيد ⇒ بتتحفظ بالتاريخ المؤكَّد', async () => {
  env.win.electronAPI.showConfirmSync = () => true;
  alerts.length = 0;
  const ok = await store.addInvoice(make(future), 0);
  await settle(150);
  assert.equal(ok, true, 'الفاتورة ما اتحفظتش بعد التأكيد: ' + (alerts.slice(-1)[0] || ''));
  const saved = (saveCalls[saveCalls.length - 1]?.invoices || []).find((i) => i.date === future);
  assert.ok(saved, 'التاريخ المؤكَّد ما اتحفظش كما هو');
});

await test('بلا تاريخ ⇒ مفيش حفظ، ورسالة بتقول إن التاريخ مطلوب', async () => {
  const before = invoiceCount();
  env.win.electronAPI.showConfirmSync = () => true;
  alerts.length = 0;
  const ok = await store.addInvoice(make(''), 0);
  await settle(120);
  assert.equal(ok, false, 'فاتورة بلا تاريخ اتحفظت');
  assert.equal(invoiceCount(), before, 'عدد الفواتير اتغيّر');
  assert.ok(alerts.some((m) => /تاريخ/.test(String(m))), 'مفيش رسالة بتسمّي التاريخ: ' + JSON.stringify(alerts.slice(-2)));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
process.exit(failed === 0 ? 0 : 1);
