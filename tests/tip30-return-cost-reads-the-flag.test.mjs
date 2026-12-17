/**
 * tip30-mب-ج — القارئ بيرمي الوسم: `getReturnCost` كان بيسقط على `totalCost` لمجرد إن المرتجع
 * بلا بنود، فمرتجع موسوم مجهولاً بيرجع 0 (أو 500) كأنه تكلفة معروفة — يعني مسار الكتابة بقى
 * بيسجّل الحقيقة في `cost_unknown` والقارئ مش بيقراها.
 * المطلوب: الشكل `{ cost, unknown }` — المنادي يقدر يفرّق، والمجهول ما يتحوّلش رقم معروف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `retflag-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' }
});
const A = await import(bundle);
process.on('exit', () => { try { fs.unlinkSync(bundle); } catch { /* ignore */ } });

const ret = (o) => ({ id: 'r1', invoiceId: '', customerId: 'c1', customerName: 'مزارع', items: [], total: 450, refundAmount: 0, date: '2026-12-09', notes: '', createdAt: '2026-12-09', ...o });
const products = [];

test('بلا بنود + وسم + totalCost 0 ⇒ مجهول', () => {
  const d = A.getReturnCost(ret({ costUnknown: true, totalCost: 0 }), products);
  console.log('      detail =', JSON.stringify(d));
  assert.equal(d.unknown, true, 'الوسم ما اتقراش');
  assert.equal(d.cost, 0, 'التكلفة ' + d.cost);
});

test('بلا بنود + وسم + totalCost 500 ⇒ مجهول، مش 500', () => {
  const d = A.getReturnCost(ret({ costUnknown: true, totalCost: 500 }), products);
  console.log('      detail =', JSON.stringify(d));
  assert.equal(d.unknown, true, 'الوسم ما اتقراش والرقم عدّى كأنه معروف');
  assert.equal(d.cost, 0, 'الرقم الموسوم اتحسب تكلفة: ' + d.cost);
});

test('كنترول: بلا بنود بلا وسم + 500 ⇒ 500 معروف', () => {
  const d = A.getReturnCost(ret({ totalCost: 500 }), products);
  assert.equal(d.unknown, false, 'مرتجع معروف اتوسم مجهول');
  assert.equal(d.cost, 500, 'التكلفة ' + d.cost);
});

test('كنترول: بلا بنود بلا وسم + 0 ⇒ 0 معروف', () => {
  const d = A.getReturnCost(ret({ totalCost: 0 }), products);
  assert.equal(d.unknown, false);
  assert.equal(d.cost, 0);
});

test('الوسم على بند مش على المرتجع: المرتجع بيعدّي، والبند المجهول بيتسمّى عند المنادي', () => {
  const d = A.getReturnCost(ret({ totalCost: 0, items: [
    { productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200, costAtSale: 50 },
    { productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, costAtSale: 0, costUnknown: true }
  ] }), products);
  assert.equal(d.unknown, false, 'مرتجع مختلط اتوسم كله مجهول — البنود المعروفة هتضيع');
  assert.equal(d.cost, 100, 'المعروف بس: ' + d.cost);
});

test('الربح المعروف: مرتجع بلا بنود وموسوم مجهول يُعدّ ويُسمّى، مش يعدّي صفراً', () => {
  const invoice = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', date: '2026-12-09',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 100 }],
    subtotal: 400, discount: 0, total: 400, notes: '', createdAt: '2026-12-09', updatedAt: '2026-12-09' };
  const unknownRet = ret({ id: 'r9', costUnknown: true, totalCost: 500, total: 450 });
  const s = A.getProfitSummary([invoice], [unknownRet], products);
  console.log('      unknownCostReturns =', s.unknownCostReturns, '| knownProfit =', s.knownProfit);
  assert.ok((s.unknownCostLines || 0) >= 1, 'المرتجع المجهول مش معدود');
  assert.equal(Number(s.unknownCostReturns), 450, 'إجمالي المرتجع المجهول مش مضاف للتصحيح: ' + s.unknownCostReturns);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
