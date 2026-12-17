/**
 * AGP-076 — كشف العميل: الكاش اللي ما اترجعش بيتحسب للعميل صاحبه وحده، والمرتجع الملغي ما يزوّدش
 * ==========================================================================================
 * مقاس ١٧ ديسمبر على `cashKeptByCustomer` (التعريف الواحد اللي الشاشة والورق بيستخدموه):
 * الكاش المحتجز بيتجمّع لصاحب المرتجع بس، والملغي بكاش مردود ما بيزوّدش الرصيد.
 *
 * التشغيل: node tests/guard-agp076-cash-kept-per-customer.test.mjs
 */
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `cash-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const RC = await import(out);
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

const returns = [
  { id: 'r1', customerId: 'c1', cancelled: true, cancelledAt: '2026-12-06', cashNotReturned: 150, refundAmount: 0, total: 300 },
  { id: 'r2', customerId: 'c1', cancelled: true, cancelledAt: '2026-12-07', cashNotReturned: 0, refundAmount: 100, total: 200 },
  { id: 'r3', customerId: 'c2', cancelled: true, cancelledAt: '2026-12-08', cashNotReturned: 90, refundAmount: 0, total: 90 },
  { id: 'r4', customerId: 'c1', cancelled: false, cashNotReturned: 40, refundAmount: 0, total: 40 }
];
console.log('\n١) الكاش المحتجز لصاحب المرتجع بس');
const c1 = RC.cashKeptByCustomer(returns, 'c1');
const c2 = RC.cashKeptByCustomer(returns, 'c2');
console.log('   c1=' + c1 + ' · c2=' + c2);
check('c1 = ١٥٠ + ٤٠ (المرتجع غير الملغي كمان بكاشه)', Math.abs(c1 - 190) < 0.005, 'c1=' + c1);
check('c2 = ٩٠ بس (مش بياخد كاش حد تاني)', Math.abs(c2 - 90) < 0.005, 'c2=' + c2);
check('ومفيش عميل تالت', Math.abs(RC.cashKeptByCustomer(returns, 'c3')) < 0.005);

console.log('\n٢) المرتجع الملغي بكاش مردود ما بيزوّدش');
const refundedOnly = [{ id: 'r5', customerId: 'c1', cancelled: true, cancelledAt: '2026-12-09', cashNotReturned: 0, refundAmount: 300, total: 300 }];
check('كاش مردود بالكامل ⇒ صفر محتجز', Math.abs(RC.cashKeptByCustomer(refundedOnly, 'c1')) < 0.005, String(RC.cashKeptByCustomer(refundedOnly, 'c1')));

console.log('\n٣) بيانات تالفة/فاضية ما توقعش الحساب');
check('قائمة فاضية ⇒ صفر', RC.cashKeptByCustomer([], 'c1') === 0);
check('null ⇒ صفر', RC.cashKeptByCustomer(null, 'c1') === 0);
check('كاش نصي غير مقروء ما يتحولش لرقم', Math.abs(RC.cashKeptByCustomer([{ customerId: 'c1', cashNotReturned: 'abc' }], 'c1')) < 0.005);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
