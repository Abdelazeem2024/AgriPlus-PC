/**
 * المرحلة 2 — D (مسار التطبيق): مرتجعات متتالية لفاتورة واحدة تجمع إجماليها بالضبط.
 *
 * يمرّ على addInvoice/addReturn الحقيقيين لا على الدالة وحدها: فاتورة بثلاثة سطور وخصم 1.00،
 * ثم مرتجع لكل سطر — مجموع ما يردّه المحل 299.00 لا 298.99 ولا 299.01.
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
  unit: 'عبوة', purchasePrice: 50, salePrice: 100, minStock: 0, currentStock: 100, category: 'insecticide',
  notes: '', createdAt: DAY, updatedAt: DAY
});
const initialData = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  representatives: [], products: [product('p1'), product('p2'), product('p3')],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
};

console.log('\n=== D: مرتجعات فاتورة واحدة ===\n');

await test('ثلاثة سطور بمئة وخصم 1.00: مجموع المرتجعات 299.00', async () => {
  const h = await mountAppProvider({ initialData });
  const items = ['p1', 'p2', 'p3'].map(id => ({ productId: id, productName: 'صنف ' + id, quantity: 1, unitPrice: 100, total: 100 }));
  const invOk = await h.ctx().addInvoice({
    customerId: 'c1', customerName: 'عميل', date: DAY, items, subtotal: 300, discount: 1, total: 299,
    paidAmount: 0, paymentType: 'credit', status: 'unpaid', notes: ''
  }, 0);
  await h.settle(40);
  assert.equal(invOk, true, 'لم تُضف الفاتورة: ' + JSON.stringify(h.alerts));
  const invoice = h.ctx().data.invoices[0];
  assert.equal(Number(invoice.total), 299, 'إجمالي الفاتورة ' + invoice.total);

  let sumPi = 0;
  for (const it of items) {
    const ok = await h.ctx().addReturn({
      invoiceId: invoice.id, customerId: 'c1', customerName: 'عميل', date: DAY, notes: '',
      items: [{ productId: it.productId, productName: it.productName, quantity: 1, unitPrice: 100, total: 100 }],
      refundAmount: 0
    });
    await h.settle(40);
    assert.equal(ok, true, 'لم يُضف المرتجع: ' + JSON.stringify(h.alerts));
    sumPi += Math.round(Number(h.ctx().data.returns[h.ctx().data.returns.length - 1].total) * 100);
  }
  assert.equal(sumPi, 29900, 'مجموع المرتجعات ' + (sumPi / 100) + ' لا 299.00');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
