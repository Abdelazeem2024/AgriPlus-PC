/**
 * ورقة الفاتورة تتحقق حسابياً: كمية × سعر = الإجمالي، بالقيم المطبوعة نفسها.
 * =========================================================================
 * تدقيق عدائي (١١ ديسمبر): 3 × 12.345 ⇒ المخزَّن 37.04، والمطبوع «3 × 12.35 = 37.04» —
 * 12.35 × 3 = 37.05. العميل بيضرب بنفسه ويطلع فرق على ورقة فلوس.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
// تعديل مقصود ١٢/١٢ (كشفه حارس `phase5-no-silent-pass`): الغلاف كان متزامناً وبيعمل
// `fn()` بلا `await`، وواحد من الفحوص `async` — أي رفض فيه كان بيطبع ✓ على وعد لسه ما استقرّ.
// الغلاف بقى `async` وبيستنى، وكل نداء بقى `await test(...)`.
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-arith-'));
const bundle = path.join(tmp, 'inv.mjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')], bundle: true, format: 'esm',
  platform: 'node', outfile: bundle, logLevel: 'error', loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});
const sheet = await import(pathToFileURL(bundle).href);

const data = {
  settings: { name: 'محل', phone: '0100', address: 'القاهرة', logo: '' },
  collections: [], customers: [{ id: 'c1', name: 'عميل', phone: '', openingBalance: 0 }]
};
const mk = (qty, price, total) => ({
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'صنف', quantity: qty, unitPrice: price, total }],
  subtotal: total, discount: 0, total, notes: '', date: '2026-12-01',
  createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z'
});
const textOf = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

console.log('\n=== حساب ورقة الفاتورة ===\n');

const frac = await sheet.buildInvoiceSheetHtml(mk(3, 12.345, 37.04), data, { forPrint: false });
const fracText = textOf(frac.html || '') + ' ' + (sheet.buildInvoiceSheet(mk(3, 12.345, 37.04), data).options?.notes || []).join(' | ');

await test('١) السعر المطبوع فيه دقة كافية: 3 × 12.345 = 37.035 ⇒ 37.04', () => {
  // عمود السعر بيتطبع بدقته (12.345) مش مقرَّب لـ12.35 — وإلا ضرب العميل يطلع 37.05.
  assert.ok(fracText.includes('12.345'), 'السعر مش مطبوع بدقته (12.345): ' + fracText.replace(/[\s\S]*?(الكمية|الصنف)/, '').slice(0, 240));
  const printed = 12.345;
  assert.equal(Math.round(printed * 3 * 100) / 100, 37.04, 'ضرب العميل ما يطابقش الإجمالي المطبوع');
  assert.match(fracText, /37\.04/, 'الإجمالي مش على الورق: ' + fracText.slice(0, 240));
});

await test('٢) والورقة بتقول إن فيه كسر تحت القرش (المعنى مسمّى)', () => {
  assert.match(fracText, /كسر تحت القرش/, 'مفيش كلمة تفسّر الفرق: ' + fracText.slice(0, 300));
});

await test('٣) ضابط: سعر بقرشين ما بيتغيّرش ولا بيطلع ملاحظة', async () => {
  const clean = await sheet.buildInvoiceSheetHtml(mk(3, 12.35, 37.05), data, { forPrint: false });
  const t = textOf(clean.html || '') + ' ' + (sheet.buildInvoiceSheet(mk(3, 12.35, 37.05), data).options?.notes || []).join(' | ');
  assert.match(t, /12\.35/, 'السعر النظيف اتغيّر: ' + t.slice(0, 240));
  assert.ok(!/كسر تحت القرش/.test(t), 'ملاحظة الكسر ظهرت على فاتورة نظيفة');
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
