/**
 * ورق الفاتورة ما بيطبعش معرّف داخلي (UUID) — العميل بيقرا الورق.
 *
 * تشغيل حقيقي عند المالك (١١ ديسمبر): فاتورة PDF طبعت «مرتبط بالفاتورة: 55.00 ج.م (04af64b8-…#)».
 * السبب: التحصيل اللي مالهوش `receiptNumber` كان بيسقط على `c.id` وهو UUID.
 * الحارس: نص الورق (الخلايا + الملاحظات) ما يحتويش أي UUID، والتحصيل بيتسمّى بشيء مفهوم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `invuuid-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')], bundle: true, format: 'esm',
  platform: 'node', outfile: bundle, logLevel: 'error', loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});

const UUID = '04af64b8-1c2d-4e5f-9a0b-7c6d5e4f3a2b';
const data = {
  settings: { name: 'محل', phone: '0100', address: 'القاهرة', logo: '' },
  collections: [{
    id: UUID, customerId: 'c1', customerName: 'عميل', amount: 55, date: '2026-12-11',
    invoiceId: 'i1', notes: ''
  }],
  customers: [{ id: 'c1', name: 'عميل', phone: '', openingBalance: 0 }]
};
const inv = {
  id: 'i1', number: 'INV-261211-9921', customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }],
  subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-12-11',
  createdAt: '2026-12-11T09:00:00.000Z', updatedAt: '2026-12-11T09:00:00.000Z'
};

const sheet = await import(`file://${bundle}`);
const html = await sheet.buildInvoiceSheetHtml(inv, data, { forPrint: false });
const notes = (sheet.buildInvoiceSheet(inv, data).options?.notes || []).join(' | ');
const text = String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') + ' ' + notes;

console.log('\n=== ورق الفاتورة: مفيش معرّف داخلي ===\n');

await test('١) نص الورق ما فيهوش أي UUID', () => {
  assert.equal(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(text), true === false,
    'الورق فيه معرّف داخلي: ' + (text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i) || [''])[0]);
});

await test('٢) والتحصيل المرتبط بيتسمّى بشيء مفهوم (تاريخ أو رقم)', () => {
  assert.match(text, /مرتبط بالفاتورة/, 'سطر التحصيل المرتبط اختفى: ' + text.slice(0, 300));
  assert.match(text, /تحصيل 2026-12-11|#/, 'التحصيل مش مسمّى برقم ولا تاريخ');
});

await test('٣) ضابط: تحصيل برقم إيصال ⇒ الرقم هو اللي بيتطبع', () => {
  const withNumber = {
    ...data,
    collections: [{ ...data.collections[0], receiptNumber: 'REC-77' }]
  };
  const t2 = String(sheet.buildInvoiceSheetHtml(inv, withNumber, { forPrint: false })).replace(/<[^>]+>/g, ' ')
    + ' ' + (sheet.buildInvoiceSheet(inv, withNumber).options?.notes || []).join(' | ');
  assert.match(t2, /REC-77/, 'رقم الإيصال مش مطبوع');
});

try { fs.unlinkSync(bundle); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
