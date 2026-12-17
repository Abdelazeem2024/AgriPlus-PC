/**
 * AGP-059 (PC-099 · G-05 · R-091/P-029) — «إعادة تسمية عميل/مندوب/صنف لا تنعكس على المستندات».
 *
 * المستندات بتحفظ **اسم** الجهة جوّاها (denormalized) عشان الورقة تفضل زي ما كانت. العيب: تغيير
 * الاسم في الجدول الأب كان بيسيب المستندات بالاسم القديم — الورقة المطبوعة والكشف يتكلموا باسم
 * مش موجود في البرنامج.
 *
 * الحارس بيمشي على مسار المنتج: `updateCustomer` / `updateRepresentative` / `updateProduct` من
 * الستور الحقيقي، وبعدها بيقرا المستندات المحفوظة (مش الاسم في الجدول).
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
const initialData = {
  customers: [{ id: 'c1', name: 'مزارع قديم', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [{ id: 'r1', name: 'مندوب قديم', phone: '', region: '', notes: '', balance: 0, createdAt: D, updatedAt: D }],
  products: [{ id: 'p1', name: 'مبيد قديم', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 50, createdAt: D, updatedAt: D }],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع قديم', date: D,
    items: [{ productId: 'p1', productName: 'مبيد قديم', quantity: 1, unitPrice: 300, total: 300 }],
    subtotal: 300, discount: 0, total: 300, paidAmount: 100, status: 'partial', notes: '', createdAt: D
  }],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع قديم', invoiceId: 'i1', invoiceNumber: 'INV-1', amount: 100, date: D, notes: '', method: 'cash', createdAt: D }],
  returns: [{ id: 'ret1', customerId: 'c1', customerName: 'مزارع قديم', invoiceId: 'i1', date: D, items: [{ productId: 'p1', productName: 'مبيد قديم', quantity: 1, unitPrice: 300, total: 300 }], total: 300, type: 'cash', notes: '', createdAt: D }],
  stockReceipts: [{ id: 'sr1', representativeId: 'r1', representativeName: 'مندوب قديم', supplierName: 'مورد', date: D, items: [{ productId: 'p1', productName: 'مبيد قديم', quantity: 5, unitCost: 100, total: 500, unit: 'عبوة' }], totalValue: 500, paidAmount: 0, notes: '', paymentMethod: 'cash', createdAt: D }],
  payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب قديم', amount: 100, date: D, notes: '', method: 'cash', createdAt: D }],
  representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب قديم', date: D, items: [{ productId: 'p1', productName: 'مبيد قديم', quantity: 1, unitPrice: 100, total: 100, unit: 'عبوة' }], totalValue: 100, paidAmount: 0, notes: '', type: 'cash', createdAt: D }],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 50, unitCost: 100, date: D, source: 'opening' }],
  stockMovements: [{ id: 'm1', productId: 'p1', productName: 'مبيد قديم', type: 'in', quantity: 5, reference: 'sr1', date: D, notes: '' }],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, trialStart: D
};
const mounted = await mountAppProvider({ bundlePath, initialData });
await mounted.settle(150);
const data = () => mounted.ctx().data;

await test('تغيير اسم العميل بينعكس على الفاتورة والتحصيل والمرتجع', async () => {
  const ok = await mounted.ctx().updateCustomer('c1', { name: 'مزارع جديد' });
  await mounted.settle(150);
  assert.equal(ok, true, 'التعديل فشل');
  const d = data();
  assert.equal(d.invoices[0].customerName, 'مزارع جديد', 'الفاتورة لسه بالاسم القديم: ' + d.invoices[0].customerName);
  assert.equal(d.collections[0].customerName, 'مزارع جديد', 'التحصيل لسه بالاسم القديم: ' + d.collections[0].customerName);
  assert.equal(d.returns[0].customerName, 'مزارع جديد', 'المرتجع لسه بالاسم القديم: ' + d.returns[0].customerName);
});

await test('تغيير اسم المندوب بينعكس على الاستلام والدفعة ومرتجع المندوب', async () => {
  const ok = await mounted.ctx().updateRepresentative('r1', { name: 'مندوب جديد' });
  await mounted.settle(150);
  assert.equal(ok, true, 'التعديل فشل');
  const d = data();
  assert.equal(d.stockReceipts[0].representativeName, 'مندوب جديد', 'الاستلام لسه بالاسم القديم: ' + d.stockReceipts[0].representativeName);
  assert.equal(d.payments[0].representativeName, 'مندوب جديد', 'الدفعة لسه بالاسم القديم: ' + d.payments[0].representativeName);
  assert.equal(d.representativeReturns[0].representativeName, 'مندوب جديد', 'مرتجع المندوب لسه بالاسم القديم: ' + d.representativeReturns[0].representativeName);
});

await test('تغيير اسم الصنف بينعكس على سطور الفاتورة والاستلام وحركة المخزون', async () => {
  const ok = await mounted.ctx().updateProduct('p1', { name: 'مبيد جديد' });
  await mounted.settle(150);
  assert.equal(ok, true, 'التعديل فشل');
  const d = data();
  assert.equal(d.invoices[0].items[0].productName, 'مبيد جديد', 'سطر الفاتورة لسه بالاسم القديم: ' + d.invoices[0].items[0].productName);
  assert.equal(d.stockReceipts[0].items[0].productName, 'مبيد جديد', 'سطر الاستلام لسه بالاسم القديم: ' + d.stockReceipts[0].items[0].productName);
  assert.equal(d.stockMovements[0].productName, 'مبيد جديد', 'حركة المخزون لسه بالاسم القديم: ' + d.stockMovements[0].productName);
});

await test('الجدول الأب نفسه اتغيّر (مش الاسم في المستند بس)', () => {
  const d = data();
  assert.equal(d.customers[0].name, 'مزارع جديد', 'العميل ما اتغيّرش');
  assert.equal(d.representatives[0].name, 'مندوب جديد', 'المندوب ما اتغيّرش');
  assert.equal(d.products[0].name, 'مبيد جديد', 'الصنف ما اتغيّرش');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
