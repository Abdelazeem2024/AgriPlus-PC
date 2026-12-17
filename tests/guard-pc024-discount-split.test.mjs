/**
 * PC-024 (مراجعة ١٤ ديسمبر): مبيعات السطور المجهولة/المقدَّرة **صافي الخصم**.
 * مقاس العيب: فاتورة إجماليها ٣٠٠ وخصم ١٠٠ (الصافي ٢٠٠) ⇒ `unknownCostSales = 300`
 * و`knownSales = −١٠٠`. الرقم اللي بيتخصم أكبر من المبيعات الصافية.
 */
import assert from 'node:assert/strict';
const { boot, importTs } = await import('./helpers/repro/_harness.mjs');
const ROOT = process.cwd();
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const L = await importTs(ROOT, 'src/lib/accounting.ts');
const D = '2026-12-10';
const invoice = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
  items: [
    { productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 100, total: 200, costUnknown: true },
    { productId: 'p2', productName: 'سماد ب', quantity: 1, unitPrice: 100, total: 100, costEstimated: true }
  ],
  subtotal: 300, discount: 100, total: 200, notes: '', date: D, createdAt: D, updatedAt: D
};
const p = L.getProfitSummary([invoice], [], []);
const known = Math.round((p.sales - (p.unknownCostSales || 0) - (p.estimatedCostSales || 0)) * 100) / 100;
eq('١) صافي المبيعات ٢٠٠', p.sales, 200);
eq('٢) مجموع المجهول + المقدَّر مش أكبر من الصافي', (p.unknownCostSales || 0) + (p.estimatedCostSales || 0) <= p.sales + 0.005, true);
eq('٣) «المبيعات المعروفة» مش سالبة', known >= 0, true);
// بلا حصص خصم مخزَّنة: الخصم بيتوزّع بنسبة قيمة السطور — والمجموع بيساوي الصافي بالحرف
eq('٤) المجهول = صافي المبيعات (السطرين مجهولين)', p.unknownCostSales, p.sales);
eq('٥) المجهول + المقدَّر = صافي المبيعات', Math.round(((p.unknownCostSales || 0) + (p.estimatedCostSales || 0)) * 100) / 100, 200);
const rows = L.getCustomerProfitRows ? L.getCustomerProfitRows([invoice], [], []) : null;
if (rows) eq('٦) صف العميل على نفس المقياس', rows[0].unknownCostSales + rows[0].estimatedCostSales <= rows[0].sales + 0.005, true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`PC-024 guard: ${pass} passed, ${fail} failed`);
