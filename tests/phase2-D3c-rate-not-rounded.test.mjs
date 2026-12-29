/**
 * المرحلة 2 — D3c (انحدار): سعر الوحدة معدَّل بأربع خانات، والإجمالي مشتق منه — رقمياً ونصاً.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const product = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 50, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const initialData = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: DAY, updatedAt: DAY }],
  products: [product], invoices: [], collections: [], returns: [], stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 50, unitCost: 60 }], totalValue: 3000, paidAmount: 0, date: DAY, notes: '', createdAt: DAY }], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
};
const sell = async (h, unitPrice, qty) => h.ctx().addInvoice({
  customerId: 'c1', customerName: 'عميل', date: DAY,
  items: [{ productId: 'p1', productName: 'صنف', quantity: qty, unitPrice, total: 0 }],
  subtotal: 0, discount: 0, total: 0, paidAmount: 0, paymentType: 'cash', status: 'paid', notes: ''
}, 0);

console.log('\n=== D3c: المعدَّل لا يُقرَّب قرشين ===\n');

await test('سعر رقمي 1.005 يُخزَّن 1.005 والإجمالي 1.01', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await sell(h, 1.005, 1);
  await h.settle(40);
  assert.equal(ok, true, JSON.stringify(h.alerts));
  const it = h.ctx().data.invoices[0].items[0];
  assert.equal(it.unitPrice, 1.005, 'السعر ' + it.unitPrice);
  assert.equal(it.total, 1.01, 'الإجمالي ' + it.total);
});

await test('0.3333 × 3: السعر 0.3333 والإجمالي 1.00', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await sell(h, 0.3333, 3);
  await h.settle(40);
  assert.equal(ok, true, JSON.stringify(h.alerts));
  const it = h.ctx().data.invoices[0].items[0];
  assert.equal(it.unitPrice, 0.3333, 'السعر ' + it.unitPrice);
  assert.equal(it.total, 1, 'الإجمالي ' + it.total);
});

await test('سعر نصي «1.005» غامض بقاعدة النص: يُرفض بقراءتيه لا يُقرَّب', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await sell(h, '1.005', 1);
  await h.settle(40);
  assert.equal(ok, false, 'قُبل نص غامض');
  assert.ok(h.alerts.join(' ').includes('1.005'), 'الرسالة لا تذكر النص: ' + JSON.stringify(h.alerts));
});

// PC-014 (قرار ١٤ ديسمبر): سطر مرتجع المندوب بيتسعّر من **طبقة المخزون**، مش من سعر مكتوب
// على الشاشة. الحارس القديم كان بيثبّت السعر المكتوب (1.005) وده يخالف القرار، وكان بيقيس
// صفراً لأن التهيئة مالهاش طبقة. القياس الصحيح: طبقة بتكلفة 1.005 ⇒ السطر 1.005 (بأربع خانات)
// والإجمالي مشتق منها، والسعر المكتوب ما بيغلبش الطبقة.
await test('مرتجع مندوب: السعر من طبقة المخزون بأربع خانات، والسعر المكتوب ما بيغلبش', async () => {
  const withLayer = { ...initialData, inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 1.005, receiptId: 'rc1', date: DAY, seq: 0 }] };
  const h = await mountAppProvider({ initialData: withLayer });
  const ok = await h.ctx().addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', paidAmount: 0,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 999, total: 999 }]
  });
  await h.settle(40);
  assert.equal(ok, true, JSON.stringify(h.alerts));
  const ret = h.ctx().data.representativeReturns[0];
  assert.equal(ret.items[0].unitPrice, 1.005, 'السعر ' + ret.items[0].unitPrice);
  assert.equal(ret.items[0].total, 1.01, 'الإجمالي ' + ret.items[0].total);
  assert.equal(ret.totalValue, 1.01, 'إجمالي المستند ' + ret.totalValue);
});

await test('مرتجع مندوب بلا طبقة: القيمة اليدوية هي السعر، وبلا قيمة لا يُحفظ', async () => {
  const h = await mountAppProvider({ initialData });
  const ok = await h.ctx().addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', paidAmount: 0,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 1.005, manualUnitCost: 1.005, total: 1.01 }]
  });
  await h.settle(40);
  assert.equal(ok, true, 'قيمة يدوية بلا طبقة اترفضت: ' + JSON.stringify(h.alerts));
  const item = h.ctx().data.representativeReturns[0].items[0];
  assert.equal(item.unitPrice, 1.005, 'السعر اليدوي ما اتحفظش كما هو: ' + JSON.stringify(item));
  assert.notEqual(item.costUnknown, true, 'قيمة يدوية معروفة اتوسمت مجهولة');
  const okZero = await h.ctx().addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب', date: DAY, notes: '', paidAmount: 0,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 0, total: 0 }]
  });
  await h.settle(40);
  assert.equal(okZero, false, 'مرتجع مندوب بلا قيمة اتحفظ');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
