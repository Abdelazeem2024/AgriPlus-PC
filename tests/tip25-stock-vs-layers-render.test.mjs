/**
 * tip25 (بند E) — الرصيد مقابل الطبقات على الشاشتين، مقيساً على DOM مُنتَج لا على نص المصدر.
 *
 * الشاشتان بتقرأوا البيانات من useApp؛ الاختبار بيستبدل وحدة الـ context بوحدة بتسلّم نفس التركيبة
 * (سكر رصيده 10 وطبقاته 0، مبيد رصيده 5 وطبقاته 5) وبيرندر الصفحتين بـ renderToStaticMarkup،
 * وبيدقّق على الـ HTML الناتج: العنصر بسمته ونصه العربي، والعلامة على الصنف نفسه.
 *
 * ده مستوى DOM مش مستوى بكسل: بيثبت إن العنصر بيتولّد بمحتواه الصح، ومش بيثبت الشكل ولا التخطيط.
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
const product = (id, name, currentStock) => ({
  id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
  purchasePrice: 100, salePrice: 150, minStock: 0, currentStock, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY
});
const baseData = {
  products: [product('p1', 'سكر', 10), product('p2', 'مبيد', 5)],
  inventoryLayers: [{ id: 'l1', productId: 'p2', quantity: 5, unitCost: 100, date: DAY }],
  invoices: [], returns: [], customers: [], representatives: [], repReturns: [], collections: [],
  payments: [], expenses: [], stockReceipts: [], stockMovements: [], openingInventoryDocs: [],
  settings: { currency: 'ج.م' }, suppliers: []
};
const matchedData = { ...baseData, products: [product('p2', 'مبيد', 5)] };

// وحدة context بديلة: نفس الواجهة، بيانات من التركيبة، وأي دالة أخرى noop.
const stubPath = path.join(ROOT, `.render-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.render-entry-${process.pid}.tsx`);
const bundlePath = path.join(ROOT, `.render-bundle-${process.pid}.mjs`);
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
import Reports from ${JSON.stringify('./src/pages/Reports')};
import Products from ${JSON.stringify('./src/pages/Products')};
export function render(which: 'reports' | 'products', data: any) {
  __fixture.current = data;
  const Comp: any = which === 'reports' ? Reports : Products;
  return renderToStaticMarkup(React.createElement(Comp));
}
`);
process.on('exit', () => {
  for (const p of [stubPath, entryPath, bundlePath]) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
});

await esbuild.build({
  entryPoints: [entryPath],
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'alias-app-context',
    setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); }
  }]
});
const { render } = await import(bundlePath);

test('شاشة التقارير: عنصر stock-vs-layers بيتولّد بنصه وأرقامه', () => {
  const html = render('reports', baseData);
  assert.ok(html.includes('data-integrity-finding="stock-vs-layers"'), 'مفيش عنصر finding في DOM التقارير');
  assert.match(html, /رصيد الصنف لا يطابق مجموع كميات طبقاته/, 'عنوان العنصر مش في DOM');
  assert.match(html, /10\.00/, 'الفرق مش معروض في DOM');
  assert.match(html, /سكر/, 'اسم الصنف مش في DOM');
});

test('شاشة الأصناف: بانر + علامة على الصنف نفسه', () => {
  const html = render('products', baseData);
  assert.ok(html.includes('data-integrity-finding="stock-vs-layers"'), 'مفيش بانر في DOM الأصناف');
  assert.ok(html.includes('data-stock-drift="1"'), 'مفيش علامة على الصنف في DOM');
  assert.match(html, /1 صنف رصيده لا يطابق مجموع كميات طبقاته/, 'نص البانر مش في DOM');
});

test('ضابط: بلا فرق، الشاشتان ما فيهمش finding ولا علامة', () => {
  const reports = render('reports', matchedData);
  const products = render('products', matchedData);
  assert.ok(!reports.includes('data-integrity-finding="stock-vs-layers"'), 'التقارير عرضت finding بلا فرق');
  assert.ok(!products.includes('data-integrity-finding="stock-vs-layers"'), 'الأصناف عرضت بانر بلا فرق');
  assert.ok(!products.includes('data-stock-drift="1"'), 'الأصناف علّمت صنفاً مطابقاً');
});

test('طبقة صنف اتمسح: الشاشتان بتسمّياها في DOM (D3)', () => {
  // الأصناف الموجودة مطابقة تماماً، والفرق كله في طبقة صنف غير موجود.
  const orphanData = {
    ...baseData,
    products: [product('p2', 'مبيد', 5)],
    inventoryLayers: [{ id: 'l1', productId: 'p2', quantity: 5, unitCost: 100, date: DAY }, { id: 'l9', productId: 'p9', quantity: 4, unitCost: 100, date: DAY }]
  };
  const reports = render('reports', orphanData);
  assert.ok(reports.includes('data-integrity-finding="stock-vs-layers"'), 'التقارير ما عرضتش finding رغم وجود طبقة يتيمة');
  assert.match(reports, /1 طبقة لصنف غير موجود/, 'التقارير مش بتسمّي الطبقة اليتيمة');
  const products = render('products', orphanData);
  assert.ok(products.includes('data-orphan-layers="1"'), 'الأصناف مش بتسمّي الطبقة اليتيمة');
});

test('طبقات يتيمة وحدها: العنوان بيقول الحقيقة، مش «0 صنف — 0.00»', () => {
  const orphanOnly = {
    ...baseData,
    products: [product('p2', 'مبيد', 5)],
    inventoryLayers: [{ id: 'l1', productId: 'p2', quantity: 5, unitCost: 100, date: DAY }, { id: 'l9', productId: 'p9', quantity: 4, unitCost: 100, date: DAY }]
  };
  const html = render('products', orphanOnly);
  assert.ok(html.includes('data-integrity-finding="stock-vs-layers"'), 'مفيش بانر');
  assert.ok(!/0 صنف رصيده لا يطابق/.test(html), 'العنوان لسه بيقول 0 صنف');
  assert.ok(!/فرق إجمالي 0\.00/.test(html), 'العنوان لسه بيقول فرق 0.00');
  assert.match(html, /1 طبقة لصنف غير موجود في قائمة الأصناف، بكمية 4\.00/, 'الطبقة اليتيمة مش في العنوان');
});

test('ضابط: صنف عليه فرق فعلي — العنوان بيرجع لعنوان الأصناف', () => {
  const html = render('products', baseData);
  assert.match(html, /1 صنف رصيده لا يطابق مجموع كميات طبقاته — فرق إجمالي 10\.00/, 'عنوان الأصناف اختفى');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
