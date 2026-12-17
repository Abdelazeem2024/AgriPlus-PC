/**
 * tip30-mأ — الموقع الفعلي: updateInvoice على فاتورة قديمة بكمية أكبر من المتاح.
 *
 * المشهد: فاتورة 5 وحدات بتكلفة سطر 100 (يوم 9 ديسمبر)، طبقة واحدة فيها 5 وحدات بتكلفة 100،
 * والرصيد المعدود 10 (الطبقات 5 بس — رصيد بلا طبقة)، وسعر شراء الصنف النهاردة 250.
 * التعديل يرجّع الـ5 للرف (طبقات 10، رصيد 15) ويرفع الكمية لـ12: وحدتين بلا طبقة —
 * والجزء الزيادة ده هو اللي كان بيتقيّم بسعر النهاردة.
 * المطلوب: الزيادة تتقيّم بـ100 (تكلفة وقت البيع)، مش 250 (سعر النهاردة).
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
// النهاردة بالتوقيت المحلي بصيغة YYYY-MM-DD — «يوم البيع» في فرع نفس اليوم
const TODAY = new Date().toLocaleDateString('en-CA');
const product = { id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 250, salePrice: 400, currentStock: 10, minStock: 0 };
const invoice = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', date: DAY,
  items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 400, total: 2000, costAtSale: 100 }],
  subtotal: 2000, discount: 0, total: 2000, notes: '', createdAt: DAY + 'T09:00:00.000Z', updatedAt: DAY + 'T09:00:00.000Z'
};
const layer = { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01' };

const dataFor = (date) => ({
  customers: [{ id: 'c1', name: 'مزارع', phone: '', openingBalance: 0 }],
  products: [product], invoices: [{ ...invoice, date }], inventoryLayers: [layer],
  representatives: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }
});

await test('فاتورة قديمة: الزيادة بتكلفة وقت البيع (100) مش سعر النهاردة (250)', async () => {
  const mounted = await mountAppProvider({ initialData: dataFor(DAY) });
  const ok = await mounted.ctx().updateInvoice('i1', {
    items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 12, unitPrice: 400, total: 4800 }],
    date: DAY, notes: ''
  });
  assert.equal(ok, true, 'التعديل فشل');
  const calls = Array.isArray(mounted.saveCalls) ? mounted.saveCalls : [];
  const fromSave = calls.length ? (calls[calls.length - 1].invoices || []).find((i) => i.id === 'i1') : null;
  const saved = fromSave || mounted.ctx().data.invoices.find((i) => i.id === 'i1');
  const line = saved.items[0];
  assert.equal(Number(line.quantity), 12, 'الكمية مش 12');
  assert.equal(Number(line.costAtSale), 100, 'تكلفة السطر ' + line.costAtSale + ' — المفروض 100 (تكلفة وقت البيع) مش 250 (سعر النهاردة)');
  assert.ok(!line.costUnknown, 'السطر اتوسم مجهول والتكلفة الأصلية معروفة');
});

await test('نفس يوم البيع: التكلفة الاحتياطية هي سعر شراء النهاردة (125 = 10×100 + 2×250)', async () => {
  const mounted = await mountAppProvider({ initialData: dataFor(TODAY) });
  const ok = await mounted.ctx().updateInvoice('i1', {
    items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 12, unitPrice: 400, total: 4800 }],
    date: TODAY, notes: ''
  });
  assert.equal(ok, true, 'التعديل فشل');
  const calls = Array.isArray(mounted.saveCalls) ? mounted.saveCalls : [];
  const fromSave = calls.length ? (calls[calls.length - 1].invoices || []).find((i) => i.id === 'i1') : null;
  const saved = fromSave || mounted.ctx().data.invoices.find((i) => i.id === 'i1');
  const line = saved.items[0];
  assert.equal(Number(line.quantity), 12, 'الكمية مش 12');
  // 10 مغطاة بطبقات + 2 بسعر شراء النهاردة
  assert.equal(Number(line.costAtSale), 125, 'تكلفة السطر ' + line.costAtSale + ' — المفروض 125 في نفس يوم البيع (10 مغطاة بطبقات + 2 بسعر شراء النهاردة)');
  assert.ok(!line.costUnknown, 'السطر اتوسم مجهول في نفس يوم البيع');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
