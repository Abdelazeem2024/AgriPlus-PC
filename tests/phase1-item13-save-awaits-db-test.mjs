/**
 * المرحلة 1 — البند 13: «الحفظ لا ينتظر قاعدة البيانات»
 *
 * يثبت هذا الاختبار السلوك الفعلي لـ AppProvider: عملية حفظ مالية (إضافة عميل)
 * يجب ألا تُثبَّت على الشاشة إلا بعد أن تقبل قاعدة البيانات الكتابة، وإن رفضتها
 * تُرجَع الحالة السابقة كاملة ويظهر الخطأ للمحل.
 *
 * قبل الإصلاح: الشاشة تحتفظ بالعميل رغم فشل الكتابة (يفشل هذا الاختبار).
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log('  ✓', name);
    passed++;
  } catch (e) {
    console.log('  ✗', name);
    console.log('     ', e && e.message ? e.message : e);
    failed++;
  }
}

console.log('\n=== البند 13: الحفظ ينتظر قاعدة البيانات ===\n');

const bundlePath = await buildAppContextBundle();

await test('13.1 فشل الكتابة لا يُبقي العميل على الشاشة ويُظهر رسالة الخطأ', async () => {
  const h = await mountAppProvider({
    bundlePath,
    dbSave: () => ({ success: false, error: 'disk full (simulated)' })
  });
  const before = h.ctx().data.customers.length;
  h.ctx().addCustomer({ name: 'عميل جديد', phone: '', address: '', openingBalance: 0 });
  await h.settle(250);
  assert.equal(
    h.ctx().data.customers.length,
    before,
    'العميل بقي على الشاشة رغم أن قاعدة البيانات رفضت الحفظ (الحالة غير متسقة)'
  );
  assert.match(String(h.ctx().saveError || ''), /disk full/, 'رسالة فشل الحفظ لم تظهر للمحل');
});

await test('13.2 نجاح الكتابة يُظهر العميل بعد تأكيد القاعدة', async () => {
  const h = await mountAppProvider({ bundlePath, dbSave: () => ({ success: true }) });
  const before = h.ctx().data.customers.length;
  h.ctx().addCustomer({ name: 'عميل مقبول', phone: '', address: '', openingBalance: 25 });
  await h.settle(250);
  assert.equal(h.ctx().data.customers.length, before + 1, 'العميل لم يظهر بعد نجاح الحفظ');
  assert.equal(h.ctx().data.customers.at(-1).openingBalance, 25, 'مبلغ الرصيد الافتتاحي لم يُحفظ');
  assert.ok(h.saveCalls.length >= 1, 'لم تُوجَّه أي كتابة إلى قاعدة البيانات');
});

await test('13.3 لا تُحدَّث الشاشة قبل أن تُستدعى قاعدة البيانات', async () => {
  const h = await mountAppProvider({ bundlePath, dbSave: () => ({ success: true }) });
  const before = h.ctx().data.customers.length;
  h.ctx().addCustomer({ name: 'عميل ثالث', phone: '', address: '', openingBalance: 0 });
  h.pump();
  assert.equal(h.ctx().data.customers.length, before, 'الشاشة أعلنت النجاح قبل أي كتابة إلى قاعدة البيانات');
  await h.settle(250);
  assert.equal(h.ctx().data.customers.length, before + 1, 'الحفظ لم يكتمل بعد انتهاء الكتابة');
});


/* AG-P1-13 (تكملة): الستة كلها تنتظر القاعدة. ثلاثة كانت تُرجع true قبل أن تجيب القاعدة
   (updateStockReceipt, deleteStockReceipt, addRepresentativeReturn)، فتُغلق الشاشة ويضيع ما كتبه العامل. */
