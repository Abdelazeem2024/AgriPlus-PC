/**
 * المرحلة 2 — البند 2: الحقل الفارغ في النموذج غير صالح، ولا يصبح صفراً.
 *
 * العيب المقيس عند المراجع: الشاشة تحوّل الفراغ إلى 0 قبل الحفظ، فيُكتب رصيد افتتاحي 0 أو سعر 0
 * بلا أن يكتبه العامل. القاعدة: الفراغ يُرفض ويُطلب من المحل كتابة 0 بنفسه.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const baseCustomer = { name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active' };
const baseProduct = { name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', minStock: 0, category: 'insecticide', notes: '' };

console.log('\n=== البند 2: الفراغ ليس صفراً ===\n');

await test('عميل برصيد افتتاحي فارغ: يُرفض، ولا يُكتب صف ولا صفر', async () => {
  const h = await mountAppProvider();
  const ok = await h.ctx().addCustomer({ ...baseCustomer, openingBalance: '' });
  await h.settle(30);
  assert.equal(ok, false, 'قُبل عميل برصيد فارغ');
  assert.equal(h.ctx().data.customers.length, 0, 'أُضيف عميل بالرصيد الفارغ');
  assert.ok(h.alerts.some(m => m.includes('الفراغ')), 'لا رسالة تشرح الفراغ: ' + JSON.stringify(h.alerts));
  assert.equal(h.saveCalls.length, 0, 'حُفظ شيء رغم الرفض');
});

await test('عميل برصيد «0» مكتوب: يُقبل ويُكتب صفراً', async () => {
  const h = await mountAppProvider();
  const ok = await h.ctx().addCustomer({ ...baseCustomer, openingBalance: '0' });
  await h.settle(30);
  assert.equal(ok, true, 'رُفض الصفر المكتوب: ' + JSON.stringify(h.alerts));
  assert.equal(Number(h.ctx().data.customers[0].openingBalance), 0);
});

await test('تعديل عميل بمسح الرصيد: يُرفض ولا يُصفَّر الرصيد المخزَّن', async () => {
  const h = await mountAppProvider();
  const add = await h.ctx().addCustomer({ ...baseCustomer, openingBalance: '250' });
  await h.settle(30);
  assert.equal(add, true, 'لم يُضف العميل الأساسي');
  const id = h.ctx().data.customers[0].id;
  const ok = await h.ctx().updateCustomer(id, { openingBalance: '' });
  await h.settle(30);
  assert.equal(ok, false, 'قُبل التعديل بالرصيد الفارغ');
  assert.equal(Number(h.ctx().data.customers[0].openingBalance), 250, 'تغيّر الرصيد المخزَّن');
});

await test('صنف بسعر بيع فارغ: يُرفض؛ وبسعر 0 مكتوب: يُقبل', async () => {
  const h = await mountAppProvider();
  const bad = await h.ctx().addProduct({ ...baseProduct, purchasePrice: '100', salePrice: '' });
  await h.settle(30);
  assert.equal(bad, false, 'قُبل صنف بسعر بيع فارغ');
  assert.equal(h.ctx().data.products.length, 0, 'أُضيف صنف بسعر فارغ');
  const good = await h.ctx().addProduct({ ...baseProduct, purchasePrice: '100', salePrice: '0' });
  await h.settle(30);
  assert.equal(good, true, 'رُفض سعر 0 مكتوب: ' + JSON.stringify(h.alerts));
});

await test('تحصيل بمبلغ فارغ: يُرفض ولا يُكتب صفر', async () => {
  const h = await mountAppProvider();
  await h.ctx().addCustomer({ ...baseCustomer, openingBalance: '500' });
  await h.settle(30);
  const cid = h.ctx().data.customers[0].id;
  const before = h.saveCalls.length;
  const ok = await h.ctx().addCollection({ customerId: cid, customerName: 'أحمد', amount: '', date: DAY, notes: '' });
  await h.settle(30);
  assert.equal(ok, false, 'قُبل تحصيل بمبلغ فارغ');
  assert.equal(h.ctx().data.collections.length, 0, 'كُتب تحصيل صفر');
  assert.equal(h.saveCalls.length, before, 'حُفظ رغم الرفض');
});

await test('بند فاتورة بسعر وحدة فارغ: يُرفض ويُسمّى البند', async () => {
  const h = await mountAppProvider();
  await h.ctx().addCustomer({ ...baseCustomer, openingBalance: '0' });
  await h.settle(30);
  const cid = h.ctx().data.customers[0].id;
  const ok = await h.ctx().addInvoice({
    customerId: cid, customerName: 'أحمد', date: DAY, items: [
      { productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: '', total: 0 }
    ], discount: 0, total: 0, paidAmount: 0, paymentType: 'cash', status: 'paid'
  }, 0);
  await h.settle(30);
  assert.equal(ok, false, 'قُبلت فاتورة بسعر بند فارغ');
  assert.equal(h.ctx().data.invoices.length, 0, 'كُتبت فاتورة بسعر فارغ');
  assert.ok(h.alerts.some(m => m.includes('مبيد')), 'الرسالة لا تسمّي البند: ' + JSON.stringify(h.alerts));
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
