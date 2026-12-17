/**
 * PC-062 (قرار ١٤ ديسمبر): مرتجع سطره **تقديري** مايدخلش الربح المؤكد.
 * مقاس: فاتورة ٢×١٠٠ بتكلفة ٦٠ ⇒ الربح المؤكد ٨٠.
 * بعد مرتجع وحدة بتكلفة تقديرية ٦٠ ⇒ المؤكد يفضل ٨٠، والعدّاد يعدّ سطر المرتجع التقديري.
 */
import assert from 'node:assert/strict';
import path from 'node:path'; import os from 'node:os'; import esbuild from 'esbuild';
const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `pc062-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' } });
const acc = await import(out);
const D = '2026-12-10';
const products = [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 10, createdAt: D, updatedAt: D }];
const invoice = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 }], subtotal: 200, discount: 0, total: 200, date: D, notes: '', createdAt: D, updatedAt: D };
const plain = acc.getProfitSummary([invoice], [], products);
const estimatedReturn = { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 60, costEstimated: true }], total: 100, totalCost: 60, refundAmount: 0, date: D, notes: '', createdAt: D };
const withEst = acc.getProfitSummary([invoice], [estimatedReturn], products);
console.log(`  بلا مرتجع: المؤكد=${plain.netProfit} · بعد مرتجع تقديري: المؤكد=${withEst.netProfit} · عدّاد التقدير=${withEst.estimatedCostLines} · سطور مرتجع تقديرية=${withEst.estimatedCostReturnLines}`);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) الربح المؤكد قبل المرتجع ٨٠', plain.netProfit, 80);
eq('٢) وبعد المرتجع التقديري يفضل ٨٠', withEst.netProfit, 80);
eq('٣) والعدّاد بيعدّ سطر المرتجع التقديري', Number(withEst.estimatedCostLines) >= 1 && Number(withEst.estimatedCostReturnLines) >= 1, true);
eq('٤) ومبلغ المرتجعات التقديرية مسمّى', Number(withEst.estimatedCostReturns) >= 100, true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
