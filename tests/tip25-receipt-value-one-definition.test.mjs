/**
 * tip25 (بند V) — قيمة فاتورة الاستلام: تعريف واحد، وقيمة مجهولة تُسمّى ولا تُكتب صفراً.
 *
 * المدقّق كتب الحمرة على 3115e47b: بعد استعادة باكاب v1، قائمة الاستلامات وملخص المشتريات في المساعد
 * بيقولوا 0.00 لاستلام الملف بيقيّمه 14,000 (قيمته في سطوره، المستند ما فيهوش totalValue)، وكشف
 * المندوب بيقول 14,000 — رقمين لنفس المستند. وسطر استلام بلا تكلفة كان بيتسقّط بصمت فالكشف يطبع
 * 4,500 مقابل 7,500 من إجماليات السطور المخزَّنة.
 *
 * بعد: getStockReceiptValueBreakdown هو التعريف الواحد (المستند إن وُجد، وإلا السطور)، ومعاه عدد
 * السطور المستبعدة وأسماءها؛ الشاشة والمساعد والكشف بيقروا منه، وكل واحد بيسمّي المستبعد.
 *
 * ما يقيسه: الحساب، ملخص المساعد، وDOM شاشة الاستلامات وكشف المندوب. ما لا يقيسه: بكسل الشاشة.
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

const DAY = '2026-12-09';
const product = { id: 'p1', name: 'سكر', purchasePrice: 150, salePrice: 200, currentStock: 0, minStock: 0, unit: 'عبوة', tradeName: '', activeIngredient: '', concentration: '', company: '', category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const products = [product];
// استلام v1 مستعاد: ما فيهوش totalValue، قيمته في سطوره.
const v1Receipt = { id: 'r1', representativeId: 'rep1', representativeName: 'مندوب', date: DAY, paidAmount: 0, notes: '', items: [{ productId: 'p1', productName: 'سكر', quantity: 10, unitCost: 1400 }] };
// استلام فيه سطر بلا تكلفة: 3×1500 معروف + 2 بلا تكلفة (إجمالي السطور المخزَّنة 7,500).
const partialReceipt = { id: 'r2', representativeId: 'rep1', representativeName: 'مندوب', date: DAY, paidAmount: 0, notes: '', items: [{ productId: 'p1', productName: 'سكر', quantity: 3, unitCost: 1500 }, { productId: 'p1', productName: 'سكر', quantity: 2, unitCost: null }] };
const data = (receipts) => ({
  products, invoices: [], returns: [], customers: [], representatives: [{ id: 'rep1', name: 'مندوب', phone: '', region: '', balance: 0 }],
  stockReceipts: receipts, payments: [], representativeReturns: [], collections: [], expenses: [], stockMovements: [],
  openingInventoryDocs: [], settings: { currency: 'ج.م' }
});

const stubPath = path.join(ROOT, `.v-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.v-entry-${process.pid}.tsx`);
const bundlePath = path.join(ROOT, `.v-bundle-${process.pid}.mjs`);
fs.writeFileSync(stubPath, `import React from 'react';
export const __fixture: any = { current: null };
const noop = () => undefined;
export function useApp(): any {
  const data = __fixture.current || {};
  return new Proxy({ data }, { get(t: any, prop) { return prop in t ? t[prop] : noop; } });
}
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entryPath, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { __fixture } from ${JSON.stringify('./' + path.basename(stubPath))};
import * as accounting from './src/lib/accounting';
import { runAssistantQuerySync } from './src/lib/ai/queryExecutor';
import StockReceipts from './src/pages/StockReceipts';
import RepresentativeStatement from './src/pages/RepresentativeStatement';

export function breakdown(rec: any, prods: any[]) {
  const fn: any = (accounting as any).getStockReceiptValueBreakdown;
  if (typeof fn !== 'function') throw new Error('غياب: getStockReceiptValueBreakdown مش موجودة في هذه الشجرة');
  return fn(rec, prods);
}
export function receiptValue(rec: any, prods: any[]) { return (accounting as any).getStockReceiptValue(rec, prods); }
export function ask(text: string, d: any) {
  return runAssistantQuerySync(text, d, { now: new Date('2026-12-09T12:00:00Z'), bypassProfitLock: true }).result;
}
export function renderReceipts(d: any) {
  __fixture.current = d;
  return renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(StockReceipts)));
}
export function renderStatement(d: any, repId: string) {
  __fixture.current = d;
  return renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/representatives/' + repId + '/statement'] },
    React.createElement(Routes, null, React.createElement(Route, { path: '/representatives/:id/statement', element: React.createElement(RepresentativeStatement) }))));
}
`);
process.on('exit', () => { for (const p of [stubPath, entryPath, bundlePath]) { try { fs.unlinkSync(p); } catch { /* ignore */ } } });

await esbuild.build({
  entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'alias-app-context', setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); } }]
});
const m = await import(bundlePath);

test('استلام v1 بلا totalValue: القيمة من سطوره = 14,000 لا صفر', () => {
  const b = m.breakdown(v1Receipt, products);
  assert.equal(b.value, 14000, 'قيمة المستند القديم غلط: ' + b.value);
  assert.equal(b.source, 'lines', 'مصدر القيمة مش السطور: ' + b.source);
  assert.equal(b.unknownLines, 0, 'عدّ سطور مجهولة بلا سبب');
});

