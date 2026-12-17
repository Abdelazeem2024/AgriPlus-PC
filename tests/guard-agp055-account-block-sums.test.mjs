/**
 * AGP-055 (مقاس المشرف ١١:٢٨): بلوك «حساب العميل» على ورقة الفاتورة لازم **يجمع** للمتبقي.
 *
 * العيب: البلوك كان بيطبع إجمالي · مرتجعات · مسترد · مدفوع · المتبقي، و`getCustomerBalance`
 * بتجمع كمان `cashKept` (كاش فضل مع العميل بعد إلغاء مرتجع). فمع أي كاش محتجز أرقام الورقة
 * ما تجمعش لرقم «المتبقي» اللي جنبها — والورقة اللي أرقامها ما تجمعش بتخلي العميل يشك في الرقم كله.
 *
 * الحارس بيقرا **السطر المطبوع** من ورقة الفاتورة الحقيقية (`buildInvoiceSheet`) وبيجمع مكوناته،
 * وبيقارن المجموع برقم «المتبقي» المطبوع على نفس السطر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agp055-'));
const bundle = path.join(tmp, 'inv.mjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/invoicePrint.ts')], bundle: true, format: 'esm',
  platform: 'node', outfile: bundle, logLevel: 'error', nodePaths: [path.join(HERE, 'node_modules')],
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' }
});
const sheet = await import(pathToFileURL(bundle).href);

const OLD = '2026-10-01T09:00:00.000Z';
const customer = { id: 'c1', name: 'مزارع', phone: '0100', address: '', openingBalance: 0, createdAt: OLD, updatedAt: OLD };
const invoice = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }],
  subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-01', createdAt: OLD, updatedAt: OLD
};

const accountLine = (data) => {
  const res = sheet.buildInvoiceSheet(invoice, data);
  const notes = (res && res.options && res.options.notes) || [];
  return notes.find((n) => String(n).includes('حساب العميل')) || '';
};

const grab = (text, re) => {
  const m = String(text).replace(/[\u200e\u200f]/g, '').match(re);
  return m ? Number(String(m[1]).replace(/,/g, '')) : 0;
};

const parse = (line) => ({
  total: grab(line, /إجمالي\s*(-?[\d,]+\.?\d*)/),
  returns: grab(line, /مرتجعات\s*(-?[\d,]+\.?\d*)/),
  refunds: grab(line, /مسترد\s*(-?[\d,]+\.?\d*)/),
  cashKept: grab(line, /كاش محتجز[^0-9\-]*(-?[\d,]+\.?\d*)/),
  paid: grab(line, /مدفوع\s*(-?[\d,]+\.?\d*)/),
  remaining: grab(line, /المتبقي\s*(-?[\d,]+\.?\d*)/)
});

const baseData = {
  settings: { name: 'محل', phone: '0100', address: 'القاهرة', logo: '' },
  customers: [customer],
  invoices: [invoice],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع', amount: 200, invoiceId: 'i1', date: '2026-12-01', notes: '', createdAt: OLD }],
  returns: [{
    id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع', date: '2026-12-02',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }],
    subtotal: 200, discount: 0, total: 200, refundAmount: 200, notes: '',
    cancelled: true, cancelledAt: '2026-12-03T10:00:00.000Z', cashNotReturned: 100,
    createdAt: OLD, updatedAt: OLD
  }]
};

test('١) بلوك حساب العميل مطبوع على الورقة', () => {
  const line = accountLine(baseData);
  assert.ok(line.includes('حساب العميل'), 'مفيش بلوك حساب العميل');
});

test('٢) كاش محتجز من مرتجع ملغي = ١٠٠ ومسمّى على السطر', () => {
  const line = accountLine(baseData);
  const p = parse(line);
  assert.equal(p.cashKept, 100, 'الكاش المحتجز مش مطبوع: ' + line);
});

test('٣) مكونات البلوك تجمع لـ«المتبقي» المطبوع', () => {
  const line = accountLine(baseData);
  const p = parse(line);
  const sum = Math.round((p.total - p.returns + p.refunds - p.paid + p.cashKept) * 100) / 100;
  assert.equal(sum, p.remaining, `المجموع ${sum} ≠ المتبقي ${p.remaining} — السطر: ${line}`);
  assert.equal(p.remaining, 100, 'المتبقي الصح ١٠٠ (كاش محتجز): ' + line);
});

test('٤) من غير كاش محتجز البلوك لسه يجمع (مفيش سطر زايد)', () => {
  const clean = JSON.parse(JSON.stringify(baseData));
  clean.returns = [];
  const line = accountLine(clean);
  const p = parse(line);
  assert.equal(p.cashKept, 0);
  assert.equal(Math.round((p.total - p.returns + p.refunds - p.paid + p.cashKept) * 100) / 100, p.remaining);
  assert.equal(p.remaining, 0, 'فاتورة محصّلة بالكامل: ' + line);
});

console.log(`\n  خلاصة: ${passed} ✓ / ${failed} ✗`);
process.exit(failed === 0 ? 0 : 1);
