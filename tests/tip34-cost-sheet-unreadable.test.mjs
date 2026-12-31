/**
 * Agri Plus — حارس ورقة «تكلفة المبيعات وتقييم المخزون»: الفاتورة اللي مبلغها غير مقروء.
 * الورقة اللي بتروح للمحاسب ما تطبعش «تكلفة المبيعات 0.00» وهي مستبعدة، وما تقولش «لا سطور مستبعدة».
 * الحارس بيضغط زرار «طباعة / PDF» الحقيقي في صفحة التقارير وبيقيس خيارات الورقة نفسها.
 * التشغيل من جذر الشجرة: node tests/tip34-cost-sheet-unreadable.test.mjs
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

const TMP = path.join(ROOT, 'tests');
const stubCtx = path.join(TMP, `.tmp-tip34-ctx-${process.pid}.tsx`);
const stubPdf = path.join(TMP, `.tmp-tip34-pdf-${process.pid}.ts`);
const stubXlsx = path.join(TMP, `.tmp-tip34-xlsx-${process.pid}.ts`);
const entry = path.join(TMP, `.tmp-tip34-entry-${process.pid}.tsx`);
const out = path.join(TMP, `.tmp-tip34-page-${process.pid}.cjs`);
fs.writeFileSync(stubCtx, `import React from 'react';
export const __rec: any = { data: null };
const noop = () => undefined;
export function useApp(): any { const api: any = { data: __rec.data || {}, resolveMoneyMark: noop, exportToJSONAsync: async () => ({ success: true }), verifyProfitPassword: async (p: string) => ({ valid: p === 'shop-pass-1', hasPassword: true }), setProfitPassword: async () => ({ success: true }) }; return new Proxy(api, { get(t: any, p) { return p in t ? t[p] : noop; } }); }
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
export function setData(d: any) { __rec.data = d; __pdf.calls = []; }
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

const dataFor = (invoiceTotal) => basePayload({
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: NOW, updatedAt: NOW }],
  customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
  representatives: [{ id: 'r1', name: 'أحمد مندوب', phone: '', company: 'شركة النيل', region: '', notes: '', createdAt: NOW, updatedAt: NOW }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 0, total: invoiceTotal, notes: '', date: DAY, createdAt: NOW, updatedAt: NOW }],
  returns: [{ id: 'rt1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }], total: 200, totalCost: 100, refundAmount: 0, date: DAY, notes: '', createdAt: NOW }],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع', amount: 300, date: DAY, notes: '', createdAt: NOW }],
  stockReceipts: [{ id: 'sr1', receiptNumber: 'SR-1', representativeId: 'r1', representativeName: 'أحمد مندوب', company: 'شركة النيل', date: DAY, items: [{ productId: 'p1', productName: 'مبيد', unit: 'عبوة', quantity: 10, unitCost: 120, total: 1200, costUnknown: false }], notes: '', createdAt: NOW, updatedAt: NOW }],
  representativeReturns: [], payments: [],
  stockMovements: [], inventoryLayers: [], auditLogs: [], openingInventoryDocs: [],
  settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: 'shop-pass-1', hasProfitPassword: true }
});

/** بيضغط زرار «طباعة / PDF» اللي جنب عنوان ورقة التكلفة، ويرجّع خيارات الورقة. */
async function costSheetPaper(invoiceTotal) {
  const { db } = loadArchiveModule({ tag: 'tip34' + Math.random().toString(36).slice(2, 7) });
  db.initDatabase();
  const saved = db.saveAllData(dataFor(invoiceTotal), { replaceAll: true, fullRestore: true });
  assert.ok(saved && saved.success, `الحفظ فشل: ${JSON.stringify(saved).slice(0, 200)}`);
  const data = db.loadAllData();
  page.setData(data);
  W.document.getElementById('root').innerHTML = '';
  const root = createRoot(W.document.getElementById('root'));
  await act(async () => { root.render(React.createElement(page.ReportsPage)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  // M04: ورقة التكلفة ورا بوابة كلمة مرور الأرباح — الفتح من واجهتها الحقيقية
  const pwInputs = [...W.document.querySelectorAll('input[type="password"]')];
  assert.ok(pwInputs.length > 0, 'بوابة كلمة مرور الأرباح مش ظاهرة في التقارير');
  const setVal = Object.getOwnPropertyDescriptor(W.HTMLInputElement.prototype, 'value').set;
  await act(async () => {
    for (const input of pwInputs) { setVal.call(input, 'shop-pass-1'); input.dispatchEvent(new W.Event('input', { bubbles: true })); }
  });
  const openBtn = [...W.document.querySelectorAll('button')].find((b) => /^(فتح|تعيين وفتح)$/.test(clean(b.textContent)));
  assert.ok(openBtn, 'زرار فتح بوابة الأرباح مش موجود');
  await act(async () => { openBtn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  const titleEl = [...W.document.querySelectorAll('p')].find((p) => /ورقة تكلفة المبيعات وتقييم المخزون/.test(clean(p.textContent)));
  assert.ok(titleEl, 'عنوان ورقة التكلفة مش موجود في صفحة التقارير');
  const box = titleEl.parentElement;
  const btn = [...box.querySelectorAll('button')].find((b) => /طباعة/.test(clean(b.textContent)));
  assert.ok(btn, 'زرار طباعة ورقة التكلفة مش موجود');
  await act(async () => { btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  const opts = page.__pdf.calls[page.__pdf.calls.length - 1];
  await act(async () => { root.unmount(); });
  assert.ok(opts, 'الزرار ما بعتش خيارات الورقة');
  const costRow = (opts.rows || []).find((r) => clean(String(r[0])) === 'تكلفة المبيعات');
  assert.ok(costRow, `مفيش صف «تكلفة المبيعات» على الورق: ${JSON.stringify((opts.rows || []).slice(0, 3))}`);
  return { opts, costValue: clean(String(costRow[1])), notes: (opts.notes || []).map(clean) };
}

const CASE = process.env.TIP34_CASE || '';
if (!CASE) {
  // القاعدة بتتحمّل مرة واحدة في العملية، فكل حالة في عملية لوحدها.
  // ١٢ ديسمبر: الحالات بتتشغّل في عمليات ابن، والابن ما بيورثش قناة عدّاد التنفيذ بتاعة البوابة،
  // فالحارس ده كان بيتقرا «بلا تنفيذ» وهو بينفّذ. الحكم بقى في الأب: بيفحص خروج كل حالة
  // وبيفحص سطر نتيجتها المطبوع، فحالة بتخرج بصفر وبلا حكم تبقى فاشلة مش ناجحة.
  const { spawnSync } = await import('child_process');
  for (const c of ['unreadable', 'clean']) {
    await test(`حالة «${c}»: العملية اللي شغّلت الفحص نجحت وأعلنت نتيجتها`, () => {
      const r = spawnSync(process.execPath, [process.argv[1]], { env: { ...process.env, TIP34_CASE: c }, encoding: 'utf8' });
      const outText = `${r.stdout || ''}${r.stderr || ''}`;
      process.stdout.write(outText);
      assert.strictEqual(r.status, 0, `الحالة «${c}» خرجت بـ${r.status}: ${outText.split('\n').slice(-6).join(' / ')}`);
      assert.match(outText, /النتيجة: 1 ناجح، 0 فاشل/, `الحالة «${c}» ما أعلنتش نتيجة ناجحة: ${outText.split('\n').slice(-6).join(' / ')}`);
    });
  }
  try { [stubCtx, stubPdf, stubXlsx, entry, out].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
  console.log(`\nالنتيجة النهائية: ${passed} ناجح، ${failed} فاشل`);
  process.exit(failed ? 1 : 0);
}

// ── ١) الحالة اللي كانت بتكذب: فاتورة مبلغها غير مقروء
if (CASE === 'unreadable') await test('فاتورة مبلغها غير مقروء ⇒ تكلفة المبيعات مش 0.00 والملاحظة مش «لا سطور مستبعدة»', async () => {
  const { costValue, notes } = await costSheetPaper('غير مقروء');
  // الحكم على سطر «تكلفة المبيعات» وحده — «بضاعة أول المدة: لا سطور مستبعدة» سطر تاني ومش موضوع الحارس
  const lies = notes.filter((n) => /^تكلفة المبيعات:/.test(n) && /لا سطور مستبعدة/.test(n));
  assert.strictEqual(lies.length, 0, `الورقة لسه بتقول «لا سطور مستبعدة» وهي فيه فاتورة مستبعدة: ${JSON.stringify(lies)}`);
  assert.ok(!/^0\.00\s*ج\.م$/.test(costValue), `تكلفة المبيعات اطبعتب «${costValue}» والفاتورة مستبعدة — المفروض «غير معروف» أو عليها علامة`);
  assert.ok(/غير معروف|~|\+/.test(costValue), `تكلفة المبيعات «${costValue}» مش مسمّاة`);
  assert.ok(notes.some((n) => /غير مقروء/.test(n)), `مفيش ملاحظة على الورقة بتسمّي المبلغ غير المقروء: ${JSON.stringify(notes)}`);
});

// ── ٢) الضابط: البيانات سليمة ⇒ نفس اللي كان صح ما اتكسرش
if (CASE === 'clean') await test('ضابط: فاتورة سليمة ⇒ تكلفة المبيعات 500.00 والملاحظة بتقول مفيش استبعاد', async () => {
  const { costValue, notes } = await costSheetPaper(1000);
  assert.strictEqual(costValue, '500.00 ج.م', `تكلفة المبيعات في الحالة السليمة: «${costValue}»`);
  assert.ok(notes.some((n) => /^تكلفة المبيعات:/.test(n) && /لا سطور مستبعدة/.test(n)), `الملاحظة في الحالة السليمة اتغيرت: ${JSON.stringify(notes)}`);
  assert.ok(!notes.some((n) => /غير مقروء/.test(n)), 'الورقة بتسمّي «غير مقروء» والبيانات سليمة');
});

try { [stubCtx, stubPdf, stubXlsx, entry, out].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
