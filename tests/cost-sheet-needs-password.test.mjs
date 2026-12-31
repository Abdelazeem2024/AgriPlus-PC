/**
 * ورقة «تكلفة المبيعات وتقييم المخزون» ما تتطبعش من التقارير بلا كلمة سر.
 * المقيس على 1.7.30 (قارئ M): الزرار في Reports.tsx بيطبع على طول — تكلفة 800.00 ومبيعات 1,100.00
 * ⇒ الربح 300.00 ظاهر لأي موظف بلا أي كلمة سر. صفحة الأرباح بس هي اللي كانت مقفولة.
 */
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, 'x.js'));
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');
const { basePayload } = await import(path.join(ROOT, 'tests/helpers/db-harness.mjs'));

const TMP = path.join(ROOT, 'tests');
const stubCtx = path.join(TMP, `.tmp-costlock-ctx-${process.pid}.tsx`);
const stubPdf = path.join(TMP, `.tmp-costlock-pdf-${process.pid}.ts`);
const stubXlsx = path.join(TMP, `.tmp-costlock-xlsx-${process.pid}.ts`);
const entry = path.join(TMP, `.tmp-costlock-entry-${process.pid}.tsx`);
const out = path.join(TMP, `.tmp-costlock-page-${process.pid}.cjs`);
fs.writeFileSync(stubCtx, `import React from 'react';
export const __rec: any = { data: null, password: '4321', verifyCalls: 0 };
const noop = () => undefined;
export function useApp(): any {
  const api: any = {
    data: __rec.data || {},
    resolveMoneyMark: noop,
    exportToJSONAsync: async () => ({ success: true }),
    verifyProfitPassword: async (p: string) => { __rec.verifyCalls += 1; return { valid: p === __rec.password, hasPassword: true }; }
  };
  return new Proxy(api, { get(t: any, p) { return p in t ? t[p] : noop; } });
}
export function AppProvider({ children }: any) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(stubPdf, `export const __pdf: any = { calls: [] };
export async function exportArabicTablePdf(opts: any) { __pdf.calls.push(opts); return { success: true }; }
export async function exportReportPdf(opts: any) { __pdf.calls.push(opts); return { success: true }; }
export async function shareReportPdfWhatsapp(opts: any) { __pdf.calls.push(opts); return { success: true }; }
export async function printRtlReport(opts: any) { __pdf.calls.push(opts); return true; }
export async function buildReportHtml() { return ''; }
export function exportExcel() { return true; }
`);
fs.writeFileSync(stubXlsx, `export const utils = { aoa_to_sheet(r: any) { return { rows: r }; }, book_new() { return { sheets: [] }; }, book_append_sheet() { return true; } };
export function writeFile() { return true; }
`);
fs.writeFileSync(entry, `import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { __rec } from ${JSON.stringify(stubCtx)};
import { __pdf } from ${JSON.stringify(stubPdf)};
import Reports from ${JSON.stringify(path.join(ROOT, 'src/pages/Reports.tsx'))};
export { __rec, __pdf };
export function setData(d: any) { __rec.data = d; __pdf.calls = []; __rec.verifyCalls = 0; }
export function ReportsPage() { return React.createElement(MemoryRouter, null, React.createElement(Reports)); }
`);
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react-router-dom'],
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' },
  nodePaths: [path.join(ROOT, 'node_modules')],
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubCtx }));
    b.onResolve({ filter: /lib\/pdf$/ }, () => ({ path: stubPdf }));
    b.onResolve({ filter: /^xlsx$/ }, () => ({ path: stubXlsx }));
  } }]
});
const page = require(out);

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const W = dom.window;
global.window = W; global.document = W.document;
try { Object.defineProperty(global, 'navigator', { value: W.navigator, configurable: true }); } catch { /* ignore */ }
global.HTMLElement = W.HTMLElement; global.HTMLInputElement = W.HTMLInputElement;
global.Event = W.Event; global.MouseEvent = W.MouseEvent; global.Node = W.Node;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { createRoot } = require('react-dom/client');
const act = React.act;

const NOW = '2026-12-09T09:00:00.000Z';
const DAY = '2026-12-09';
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

const dataFor = (withPassword) => basePayload({
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: NOW, updatedAt: NOW }],
  customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: DAY, createdAt: NOW, updatedAt: NOW }],
  collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
  stockMovements: [], inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], representatives: [],
  settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', hasProfitPassword: withPassword, profitPassword: withPassword ? 'scrypt:abc' : '' }
});

async function renderAndClick(withPassword) {
  page.setData(dataFor(withPassword));
  W.document.getElementById('root').innerHTML = '';
  const root = createRoot(W.document.getElementById('root'));
  await act(async () => { root.render(React.createElement(page.ReportsPage)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
  const titleEl = [...W.document.querySelectorAll('p')].find((p) => /ورقة تكلفة المبيعات وتقييم المخزون/.test(clean(p.textContent)));
  assert.ok(titleEl, 'عنوان ورقة التكلفة مش موجود في صفحة التقارير');
  const box = titleEl.parentElement.parentElement;
  const btn = [...box.querySelectorAll('button')].find((b) => /طباعة/.test(clean(b.textContent)));
  assert.ok(btn, 'زرار طباعة ورقة التكلفة مش موجود');
  await act(async () => { btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  return { root, box };
}

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}\n     ${(e && e.message || String(e)).split('\n').join('\n     ')}`); }
};

