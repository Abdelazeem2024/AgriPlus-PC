/**
 * تحصيل أكتر من قيمة الفاتورة: الفرق بيتسمّى «رصيد دائن للعميل» على الورق.
 * =====================================================================
 * تدقيق عدائي (١١ ديسمبر): فاتورة 300 وتحصيلات 100+200+500 ⇒ الورق «المدفوع 500 · المتبقي 0»
 * بلا كلمة، والفرق 200 فلوس للعميل. الصفر الصامت كدبة على ورقة محاسب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'overpaid-'));
const bundle = path.join(tmp, 'inv.mjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')], bundle: true, format: 'esm',
  platform: 'node', outfile: bundle, logLevel: 'error', loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});
const sheet = await import(pathToFileURL(bundle).href);

const inv = (total) => ({
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 3, unitPrice: 100, total }],
  subtotal: total, discount: 0, total, notes: '', date: '2026-12-01',
  createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z'
});
const dataWith = (amounts, total) => ({
  settings: { name: 'محل', phone: '0100', address: 'القاهرة', logo: '' },
  customers: [{ id: 'c1', name: 'عميل', phone: '', openingBalance: 0 }],
  // M10: الفاتورة نفسها في بيانات الحساب — بلا بيها الرصيد سالب بمقدار التحصيل
  // كله وبيتسمّى رصيدًا دائنًا بحق، فالضابط كان بيقيس بيانات ناقصة.
  invoices: [inv(total)], returns: [],
  collections: amounts.map((a, i) => ({ id: 'col' + i, customerId: 'c1', customerName: 'عميل', invoiceId: 'i1', amount: a, date: '2026-12-01', notes: '' }))
});
const textOf = async (amounts, total) => {
  const d = dataWith(amounts, total);
  const html = (await sheet.buildInvoiceSheetHtml(inv(total), d, { forPrint: false })).html || '';
  const notes = (sheet.buildInvoiceSheet(inv(total), d).options?.notes || []).join(' | ');
  return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') + ' ' + notes;
};

console.log('\n=== زيادة التحصيل على الورق ===\n');

let over = '';
let exact = '';
await (async () => { over = await textOf([100, 200, 500], 300); exact = await textOf([100, 200], 300); })();

test('١) زيادة 500 (800 محصَّل على فاتورة 300) ⇒ «رصيد دائن للعميل» بالكلام مش صفر صامت', () => {
  assert.match(over, /رصيد دائن للعميل/, 'الفرق مش مسمّى: ' + over.slice(-320));
});

test('٢) والفرق مكتوب برقمه (500.00)', () => {
  assert.match(over, /التحصيل أكتر من قيمة الفاتورة بـ 500\.00/, 'الفرق مش مكتوب: ' + over.slice(-320));
});

test('٣) ضابط: فاتورة مسددة بالظبط ما بتطلعش كلمة «دائن»', () => {
  assert.ok(!/رصيد دائن للعميل/.test(exact), 'الملاحظة ظهرت على فاتورة مسددة');
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