const OLD = '2026-11-02T09:15:00.000Z';
// الرصيد المعدود لازم يساوي مجموع الطبقات (5 = طبقة l1) وإلا حارس الحذف (tip25-ج) بيرفض الحذف
// قبل ما يوصل لقاعدة البيانات، والتست بيعدّي «false» بسبب الرفض مش بسبب فشل الحفظ، فما بيقيسش اللي بيقوله.
function seedData() {
  return {
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: OLD, updatedAt: OLD }],
    products: [{ id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 10, salePrice: 15, minStock: 0, currentStock: 5, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 15, total: 15, costAtSale: 10 }], subtotal: 15, discount: 0, total: 15, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD }],
    collections: [], returns: [],
    stockReceipts: [{ id: 'sr1', representativeId: 'rep1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 10 }], totalValue: 50, paidAmount: 0, date: '2026-11-02', notes: '', createdAt: OLD }],
    representativeReturns: [{ id: 'rr1', representativeId: 'rep1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 15 }], totalValue: 15, date: '2026-11-02', notes: '', createdAt: OLD }],
    payments: [{ id: 'pay1', representativeId: 'rep1', representativeName: 'مندوب', amount: 20, stockReceiptId: 'sr1', date: '2026-11-02', notes: '', createdAt: OLD }],
    stockMovements: [], inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 10, receiptId: 'sr1', date: '2026-11-02', seq: 1, createdAt: OLD }],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: OLD
  };
}

const SIX = [
  ['updateInvoice', (c) => c.updateInvoice('i1', { notes: 'تعديل' })],
  ['addReturn', (c) => c.addReturn({ invoiceId: 'i1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 15, total: 15, costAtSale: 10 }], total: 15, totalCost: 10, refundAmount: 0, date: '2026-11-02', notes: '' })],
  ['deletePayment', (c) => c.deletePayment('pay1', { silent: true })],
  ['updateStockReceipt', (c) => c.updateStockReceipt('sr1', { representativeId: 'rep1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 4, unitCost: 10 }], date: '2026-11-02', notes: 'تعديل' })],
  ['deleteStockReceipt', (c) => c.deleteStockReceipt('sr1', { silent: true })],
  ['addRepresentativeReturn', (c) => c.addRepresentativeReturn({ representativeId: 'rep1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 15 }], totalValue: 15, date: '2026-11-02', notes: '' })]
];

for (const [name, call] of SIX) {
  await test('13.4 ' + name + ': تُرجع false حين ترفض القاعدة، ولا تكتب سطر تدقيق', async () => {
    const h = await mountAppProvider({ bundlePath, initialData: seedData(), dbSave: () => ({ success: false, error: 'disk full (simulated)' }) });
    const auditBefore = (h.ctx().data.auditLogs || []).length;
    const result = await call(h.ctx());
    await h.settle(250);
    assert.equal(result, false, name + ' أرجعت نجاحاً رغم أن القاعدة رفضت الحفظ');
    assert.equal((h.ctx().data.auditLogs || []).length, auditBefore, name + ' كتبت سطر تدقيق رغم رفض الحفظ');
    assert.match(String(h.ctx().saveError || ''), /disk full/, name + ': رسالة الفشل لم تظهر للمحل');
  });
}


await test('13.5 تحذير القاعدة يصل إلى الشاشة ولا يحجب الحفظ', async () => {
  const h = await mountAppProvider({ bundlePath, initialData: seedData(), dbSave: () => ({ success: true, warnings: ['رقمان متشابهان محفوظان أصلاً (INV-1) — حُفظا كما هما.'] }) });
  const before = h.ctx().data.customers.length;
  h.ctx().addCustomer({ name: 'عميل تحذير', phone: '', address: '', openingBalance: 0 });
  await h.settle(250);
  assert.equal(h.ctx().data.customers.length, before + 1, 'الحفظ لم يكتمل رغم أن القاعدة قبلته');
  assert.match(String(h.ctx().saveNotice || ''), /رقمان متشابهان/, 'تحذير القاعدة لم يصل إلى الشاشة — يعلم البرنامج ولا يعلم المحل');
  assert.equal(h.ctx().saveError, null, 'التحذير ظهر كخطأ حاجب بدل تنبيه');
});

console.log(`\n  النتيجة: ${passed} ناجح، ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