await test('١) كلمة سر مضبوطة ⇒ الزرار ما بيطبعش قبل ما تتكتب', async () => {
  const { root } = await renderAndClick(true);
  assert.equal(page.__pdf.calls.length, 0, 'الورقة اتطبعتب بلا كلمة سر');
  const lock = W.document.querySelector('[data-cost-sheet-lock="1"]');
  assert.ok(lock, 'مفيش خانة كلمة سر ظاهرة');
  await act(async () => { root.unmount(); });
});

await test('٢) كلمة سر غلط ⇒ ما بتفتحش', async () => {
  const { root, box } = await renderAndClick(true);
  const input = box.querySelector('input[type="password"]');
  assert.ok(input, 'مفيش خانة كلمة سر');
  const setter = Object.getOwnPropertyDescriptor(W.HTMLInputElement.prototype, 'value').set;
  await act(async () => { setter.call(input, 'غلط'); input.dispatchEvent(new W.Event('input', { bubbles: true })); });
  const openBtn = [...box.querySelectorAll('button')].find((b) => /فتح الورقة/.test(clean(b.textContent)));
  assert.ok(openBtn, 'مفيش زرار فتح الورقة');
  await act(async () => { openBtn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  assert.equal(page.__pdf.calls.length, 0, 'الورقة اتطبعتب بكلمة سر غلط');
  await act(async () => { root.unmount(); });
});

await test('٣) كلمة سر صح ⇒ الورقة بتتطبع', async () => {
  const { root, box } = await renderAndClick(true);
  const input = box.querySelector('input[type="password"]');
  const setter = Object.getOwnPropertyDescriptor(W.HTMLInputElement.prototype, 'value').set;
  await act(async () => { setter.call(input, '4321'); input.dispatchEvent(new W.Event('input', { bubbles: true })); });
  const openBtn = [...box.querySelectorAll('button')].find((b) => /فتح الورقة/.test(clean(b.textContent)));
  await act(async () => { openBtn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  assert.ok(page.__pdf.calls.length >= 1, 'الورقة ما اتطبعتش بكلمة السر الصح');
  await act(async () => { root.unmount(); });
});

await test('٤) مفيش كلمة سر مضبوطة ⇒ إعداد/قفل، ما بيطبعش', async () => {
  const { root } = await renderAndClick(false);
  assert.equal(page.__pdf.calls.length, 0, 'الورقة اتطبعت بلا كلمة سر مضبوطة');
  await act(async () => { root.unmount(); });
});

try { [stubCtx, stubPdf, stubXlsx, entry, out].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
