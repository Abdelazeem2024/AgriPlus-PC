/**
 * PC-051 (قرار ١٤ ديسمبر): «مسدد الآن» نص غير مقروء **ما يتحفظش صامت**.
 * مقاس العيب: 'كلام' ⇒ فاتورة اتحفظت · صفر تحصيل · ولا تنبيه. و'١٢٣٤' نفس الحكاية.
 * القاعدة: نص مش رقم صالح ⇒ رفض الحفظ برسالة بتسمّي الخانة. والأرقام العربية تتقرا (المحل بيكتبها).
 */
import assert from 'node:assert/strict';
const { mountAppProvider } = await import('./helpers/app-context-harness.mjs');
const D = '2026-12-01';
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const mounted = await mountAppProvider({
  initialData: {
    customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
    representatives: [], products: [{ id: 'p1', name: 'مبيد أ', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 50, createdAt: D, updatedAt: D }],
    invoices: [], collections: [], returns: [], stockReceipts: [], payments: [], stockMovements: [], inventoryLayers: [], representativeReturns: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
  }
});
await mounted.settle(250);
const ctx = mounted.ctx();
const inv = (qty) => ({ customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: qty, unitPrice: 300, total: 300 * qty }], subtotal: 300 * qty, discount: 0, total: 300 * qty, notes: '', date: '2026-12-14' });
const collected = () => (mounted.ctx().data.collections || []).reduce((s, c) => s + Number(c.amount || 0), 0);
mounted.alerts.length = 0;
const bad = await ctx.addInvoice(inv(1), 0, { paidAmount: 'كلام' });
await mounted.settle(200);
eq('١) نص غير مقروء ⇒ مرفوض', bad, false);
eq('٢) و٠ فواتير', (mounted.ctx().data.invoices || []).length, 0);
eq('٣) وتنبيه واحد بيسمّي الخانة والقيمة', /المبلغ المسدد «كلام»/.test(String(mounted.alerts[0] || '')), true);
mounted.alerts.length = 0;
const arabic = await ctx.addInvoice(inv(1), 0, { paidAmount: '١٢٣٤' });
await mounted.settle(250);
eq('٤) الأرقام العربية بتتقرا (١٢٣٤)', arabic, true);
eq('٥) واتسجلت تحصيلاً فعلياً', collected(), 1234);
const before = collected();
const valid = await ctx.addInvoice(inv(2), 0, { paidAmount: '100' });
await mounted.settle(250);
eq('٦) رقم صالح ⇒ فاتورة + تحصيل ١٠٠', valid, true);
eq('٧) والتحصيل زاد ١٠٠', Math.round((collected() - before) * 100) / 100, 100);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-051 guard: ${pass} passed, ${fail} failed`);
// The store harness leaves its background timers active even after all assertions complete.
process.exit(0);