test('سطر بلا تكلفة: قيمة المستند مجهولة كلها (لا مجموع جزئي ولا صفر) والعدد والأسماء موجودة', () => {
  const b = m.breakdown(partialReceipt, products);
  // tip25 (حكم المالك 17:17): مستند فيه سطر مجهول قيمته مجهولة كلها، لا مجموع جزئي
  assert.equal(b.value, null, 'القيمة المفروض تكون مجهولة: ' + b.value);
  assert.equal(b.source, 'unknown');
  assert.equal(b.unknownLines, 1, 'السطر المجهول مش معدود: ' + b.unknownLines);
  assert.deepEqual(b.unknownNames, ['سكر'], 'السطر المجهول مش مسمّى: ' + JSON.stringify(b.unknownNames));
});

test('ملخص المشتريات في المساعد يقرأ نفس التعريف ويسمّي المستبعد', () => {
  const r = m.ask('ملخص المشتريات', data([partialReceipt]));
  assert.equal(r.intent, 'purchases_summary', 'السؤال ما راحش لملخص المشتريات: ' + r.intent);
  // الحكم الجديد: المستند الوحيد فيه سطر مجهول → قيمته مجهولة، فالمجموع المعلوم صفر ومسمّى
  assert.match(r.summary, /0\.00/, 'قيمة المشتريات غلط: ' + r.summary);
  assert.match(r.summary, /مستبعد/, 'المستبعد مش مسمّى: ' + r.summary);
  const rowValue = r.table && r.table.rows[0][3];
  assert.match(String(rowValue), /غير مقروء/, 'سطر الجدول غلط: ' + rowValue);
});

test('شاشة الاستلامات: قيمة v1 محسوبة 14,000 وبوابة التكلفة مقفولة تخفيها (M04)', () => {
  // القيمة نفسها مثبتة في أول اختبار (breakdown = 14000 من السطور لا صفر).
  // الشاشة قبل فتح كلمة مرور الأرباح لازم تخفي قيمة الشراء — ظهورها هنا تسريب تكلفة.
  const html = m.renderReceipts(data([v1Receipt]));
  assert.ok(!html.includes('14,000.00'), 'قيمة شراء ظاهرة قبل فتح بوابة الأرباح');
  assert.ok(html.includes('مقفول'), 'مفيش علامة قفل على قيمة الاستلام');
});

test('شاشة الاستلامات تسمّي السطر المستبعد', () => {
  const html = m.renderReceipts(data([partialReceipt]));
  assert.ok(html.includes('data-receipt-unknown-lines="1"'), 'مفيش علامة على السطر المستبعد في DOM');
  assert.match(html, /قيمة المستند غير مقروءة/, 'نص «غير مقروء» مش في DOM');
});

test('كشف المندوب يقول «غير معروف» ويسمّي السطر المستبعد', () => {
  const html = m.renderStatement(data([partialReceipt]), 'rep1');
  // حكم المالك (11 ديسمبر): «غير مقروء» لحالة فشل قراءة نص مخزَّن، والقيمة المجهولة اسمها «غير معروف»
  assert.match(html, /غير معروف/, 'الكشف مش بيقول غير معروف');
  assert.ok(!/غير مقروء/.test(html), 'الكشف لسه بيقول غير مقروء على قيمة مجهولة');
  assert.match(html, /سطر بتكلفة غير معروفة خارج قيمة المستند/, 'الكشف مش بيسمّي المستبعد');
});

// tip25 (حكم المالك 17:26): ثلاث حالات مفصولة — المخزَّن المقروء بيكسب، والغياب/الغموض مع
// سطر بلا تكلفة يخلّي المستند مجهولاً، والمستند بلا سطور صفر معلوم.
test('مخزَّنه 900 وفيه سطر «150-200»: المستند معلوم بـ900، والسطر يتسمّى ملاحظة مش إسقاط', () => {
  const rec = { id: 'r9', representativeId: 'rep1', date: DAY, paidAmount: 0, notes: '', totalValue: 900,
    items: [{ productId: 'p1', productName: 'سكر', quantity: 1, unitCost: '150-200' }, { productId: 'p1', productName: 'سكر', quantity: 1, unitCost: 100 }] };
  const b = m.breakdown(rec, products);
  assert.equal(b.value, 900, 'القيمة المفروض تكون المخزَّنة: ' + b.value);
  assert.equal(b.source, 'stored');
  assert.equal(b.excluded, false, 'المستند ما ينفعش يكون مستبعد وهو معلوم');
  assert.equal(b.unknownLines, 1);
  assert.deepEqual(b.unknownNames, ['سكر']);
  const html = m.renderReceipts(data([rec]));
  assert.ok(html.includes('data-receipt-gap-note="1"'), 'ملاحظة السطر الناقص مش في DOM');
  assert.ok(!html.includes('data-receipt-unknown-lines="1"'), 'المستند المعلوم ما يتعرضش «غير مقروء»');
});

test('مخزَّنه صفر وفيه سطر بلا تكلفة: المستند مجهول مش صفر', () => {
  const b = m.breakdown({ ...partialReceipt, totalValue: 0 }, products);
  assert.equal(b.value, null);
  assert.equal(b.excluded, true);
});

test('مستند بلا سطور: صفر معلوم، ومخزَّنه 700 يبقى 700', () => {
  const empty = { id: 'r0', representativeId: 'rep1', date: DAY, paidAmount: 0, notes: '', items: [] };
  const b0 = m.breakdown(empty, products);
  assert.equal(b0.value, 0, 'المستند الفاضي المفروض صفر معلوم: ' + b0.value);
  assert.equal(b0.excluded, false);
  const b700 = m.breakdown({ ...empty, totalValue: 700 }, products);
  assert.equal(b700.value, 700);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
