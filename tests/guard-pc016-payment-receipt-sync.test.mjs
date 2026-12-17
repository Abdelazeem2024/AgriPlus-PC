/**
 * PC-016 (قرار ١٤ ديسمبر): دفعة مربوطة باستلام — تعديلها أو حذفها لازم يزامن `paidAmount`.
 * مقاس العيب: دفعة ١٠٠ اتعدّلت لـ٢٥٠ ⇒ `paidAmount` فضل ١٠٠، وحذفها سابه ١٠٠ — الاستلام بيقول
 * «مدفوع ١٠٠» ومفيش دفعة أصلاً.
 */
import assert from 'node:assert/strict';
const { mountAppProvider } = await import('./helpers/app-context-harness.mjs');
const D = '2026-12-01';
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const mounted = await mountAppProvider({
  initialData: {
    customers: [], representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: 'شركة', region: '', notes: '', createdAt: D, updatedAt: D }],
    products: [{ id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 20, salePrice: 30, minStock: 0, currentStock: 5, createdAt: D, updatedAt: D }],
    invoices: [], collections: [], returns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
    stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 5, unitCost: 20 }], totalValue: 100, paidAmount: 0, date: D, notes: '', createdAt: D }],
    inventoryLayers: [], representativeReturns: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
  }
});
await mounted.settle(250);
const ctx = mounted.ctx();
const receiptPaid = () => Number(((mounted.ctx().data.stockReceipts || []).find(r => r.id === 'rc1') || {}).paidAmount);
eq('٠) الاستلام بيبدأ صفر', receiptPaid(), 0);
eq('١) إضافة دفعة ١٠٠', await ctx.addPayment({ representativeId: 'r1', representativeName: 'مندوب أ', amount: 100, stockReceiptId: 'rc1', date: '2026-12-02', notes: '' }), true);
await mounted.settle(200);
eq('٢) paidAmount = ١٠٠', receiptPaid(), 100);
const pay = (mounted.ctx().data.payments || [])[0] || {};
eq('٣) تعديل الدفعة لـ٢٥٠', await ctx.updatePayment(pay.id, { representativeId: 'r1', representativeName: 'مندوب أ', amount: 250, stockReceiptId: 'rc1', date: '2026-12-02', notes: '' }), true);
await mounted.settle(200);
eq('٤) paidAmount = ٢٥٠ (كان ١٠٠)', receiptPaid(), 250);
eq('٥) حذف الدفعة', await ctx.deletePayment(pay.id), true);
await mounted.settle(200);
eq('٦) paidAmount رجع صفر', receiptPaid(), 0);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-016 guard: ${pass} passed, ${fail} failed`);
// The store harness leaves its background timers active even after all assertions complete.
process.exit(0);
