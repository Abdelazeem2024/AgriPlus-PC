/**
 * tip25 (بند جديد، حكم المالك 10 ديسمبر) — المرتجع التالف مستند تكلفته غير معروفة، ومسمّى على شاشته.
 *
 * المدقّق قاسه: شاشة المرتجعات ما فيها أي ذكر للتلف، والقراءة بتمر على readJsonCell، فمرتجع بنوده
 * ما اتقرأتش بيرجع بلا سطور وبإجماليه 450 — وما ينفعش تفرّقه عن مرتجع ملهوش سطور أصلاً. يعني المحل
 * بيشوف 450 ومفيش حاجة تقول له إن البنود ما اتقرأتش، والربح المعروف كان بيقرأ المرتجع كأنه مقيّم.
 *
 * بعد: getProfitSummary بيعدّه ويسمّيه (damagedReturnCount/Numbers)، وأثره كله خارج الربح المعروف،
 * وشاشة المرتجعات بتحطّ عليه «بنودها لا تُقرأ — تكلفتها غير معروفة». والضابط: مرتجع سليم بقيمته وبلا علامة.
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

const stubPath = path.join(ROOT, `.ret-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.ret-entry-${process.pid}.tsx`);
const bundlePath = path.join(ROOT, `.ret-bundle-${process.pid}.mjs`);
const accOut = path.join(ROOT, `.ret-acc-${process.pid}.mjs`);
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
import { __fixture } from ${JSON.stringify('./' + path.basename(stubPath))};
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import CustomerReturns from './src/pages/CustomerReturns';
import CustomerStatement from './src/pages/CustomerStatement';
export function renderReturns(d: any) {
  __fixture.current = d;
  return renderToStaticMarkup(React.createElement(CustomerReturns));
}
export function renderStatement(d: any, customerId: string) {
  __fixture.current = d;
  return renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/customers/' + customerId + '/statement'] },
    React.createElement(Routes, null, React.createElement(Route, { path: '/customers/:id/statement', element: React.createElement(CustomerStatement) }))));
}
`);
process.on('exit', () => {
  for (const p of [stubPath, entryPath, bundlePath, accOut]) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
});

await esbuild.build({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: accOut, logLevel: 'silent'
});
await esbuild.build({
  entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'alias-app-context', setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); } }]
});
const acc = await import(accOut);
const page = await import(bundlePath);

const DAY = '2026-12-09';
const product = { id: 'p1', name: 'سكر', purchasePrice: 100, salePrice: 150, currentStock: 0, minStock: 0, unit: 'عبوة', tradeName: '', activeIngredient: '', concentration: '', company: '', category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const products = [product];
const invoice = { id: 'i1', number: '1', customerId: 'c1', customerName: 'عميل', date: DAY, type: 'cash',
  items: [{ productId: 'p1', productName: 'سكر', quantity: 3, unitPrice: 150, total: 450, costAtSale: 100 }],
  subtotal: 450, discount: 0, total: 450, paidAmount: 0, status: 'confirmed', createdAt: DAY };
// مرتجع تالف: بنوده ما اتقرأتش فالسطور فاضية والإجمالي مخزَّن 450.
const damagedReturn = { id: 'r1', number: 'RET-1', customerId: 'c1', customerName: 'عميل', date: DAY, items: [], subtotal: 450, total: 450, refundAmount: 0, status: 'confirmed', createdAt: DAY, dataDamaged: true };
const soundReturn = { id: 'r2', number: 'RET-2', customerId: 'c1', customerName: 'عميل', date: DAY, items: [{ productId: 'p1', productName: 'سكر', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }], subtotal: 150, total: 150, refundAmount: 0, status: 'confirmed', createdAt: DAY };
const data = (returns) => ({ products, invoices: [invoice], returns, customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', balance: 0, createdAt: DAY, updatedAt: DAY }], representatives: [], stockReceipts: [], payments: [], collections: [], expenses: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [], settings: { currency: 'ج.م' } });

test('المرتجع التالف: معدود ومسمّى، وأثره خارج الربح المعروف', () => {
  const sum = acc.getProfitSummary([invoice], [damagedReturn], products);
  assert.equal(sum.damagedReturnCount, 1, 'المرتجع التالف مش معدود: ' + sum.damagedReturnCount);
  assert.deepEqual(sum.damagedReturnNumbers, ['RET-1'], 'المرتجع التالف مش مسمّى: ' + JSON.stringify(sum.damagedReturnNumbers));
  assert.equal(sum.unknownCostLines, 1, 'المرتجع التالف مش معدود كبند مجهول: ' + sum.unknownCostLines);
  // صافي الربح قبل التمييز: 450 - 300 - 450 + 0 = -300 ؛ والربح المعروف بيرجّع أثر المرتجع كله (450)
  // تعديل مقصود ١٢/١٢: بعد TX-04 `netProfit` هو الربح المؤكد (−300 + 450 أثر المرتجع = 150)،
  // والخام اسمه `netProfitIncludingUnknown` (−300). الشرط زي ما هو: أثر المرتجع التالف خارج
  // الربح المؤكد ومعدود ومسمّى.
  assert.equal(sum.netProfit, 150, 'الربح المؤكد غلط: ' + sum.netProfit);
  assert.equal(sum.netProfitIncludingUnknown, -300, 'المعادلة الخام اتغيّرت: ' + sum.netProfitIncludingUnknown);
  assert.equal(sum.knownNetProfit, 150, 'الربح المعروف لسه شامل أثر المرتجع التالف: ' + sum.knownNetProfit);
});

test('ضابط: مرتجع سليم — قيمته محسوبة في الربح المعروف وبلا تسمية تلف', () => {
  const sum = acc.getProfitSummary([invoice], [soundReturn], products);
  assert.equal(sum.damagedReturnCount, 0, 'مرتجع سليم معدود تالفاً');
  assert.equal(sum.unknownCostLines, 0, 'مرتجع سليم معدود مجهولاً');
  // 450 - 300 - 150 + 100 = 100
  assert.equal(sum.knownNetProfit, 100, 'الربح المعروف في المرتجع السليم غلط: ' + sum.knownNetProfit);
  assert.equal(sum.netProfit, sum.knownNetProfit, 'مرتجع سليم أحدث فرقاً بين الصافي والمعروف');
});

test('شاشة المرتجعات: المرتجع التالف عليه علامة «بنودها لا تُقرأ»', () => {
  const html = page.renderReturns(data([damagedReturn]));
  assert.ok(html.includes('data-damaged-return="1"'), 'مفيش علامة على المرتجع التالف في DOM');
  assert.match(html, /بنودها لا تُقرأ — تكلفتها غير معروفة/, 'نص العلامة مش في DOM');
  assert.match(html, /450\.00/, 'قيمة المرتجع مش ظاهرة');
});

test('ضابط: المرتجع السليم بيطلع بقيمته وبلا علامة', () => {
  const html = page.renderReturns(data([soundReturn]));
  assert.ok(!html.includes('data-damaged-return="1"'), 'علامة تلف على مرتجع سليم');
  assert.match(html, /150\.00/, 'قيمة المرتجع السليم مش ظاهرة');
});

test('كشف حساب العميل: المرتجع التالف مسمّى على الكشف', () => {
  const html = page.renderStatement(data([damagedReturn]), 'c1');
  assert.ok(html.includes('data-damaged-return="1"'), 'مفيش علامة على المرتجع التالف في DOM الكشف');
  assert.match(html, /بنودها لا تُقرأ/, 'نص التلف مش على الكشف');
  assert.match(html, /450\.00/, 'قيمة المرتجع مش ظاهرة على الكشف');
});

test('ضابط: كشف حساب بمرتجع سليم — بلا علامة تلف', () => {
  const html = page.renderStatement(data([soundReturn]), 'c1');
  assert.ok(!html.includes('data-damaged-return="1"'), 'علامة تلف على مرتجع سليم في الكشف');
  assert.match(html, /150\.00/, 'قيمة المرتجع السليم مش ظاهرة');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
