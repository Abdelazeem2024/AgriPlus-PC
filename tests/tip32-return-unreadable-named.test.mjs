/**
 * Agri Plus — حارس: مرتجع مبلغه غير مقروء لازم يتسمّى، ومش يتحوّل صفر بصامت.
 * بيشغّل شاشة الأرباح الحقيقية (Profits) وكشف حساب العميل الحقيقي (CustomerStatement)
 * على البيانات المخزَّنة فعلاً بعد قراءتها من القاعدة، وبيرندر الورق بمحرك التقارير الحقيقي.
 * التشغيل من جذر الشجرة: node tests/tip32-return-unreadable-named.test.mjs
 */
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, 'x.js'));
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');
const { loadArchiveModule, basePayload } = await import(path.join(ROOT, 'tests/helpers/db-harness.mjs'));

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}\n     ${(e && e.message || String(e)).split('\n').join('\n     ')}`); }
};

const NOW = '2026-12-09T09:00:00.000Z';
const DAY = '2026-12-09';
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const htmlToText = (h) => clean(String(h).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '));

// ── الباقات: صفحة (الأرباح + كشف الحساب) بمحرك ورق مزيّف يمسك الخيارات، ومحرك ورق حقيقي ──
const TMP = path.join(ROOT, 'tests'); // لازم جوه الشجرة عشان require('react') يلاقي node_modules
const stubCtx = path.join(TMP, `.tmp-tip32-ctx-${process.pid}.tsx`);
const stubPdf = path.join(TMP, `.tmp-tip32-pdf-${process.pid}.ts`);
const entry = path.join(TMP, `.tmp-tip32-entry-${process.pid}.tsx`);
const out = path.join(TMP, `.tmp-tip32-page-${process.pid}.cjs`);
const paperEntry = path.join(TMP, `.tmp-tip32-paper-${process.pid}.ts`);
const paperOut = path.join(TMP, `.tmp-tip32-paperout-${process.pid}.cjs`);

fs.writeFileSync(stubCtx, `import React from 'react';
export const __rec: any = { data: null };
const noop = () => undefined;
export function useApp(): any { const api: any = { data: __rec.data || {}, verifyProfitPassword: async () => ({ valid: true }), setProfitPassword: async (_old: any, next: any) => { if (__rec.data && __rec.data.settings) { __rec.data.settings.hasProfitPassword = true; __rec.data.settings.profitPassword = String(next || ''); } return { success: true }; }, resolveMoneyMark: noop }; return new Proxy(api, { get(t: any, p) { return p in t ? t[p] : noop; } }); }
export function AppProvider({ children }: any) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(stubPdf, `export const __paper: any = { printed: [] };
export function printRtlReport(opts: any) { __paper.printed.push(opts); return true; }
export async function exportReportPdf(opts: any) { __paper.printed.push(opts); return { success: true }; }
export async function shareReportPdfWhatsapp(opts: any) { __paper.printed.push(opts); return { success: true }; }
export async function exportPdf(opts: any) { __paper.printed.push(opts); return { success: true }; }
export async function exportArabicTablePdf(opts: any) { __paper.printed.push(opts); return { success: true }; }
export async function buildReportHtml() { return ''; }
export function exportExcel() { return true; }
`);
fs.writeFileSync(entry, `import React from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { __rec } from ${JSON.stringify(stubCtx)};
import { __paper } from ${JSON.stringify(stubPdf)};
import Profits from ${JSON.stringify(path.join(ROOT, 'src/pages/Profits.tsx'))};
import CustomerStatement from ${JSON.stringify(path.join(ROOT, 'src/pages/CustomerStatement.tsx'))};
export { __rec, __paper };
export function setData(d: any) { __rec.data = d; __paper.printed = []; }
export function ProfitsPage() { return React.createElement(MemoryRouter, null, React.createElement(Profits)); }
export function StatementPage() { return React.createElement(MemoryRouter, { initialEntries: ['/customer/c1'] }, React.createElement(Routes, null, React.createElement(Route, { path: '/customer/:id', element: React.createElement(CustomerStatement) }))); }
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
  } }]
});
fs.writeFileSync(paperEntry, `export { buildReportHtml } from ${JSON.stringify(path.join(ROOT, 'src/lib/pdf.ts'))};\n`);
await esbuild.build({
  entryPoints: [paperEntry], bundle: true, format: 'cjs', platform: 'node', outfile: paperOut, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' },
  nodePaths: [path.join(ROOT, 'node_modules')]
});
const page = require(out);
const { buildReportHtml } = require(paperOut);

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

function payloadWithReturn(retTotal) {
  return basePayload({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 20, createdAt: NOW, updatedAt: NOW }],
    customers: [{ id: 'c1', name: 'مزارع', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
    representatives: [],
    invoices: [{
      id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع',
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }],
      subtotal: 1000, discount: 0, total: 1000, notes: '', date: DAY, createdAt: NOW, updatedAt: NOW
    }],
    returns: [{
      id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع',
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 100 }],
      total: retTotal, totalCost: 200, refundAmount: 0, date: DAY, notes: '', createdAt: NOW
    }],
    collections: [], stockMovements: [], inventoryLayers: [], auditLogs: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', hasProfitPassword: false }
  });
}

async function seed(retTotal) {
  const { db } = loadArchiveModule({ tag: 'tip32' + Math.random().toString(36).slice(2, 7) });
  db.initDatabase();
  const saved = db.saveAllData(payloadWithReturn(retTotal), { replaceAll: true, fullRestore: true });
  assert.ok(saved && saved.success, `الحفظ في القاعدة فشل: ${JSON.stringify(saved).slice(0, 200)}`);
  return db.loadAllData();
}

const mount = async (el) => {
  W.document.getElementById('root').innerHTML = '';
  const root = createRoot(W.document.getElementById('root'));
  await act(async () => { root.render(React.createElement(el)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  // بوابة كلمة سر شاشة الأرباح: الشاشة الحقيقية بتطلبها قبل العرض
  // بوابة كلمة السر: التهيئة مالهاش كلمة مرور، فالشاشة بتطلب **تعيين** كلمة (٤ أحرف على الأقل)
  // في خانتين. الحارس كان بيكتب حرف واحد، فالشاشة بترجع نفسها وكل النصوص اللي بيدوّر عليها
  // مكانتش أصلاً موجودة — يعني كان بيقيس بوابة كلمة السر مش شاشة الأرباح. الستوب بقى بيحدّث
  // `hasProfitPassword` زي الستور الحقيقي، وإلا الشاشة تفضل على فرع التعيين حتى بعد النجاح.
  const pws = [...W.document.querySelectorAll('input[type="password"]')];
  if (pws.length) {
    const setter = Object.getOwnPropertyDescriptor(W.HTMLInputElement.prototype, 'value').set;
    for (const el of pws) {
      setter.call(el, '12345678');
      el.dispatchEvent(new W.Event('input', { bubbles: true }));
    }
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    const form = pws[0].closest('form');
    if (form) await act(async () => { form.dispatchEvent(new W.Event('submit', { bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
  }
  return root;
};
const bodyText = () => clean(W.document.body.textContent);
const after = (t, kw, n = 40) => { const i = t.indexOf(kw); return i >= 0 ? t.slice(i + kw.length, i + kw.length + n) : 'مفيش'; };
const money = (s) => { const m = String(s).match(/-?[\d,]+\.\d{2}/); return m ? Number(m[0].replace(/,/g, '')) : null; };

async function readProfits(data) {
  page.setData(data);
  const root = await mount(page.ProfitsPage);
  const t = bodyText();
  const tables = [...W.document.querySelectorAll('table')].map((tb) => ({
    heads: [...tb.querySelectorAll('thead th')].map((th) => clean(th.textContent)),
    rows: [...tb.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => clean(td.textContent)))
  }));
  await act(async () => { root.unmount(); });
  return { t, tables };
}

async function readStatementPaper(data) {
  page.setData(data);
  const root = await mount(page.StatementPage);
  const btn = [...W.document.querySelectorAll('button')].find((b) => /طباعة/.test(clean(b.textContent)));
  if (btn) await act(async () => { btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  const opts = page.__paper.printed[page.__paper.printed.length - 1];
  await act(async () => { root.unmount(); });
  assert.ok(opts, 'زرار الطباعة ما بعتش خيارات الورق');
  const text = htmlToText(await buildReportHtml(opts, false));
  return { opts, text };
}

// ── ١) الضابط: مرتجع بمبلغ سليم ⇒ الربح 300.00 والورق 400.00، ومفيش أي تسمية «غير معروف»
await test('ضابط: مرتجع 400.00 سليم ⇒ صافي الربح 300.00 والورق 400.00 بلا تسميات', async () => {
  const data = await seed(400);
  const { t } = await readProfits(data);
  assert.strictEqual(money(after(t, 'قيمة المرتجعات', 24)), 400, `قيمة المرتجعات غلط: ${after(t, 'قيمة المرتجعات', 24)}`);
  assert.strictEqual(money(after(t, 'صافي الربح', 24)), 300, `صافي الربح غلط: ${after(t, 'صافي الربح', 24)}`);
  assert.ok(!/غير مقروء|غير معروف|مش محسوم/.test(t), 'الشاشة فيها تسمية «غير معروف» والبيانات سليمة');
  const { text, opts } = await readStatementPaper(data);
  assert.strictEqual(opts.balanceSummary.totalReturns, 400, `إجمالي المرتجعات على الورق غلط: ${opts.balanceSummary.totalReturns}`);
  assert.strictEqual(opts.balanceSummary.remaining, 600, `المتبقي على الورق غلط: ${opts.balanceSummary.remaining}`);
  assert.ok(!/غير مقروء|غير معروف|مش محسوم/.test(text), 'الورق فيه تسمية «غير معروف» والبيانات سليمة');
});

// ── ٢) مبلغ غير مقروء ⇒ يتسمّى على الشاشة وعلى الورق، ومش بيتحوّل صفر بصامت
await test('مبلغ غير مقروء ⇒ مسمّى على الشاشة (استبعاد + نص مخزَّن + «غير معروف» على صف الفاتورة)', async () => {
  const data = await seed('غير مقروء');
  const { t, tables } = await readProfits(data);
  assert.ok(t.includes('غير مقروء'), 'الشاشة مش بتطبع النص المخزَّن «غير مقروء»');
  assert.ok(/مستبعد بسبب مبلغ غير مقروء: 1/.test(t), 'مفيش سطر استبعاد «مبلغ غير مقروء: 1»');
  assert.ok(/لم يُحسب أي منها صفراً/.test(t), 'الشاشة مش بتقول إن المستبعد ما اتحسبش صفراً');
  assert.ok(/الأرقام فوق من السجلات المقروءة وحدها/.test(t), 'الرقم الإجمالي مش محدَّد النطاق (المقروء وحده)');
  const invRow = (tables[1] && tables[1].rows[0]) || [];
  const profitCell = invRow[5] || '';
  assert.ok(/غير معروف/.test(profitCell), `ربح الفاتورة مش «غير معروف»: ${JSON.stringify(profitCell)}`);
  assert.strictEqual(money(profitCell), null, `ربح الفاتورة اتكتب رقم: ${JSON.stringify(profitCell)}`);
  const custRow = (tables[0] && tables[0].rows[0]) || [];
  assert.ok((custRow[2] || '').includes('مجهول'), `صف العميل مش مسمّى: ${JSON.stringify(custRow)}`);
});

await test('مبلغ غير مقروء ⇒ على الورق: الصف بنصه المخزَّن + «المتبقي المعروف» + «مش محسوم»', async () => {
  const data = await seed('غير مقروء');
  const { text, opts } = await readStatementPaper(data);
  assert.ok(text.includes('غير مقروء'), 'الورق مش بيطبع النص المخزَّن');
  assert.ok(/مبلغه غير مقروء/.test(text), 'صف المرتجع على الورق مش مسمّى «مبلغه غير مقروء»');
  assert.ok(/لم تُحسب صفراً/.test(text), 'الورق مش بيقول إن المستبعد ما اتحسبش صفراً');
  assert.ok(/مش محسوم/.test(text), 'الورق مش بيقول «مش محسوم»');
  assert.strictEqual(opts.balanceSummary.remainingLabel, 'المتبقي المعروف', `تسمية المتبقي على الورق: ${opts.balanceSummary.remainingLabel}`);
  assert.strictEqual(opts.balanceSummary.totalReturns, 0, `إجمالي المرتجعات على الورق لازم يكون 0 (مستبعد) مش رقم مخترَع: ${opts.balanceSummary.totalReturns}`);
  const retRow = (opts.rows || []).find((r) => /مرتجع/.test(String(r[1])));
  assert.ok(retRow, 'مفيش صف مرتجع على الورق أصلاً');
  assert.ok(/غير مقروء/.test(String(retRow[3])) || /غير مقروء/.test(String(retRow[1])), `صف المرتجع على الورق مش فيه النص المخزَّن: ${JSON.stringify(retRow)}`);
});

try { [stubCtx, stubPdf, entry, out, paperEntry, paperOut].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
