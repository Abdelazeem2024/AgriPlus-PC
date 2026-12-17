/**
 * AGP-063 (A-NEW-4 · R-114) — «خانة ربط التحصيل تعرض كل فواتير العميل بلا تمييز، فيمكن ربطه
 * بفاتورة مسددة».
 *
 * الشاشة بتعرض الفواتير اللي عليها متبقي بس (`Collections.tsx`)، لكن الستور كان بيقبل ربط **أي**
 * فاتورة للعميل — والمسار غير الشاشي (المزامنة) بيوصل للستور مباشرة. النتيجة: تحصيل جديد يتربط
 * بفاتورة مسددة ⇒ الفاتورة تعتبر مدفوعة مرتين والرصيد يقلّ بالزيادة.
 *
 * الحارس بيمشي على الستور الحقيقي: `addCollection` بتحصيل مربوط بفاتورة مسددة، وبفاتورة عليها متبقي.
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

const D = '2026-12-01';
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const bundlePath = await buildAppContextBundle();
const customer = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D };
const invoice = (id, number, total, paid) => ({
  id, number, customerId: 'c1', customerName: 'مزارع', date: D,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: total, total }],
  subtotal: total, discount: 0, total, paidAmount: paid, status: paid >= total ? 'paid' : 'partial', notes: '', createdAt: D
});

const initialData = (collections) => ({
  customers: [customer],
  representatives: [], products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 50, createdAt: D, updatedAt: D }],
  // i1 مسددة بالكامل (٣٠٠ مدفوعة ٣٠٠) · i2 عليها متبقي (٥٠٠ مدفوعة ١٠٠)
  invoices: [invoice('i1', 'INV-1', 300, 300), invoice('i2', 'INV-2', 500, 100)],
  collections, returns: [], stockReceipts: [], payments: [], stockMovements: [], inventoryLayers: [],
  representativeReturns: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, trialStart: D
});

// الفاتورة «مسددة» بتتحدد من **التحصيلات** المرتبطة بيها (مصدر الحقيقة)، مش من paidAmount في
// صف الفاتورة. فالتجهيز بيحط تحصيل ٣٠٠ على i1 (مسددة) وتحصيل ١٠٠ على i2 (متبقي ٤٠٠).
const seed = [
  { id: 'col-i1', customerId: 'c1', customerName: 'مزارع', invoiceId: 'i1', invoiceNumber: 'INV-1', amount: 300, date: D, notes: '', method: 'cash', createdAt: D },
  { id: 'col-i2', customerId: 'c1', customerName: 'مزارع', invoiceId: 'i2', invoiceNumber: 'INV-2', amount: 100, date: D, notes: '', method: 'cash', createdAt: D }
];
const mount = async () => {
  const h = await mountAppProvider({ bundlePath, initialData: initialData(seed.map((c) => ({ ...c }))) });
  await h.settle(150);
  return h;
};

await test('تحصيل مربوط بفاتورة مسددة بالكامل ⇒ مرفوض برسالة بتسمّي الفاتورة', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ customerId: 'c1', customerName: 'مزارع', invoiceId: 'i1', invoiceNumber: 'INV-1', amount: 100, date: D, notes: '', method: 'cash' }, { overpayConfirmed: true });
  await h.settle(150);
  assert.equal(ok, false, 'تحصيل اتربط بفاتورة مسددة واتحفظ');
  assert.equal((h.ctx().data.collections || []).length, 2, 'عدد التحصيلات اتغيّر (المفروض ٢ المسجلين بس)');
  const said = h.alerts.join(' | ');
  assert.match(said, /INV-1/, 'الرسالة ما سمّتش الفاتورة: ' + said);
  assert.match(said, /مسددة/, 'الرسالة ما قالتش إنها مسددة: ' + said);
});

await test('تحصيل مربوط بفاتورة عليها متبقي ⇒ بيتحفظ عادي', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ customerId: 'c1', customerName: 'مزارع', invoiceId: 'i2', invoiceNumber: 'INV-2', amount: 100, date: D, notes: '', method: 'cash' }, { overpayConfirmed: true });
  await h.settle(150);
  assert.equal(ok, true, 'تحصيل على فاتورة عليها متبقي اترفض: ' + h.alerts.join(' | '));
  const saved = (h.ctx().data.collections || []).find((c) => c.amount === 100 && c.invoiceId === 'i2');
  assert.ok(saved, 'التحصيل الجديد مش مربوط بالفاتورة: ' + JSON.stringify((h.ctx().data.collections || []).map(c => [c.amount, c.invoiceId])));
});

await test('تحصيل بدون ربط (دفعة على الحساب) لسه بيمشي', async () => {
  const h = await mount();
  const ok = await h.ctx().addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 50, date: D, notes: '', method: 'cash' }, { overpayConfirmed: true });
  await h.settle(150);
  assert.equal(ok, true, 'الدفعة على الحساب اترفضت: ' + h.alerts.join(' | '));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
