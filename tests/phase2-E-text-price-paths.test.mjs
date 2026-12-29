/**
 * المرحلة 2 — E/D3c: سعر الوحدة رقم لا نص في البنود.
 *
 * العيب المقيس: «150.50» كانت تُخزَّن نصاً في بنود الفاتورة (إنشاءً وتعديلاً) ومرتجع المندوب،
 * فتقرأ التقارير نصاً مكان رقم. القاعدة: البند يُخزَّن رقماً في كل مسار.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const product = (id) => ({
  id, name: 'صنف ' + id, tradeName: '', activeIngredient: '', concentration: '', company: 'شركة',
  unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 50, category: 'insecticide',
  notes: '', createdAt: DAY, updatedAt: DAY
});
const initialData = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: DAY, updatedAt: DAY }],
  products: [product('p1')], invoices: [], collections: [], returns: [], stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 50, unitCost: 60 }], totalValue: 3000, paidAmount: 0, date: DAY, notes: '', createdAt: DAY }],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
};

console.log('\n=== D3c: سعر الوحدة رقم في البنود ===\n');

await test('إنشاء فاتورة بسعر «150.50» نصاً: يُخزَّن 150.5 رقماً', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().addInvoice({
    customerId: 'c1', customerName: 'عميل', date: DAY,
    items: [{ productId: 'p1', productName: 'صنف p1', quantity: 2, unitPrice: '150.50', total: 301 }],
    subtotal: 301, discount: 0, total: 301, paidAmount: 0, paymentType: 'cash', status: 'paid', notes: ''
  }, 0);
  await h.settle(40);
  assert.equal(ok, true, 'لم تُضف الفاتورة: ' + JSON.stringify(h.alerts));
  const item = h.ctx().data.invoices[0].items[0];
  assert.equal(typeof item.unitPrice, 'number', 'سعر الوحدة نص: ' + JSON.stringify(item));
  assert.equal(item.unitPrice, 150.5);
  assert.equal(item.total, 301, 'الإجمالي ' + item.total);
});

await test('تعديل فاتورة بسعر نصي: يُخزَّن رقماً', async () => {
  const h = await mountAppProvider({ initialData });
  await h.ctx().addInvoice({
    customerId: 'c1', customerName: 'عميل', date: DAY,
    items: [{ productId: 'p1', productName: 'صنف p1', quantity: 1, unitPrice: 150, total: 150 }],
    subtotal: 150, discount: 0, total: 150, paidAmount: 0, paymentType: 'cash', status: 'paid', notes: ''
  }, 0);
  await h.settle(40);
  const inv = h.ctx().data.invoices[0];
  const ok = await h.ctx().updateInvoice(inv.id, {
    items: [{ productId: 'p1', productName: 'صنف p1', quantity: 3, unitPrice: '150.50', total: 451.5 }]
  });
  await h.settle(40);
  assert.equal(ok, true, 'لم يُقبل التعديل: ' + JSON.stringify(h.alerts));
  const item = h.ctx().data.invoices[0].items[0];
  assert.equal(typeof item.unitPrice, 'number', 'سعر الوحدة نص بعد التعديل: ' + JSON.stringify(item));
  assert.equal(item.unitPrice, 150.5);
});

// PC-014: سطر مرتجع المندوب بيتسعّر من طبقة المخزون. اللي بنقيسه هنا: السعر المخزَّن رقم
// (مش نص زي «150.50») والإجمالي مشتق — حتى لو الشاشة بعتت السعر نصاً.
await test('مرتجع مندوب بسعر نصي: يُخزَّن رقماً من الطبقة والإجمالي مشتق', async () => {
  const withLayer = { ...initialData, inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 150.5, receiptId: 'rc1', date: DAY, seq: 0 }] };
  const h = await mountAppProvider({ initialData: withLayer });
  const ok = await h.ctx().addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', paidAmount: 0,
    items: [{ productId: 'p1', productName: 'صنف p1', quantity: 2, unitPrice: '150.50', total: 301 }]
  });
  await h.settle(40);
  assert.equal(ok, true, 'لم يُضف مرتجع المندوب: ' + JSON.stringify(h.alerts));
  const item = h.ctx().data.representativeReturns[0].items[0];
  assert.equal(typeof item.unitPrice, 'number', 'سعر الوحدة نص: ' + JSON.stringify(item));
  assert.equal(item.unitPrice, 150.5);
  assert.equal(h.ctx().data.representativeReturns[0].totalValue, 301);
});

await test('تعديل الصنف بسعر نصي: يُخزَّن معدَّلاً رقماً', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().updateProduct('p1', { purchasePrice: '150.50', salePrice: '200.0005' });
  await h.settle(40);
  assert.equal(ok, true, 'لم يُقبل تعديل الصنف: ' + JSON.stringify(h.alerts));
  const prod = h.ctx().data.products[0];
  assert.equal(typeof prod.purchasePrice, 'number', 'سعر الشراء نص: ' + JSON.stringify(prod.purchasePrice));
  assert.equal(prod.purchasePrice, 150.5);
  assert.equal(prod.salePrice, 200.0005, 'المعدَّل الرباعي ' + prod.salePrice);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
