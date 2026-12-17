/**
 * tip30-مب-د — `Profits.tsx:143`: ربح المرتجع كان `total - getReturnCost(...).cost` بلا نظر
 * للوسم. مرتجع مجهول بلا بنود تكلفته 0، فربحه يطلع إجمالي المرتجع ويتخصم من ربح الفاتورة
 * المرتبطة — رقم غلط يتقدّم لصاحب المحل كربح.
 * المطلوب: ربح الفاتورة المرتبطة بمرتجع مجهول يبقى «غير معروف» ومسمّى، مش رقماً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const invoice = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', date: DAY,
  items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 100 }],
  subtotal: 400, discount: 0, total: 400, notes: '', createdAt: DAY, updatedAt: DAY
};
const products = [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, currentStock: 10 }];
const customers = [{ id: 'c1', name: 'مزارع', phone: '', openingBalance: 0 }];

const makeData = (returns) => ({
  invoices: [invoice], returns, products, customers,
  collections: [], representatives: [], stockReceipts: [], representativeReturns: [], payments: [],
  stockMovements: [], inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  auditLogs: [], expenses: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }
});

const stub = path.join(ROOT, `.prof-stub-${process.pid}.tsx`);
const entry = path.join(ROOT, `.prof-entry-${process.pid}.tsx`);
const out = path.join(ROOT, `.prof-bundle-${process.pid}.cjs`);
fs.writeFileSync(stub, `import React from 'react';
export const __fixture: any = { current: {} };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data, resolveMoneyMark: noop, profitUnlocked: true }, { get(t: any, p) { return p in t ? t[p] : noop; } });
}
export function AppProvider({ children }: any) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entry, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { __fixture } from ${JSON.stringify('./' + path.basename(stub))};
import Profits from ${JSON.stringify('./src/pages/Profits')};
export { returnProfitByInvoice, invoiceRowShowsUnknown, invoiceRowUnknownReason } from ${JSON.stringify('./src/pages/Profits')};
export function render(data: any) { __fixture.current = data; return renderToStaticMarkup(React.createElement(Profits)); }
`);
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' },
  plugins: [{
    name: 'stub-app-context',
    setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stub })); }
  }]
});
const require = createRequire(import.meta.url);
const page = require(out);
process.on('exit', () => { for (const p of [stub, entry, out]) { try { fs.unlinkSync(p); } catch { /* ignore */ } } });

const ret = (o) => ({ id: 'r', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع', items: [], total: 100, totalCost: 0, refundAmount: 0, date: DAY, notes: '', createdAt: DAY, ...o });

await test('مرتجع مرتبط تكلفته غير معروفة: ما يدخلش رقم الربح، ويطلع سطر مسمّى بمبلغه', async () => {
  const res = page.returnProfitByInvoice([ret({ id: 'r1', costUnknown: true })], products);
  console.log('      map =', JSON.stringify(res.map), '| unknown =', JSON.stringify(res.unknownRows));
  assert.equal(res.map['i1'] || 0, 0, 'ربح المرتجع المجهول دخل الخريطة: ' + JSON.stringify(res.map));
  assert.equal(res.unknownByInvoiceId['i1'], 1, 'المرتجع المجهول مش معدود على الفاتورة');
  assert.equal(res.unknownRows.length, 1, 'مفيش سطر مسمّى للمرتجع المجهول');
  assert.equal(res.unknownRows[0].amount, 100, 'مبلغ المرتجع المجهول مش مذكور');
  assert.match(res.unknownRows[0].label, /مزارع/, 'المرتجع مش مسمّى باسم صاحبه: ' + res.unknownRows[0].label);
});

await test('كنترول: مرتجع تكلفته معروفة 40 ⇒ ربحه 60 يدخل الخريطة، ومفيش سطر مجهول', async () => {
  const res = page.returnProfitByInvoice([ret({ id: 'r2', totalCost: 40 })], products);
  assert.equal(res.map['i1'], 60, 'ربح المرتجع المعروف مش 100−40: ' + JSON.stringify(res.map));
  assert.equal(res.unknownRows.length, 0, 'مرتجع معروف اتسمّى مجهول');
});

await test('مرتجعين: معروف + مجهول ⇒ الخريطة فيها المعروف بس، والمجهول مسمّى', async () => {
  const res = page.returnProfitByInvoice([ret({ id: 'r2', totalCost: 40 }), ret({ id: 'r3', costUnknown: true, total: 70 })], products);
  assert.equal(res.map['i1'], 60, 'الخريطة ' + JSON.stringify(res.map));
  assert.equal(res.unknownRows.length, 1);
  assert.equal(res.unknownRows[0].amount, 70);
});

await test('مرتجع بلا فاتورة مرتبطة ما يدخلش أي حساب', async () => {
  const res = page.returnProfitByInvoice([ret({ id: 'r4', invoiceId: '', costUnknown: true })], products);
  assert.deepEqual(res.map, {});
  assert.equal(res.unknownRows.length, 0);
});

await test('صف الفاتورة ياخد علامة «غير معروف» من المرتجع المرتبط المجهول', async () => {
  assert.equal(page.invoiceRowShowsUnknown({ unknownLines: 0, unreadableAmount: false, linkedUnknownReturns: 1 }), true,
    'صف بيقرأ ربحاً كامل والمرتجع المجهول مستبعد');
  assert.equal(page.invoiceRowShowsUnknown({ unknownLines: 0, unreadableAmount: false, linkedUnknownReturns: 0 }), false,
    'صف سليم اتعلّم مجهول');
  assert.equal(page.invoiceRowShowsUnknown({ unknownLines: 1, unreadableAmount: false, linkedUnknownReturns: 0 }), true);
  assert.equal(page.invoiceRowShowsUnknown({ unknownLines: 0, unreadableAmount: true, linkedUnknownReturns: 0 }), true);
  assert.equal(page.invoiceRowUnknownReason({ unknownLines: 0, unreadableAmount: false, linkedUnknownReturns: 2 }),
    '2 مرتجع مرتبط تكلفته غير معروفة', 'السبب ما بيسمّيش المرتجع: ' + page.invoiceRowUnknownReason({ unknownLines: 0, unreadableAmount: false, linkedUnknownReturns: 2 }));
  assert.equal(page.invoiceRowUnknownReason({ unknownLines: 1, unreadableAmount: false, linkedUnknownReturns: 1 }),
    '1 بند تكلفته غير معروفة + 1 مرتجع مرتبط تكلفته غير معروفة');
  // تعديل مقصود (11 ديسمبر، tip30-٥): السبب بقى يسمّي **الاتنين** — المبلغ غير المقروء
  // والمرتجعات المرتبطة المجهولة — بدل ما يسمّي الأول ويسكت عن التاني (حكم المالك).
  assert.equal(page.invoiceRowUnknownReason({ unknownLines: 0, unreadableAmount: true, linkedUnknownReturns: 3 }),
    'مبلغ الفاتورة غير مقروء — مستبعدة من الأرباح + 3 مرتجع مرتبط تكلفته غير معروفة');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
