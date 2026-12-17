/**
 * AGP-222 — «دفعات على الحساب» تتحسب لكل فاتورة على حدة، مش كامل المبلغ على كل فاتورة
 * =================================================================================
 * لو العميل دفع ٧٠٠ على فاتورة ٦٠٠، الزيادة ١٠٠ تخص **هذه الفاتورة**. طبع كامل الرصيد الدائن
 * (مثلاً ١٠٠٠ على الحساب) على كل فاتورة بيوهم إن كل فاتورة مدفوعة زيادة.
 *
 * التشغيل: node tests/guard-agp222-advance-per-invoice.test.mjs
 */
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `credit-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/invoiceCredit.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const C = await import(out);
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\n١) الزيادة بتاعة الفاتورة نفسها');
check('فاتورة ٦٠٠ مدفوع ٧٠٠ ⇒ ١٠٠', Math.abs(C.customerCreditOnInvoice(600, 700) - 100) < 0.005, String(C.customerCreditOnInvoice(600, 700)));
check('فاتورة ٤٠٠ مدفوع ٠ ⇒ ٠ (مش بتاخد زيادة فاتورة تانية)', Math.abs(C.customerCreditOnInvoice(400, 0)) < 0.005, String(C.customerCreditOnInvoice(400, 0)));
check('فاتورة ٤٠٠ مدفوع ٤٠٠ ⇒ ٠', Math.abs(C.customerCreditOnInvoice(400, 400)) < 0.005, String(C.customerCreditOnInvoice(400, 400)));
check('مدفوع أقل من الإجمالي ⇒ ٠ (مفيش ائتمان)', Math.abs(C.customerCreditOnInvoice(600, 500)) < 0.005, String(C.customerCreditOnInvoice(600, 500)));

console.log('\n٢) السطر المطبوع بيقول الزيادة بتاعة الفاتورة، مش رصيد الحساب');
const fmt = (n) => Number(n).toFixed(2);
const line = C.invoiceCreditLine(600, 700, fmt);
console.log('   السطر: ' + line);
check('السطر فيه ١٠٠', /100\.00/.test(line), line);
check('ومش فيه رقم رصيد الحساب الكبير', !/1,?000\.00|1000\.00/.test(line), line);
const none = C.invoiceCreditLine(400, 400, fmt);
check('وفاتورة مسددة بالظبط مالهاش سطر ائتمان', !none || !/100\.00/.test(none), String(none));

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
