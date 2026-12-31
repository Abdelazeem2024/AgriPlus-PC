/**
 * Agri Plus — حارس ملف Excel اللي بيخرج للمحاسب: بيفتح الملف اللي اتكتب على القرص ويقرا الخلايا.
 * ١) خلية المبلغ غير المقروء لازم تكون «غير مقروء» مش صفر.
 * ٢) خلايا المبالغ لازم تكون أرقام، وإلا SUM في Excel = 0.00 والملف شكله سليم.
 * التشغيل من جذر الشجرة: node tests/tip36-excel-cells.test.mjs
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, 'x.js'));
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');
const XLSX = require(path.join(ROOT, 'node_modules/xlsx'));
const { loadArchiveModule, basePayload } = await import(path.join(ROOT, 'tests/helpers/db-harness.mjs'));

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}\n     ${(e && e.message || String(e)).split('\n').join('\n     ')}`); }
};

const CASE = process.env.TIP36_CASE || '';
const NOW = '2026-12-09T09:00:00.000Z';
const DAY = '2026-12-09';
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

const TMP = path.join(ROOT, 'tests');
const stubCtx = path.join(TMP, `.tmp-tip36-ctx-${process.pid}.tsx`);
const stubPdf = path.join(TMP, `.tmp-tip36-pdf-${process.pid}.ts`);
const entry = path.join(TMP, `.tmp-tip36-entry-${process.pid}.tsx`);
const out = path.join(TMP, `.tmp-tip36-${process.pid}.cjs`);
fs.writeFileSync(stubCtx, `import React from 'react';
export const __rec: any = { data: null };
const noop = () => undefined;
export function useApp(): any { const api: any = { data: __rec.data || {}, resolveMoneyMark: noop, exportToJSONAsync: async () => ({ success: true }) }; return new Proxy(api, { get(t: any, p) { return p in t ? t[p] : noop; } }); }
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
fs.writeFileSync(entry, `import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { __rec } from ${JSON.stringify(stubCtx)};
import Reports from ${JSON.stringify(path.join(ROOT, 'src/pages/Reports.tsx'))};
export function setData(d: any) { __rec.data = d; }
export function ReportsPage() { return React.createElement(MemoryRouter, null, React.createElement(Reports)); }
`);
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react-router-dom', 'xlsx'],
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' },
  nodePaths: [path.join(ROOT, 'node_modules')],
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubCtx }));
    b.onResolve({ filter: /lib\/pdf$/ }, () => ({ path: stubPdf }));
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

/** بيضغط زرار Excel بتاع المبيعات، وبيرجّع خلايا الملف اللي اتكتب فعلاً. */
async function salesFileCells(invoiceTotal) {
  const payload = basePayload({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: NOW, updatedAt: NOW }],
    customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
    representatives: [],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 100, total: invoiceTotal, notes: '', date: DAY, createdAt: NOW, updatedAt: NOW }],
    returns: [], collections: [], stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: [], inventoryLayers: [], auditLogs: [], openingInventoryDocs: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', hasProfitPassword: false }
  });
  const { db } = loadArchiveModule({ tag: 'tip36' + Math.random().toString(36).slice(2, 7) });
  db.initDatabase();
  const saved = db.saveAllData(payload, { replaceAll: true, fullRestore: true });
  assert.ok(saved && saved.success, `الحفظ فشل: ${JSON.stringify(saved).slice(0, 160)}`);
  const data = db.loadAllData();
  page.setData(data);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tip36-'));
  const prevCwd = process.cwd();
  process.chdir(work);
  // ١١ ديسمبر — تعديل مصرَّح على الحارس: `XLSX.writeFile` في المتصفح بينزّل الملف بدل ما يكتبه
  // على القرص (و`window` موجود هنا لأن الشاشة بتترسم في JSDOM)، فالمقاس «ملف على القرص» مستحيل
  // من غير ما نغش. بدل ما نغش في الورك بوك، بنوقف **آخر خطوة بس** (الكتابة)، وبنعمل التصدير
  // الحقيقي بنفس المكتبة: `XLSX.write` ⇒ bytes ⇒ `XLSX.read` ⇒ خلايا. الورك بوك نفسه هو اللي
  // الشاشة بنته، والقراءة قراءة ملف xlsx حقيقي.
  // `XLSX.writeFile` في المتصفح بينده `saveAs` ⇒ `URL.createObjectURL(blob)` + ضغطة على <a>.
  // فبنمسك **البايتات اللي كانت هتنزل** بدل ما نوقف التصدير نفسه.
  const captured = { blob: null, name: null, created: 0, clicked: 0, href: null };
  W.URL.createObjectURL = (b) => { captured.blob = b; captured.created++; return 'blob:tip36'; };
  W.URL.revokeObjectURL = () => {};
  W.HTMLAnchorElement.prototype.click = function () {
    captured.clicked++;
    captured.name = this.download || captured.name;
    captured.href = this.href || captured.href;
  };
  global.URL = W.URL;
  try {
    W.document.getElementById('root').innerHTML = '';
    const root = createRoot(W.document.getElementById('root'));
    await act(async () => { root.render(React.createElement(page.ReportsPage)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    const btn = [...W.document.querySelectorAll('button')].filter((b) => /^Excel$/.test(clean(b.textContent)))[0];
    assert.ok(btn, 'زرار Excel بتاع المبيعات مش موجود');
    await act(async () => { btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    await act(async () => { root.unmount(); });
    // الملف لازم **يوصل للمستخدم**: blob اتعمل، رابط اتحط، ولينك <a download> اتحط واتضغط.
    assert.ok(captured.blob, 'الشاشة ما نادتش تصدير Excel أصلاً (مفيش ملف اتنزّل)');
    assert.ok(captured.created > 0, 'مفيش blob URL اتعمل — الملف ما اتنزّلش');
    assert.ok(captured.clicked > 0, 'لينك التنزيل ما اتحطش/ما اتصغطش — الملف ما وصلش للمستخدم');
    assert.match(String(captured.name || ''), /\.xlsx$/, 'اسم التنزيل مش ملف إكسل: ' + captured.name);
    const bytes = Buffer.from(await captured.blob.arrayBuffer());
    assert.ok(bytes.length > 0, 'الملف اللي اتنزّل صفر بايت');
    fs.writeFileSync(path.join(work, captured.name || 'out.xlsx'), bytes);
    const wb = XLSX.read(bytes, { type: 'buffer' });
    const files = [captured.name || 'out.xlsx'];
    const ws = wb.Sheets[wb.SheetNames[0]];
    return {
      file: files[0],
      raw: XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }),
      shown: XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' })
    };
  } finally { process.chdir(prevCwd); }
}

/** الأعمدة بتتقرا من صف العناوين — مش برقم مكتوب بالإيد (لو الترتيب اتغيّر، الأرقام تتقرا غلط). */
function moneyColumns(headerRow) {
  const names = ['المجموع', 'الخصم', 'الصافي'];
  const cols = names.map((n) => headerRow.findIndex((h) => clean(String(h)) === n));
  assert.ok(cols.every((c) => c >= 0), 'عنوان مبلغ مش موجود في الملف: ' + JSON.stringify(headerRow));
  return cols;
}

if (!CASE) {
  // ١٢ ديسمبر: كل حالة بتتشغّل في عملية ابن، والابن ما بيورثش قناة عدّاد التنفيذ بتاعة البوابة،
  // فالحارس كان بيتقرا «بلا تنفيذ» وهو بينفّذ. الحكم بقى في الأب: خروج بصفر + سطر نتيجة معلَن.
  const { spawnSync } = await import('child_process');
  for (const c of ['unknown', 'clean']) {
    await test(`حالة «${c}»: العملية اللي شغّلت الفحص نجحت وأعلنت نتيجتها`, () => {
      const r = spawnSync(process.execPath, [process.argv[1]], { env: { ...process.env, TIP36_CASE: c }, encoding: 'utf8' });
      const outText = `${r.stdout || ''}${r.stderr || ''}`;
      process.stdout.write(outText);
      assert.strictEqual(r.status, 0, `الحالة «${c}» خرجت بـ${r.status}: ${outText.split('\n').slice(-6).join(' / ')}`);
      assert.match(outText, /النتيجة: 1 ناجح، 0 فاشل/, `الحالة «${c}» ما أعلنتش نتيجة ناجحة: ${outText.split('\n').slice(-6).join(' / ')}`);
    });
  }
  try { [stubCtx, stubPdf, entry, out].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
  console.log(`\nالنتيجة النهائية: ${passed} ناجح، ${failed} فاشل`);
  process.exit(failed ? 1 : 0);
}

if (CASE === 'unknown') await test('خلية المبلغ غير المقروء في الملف = «غير مقروء» مش صفر', async () => {
  const { raw, shown } = await salesFileCells('غير مقروء');
  const cell = raw[1] ? raw[1][5] : '';
  const shownCell = clean(String(shown[1] ? shown[1][5] : ''));
  assert.ok(/غير مقروء/.test(shownCell), `خلية الصافي في الملف: «${shownCell}» — المفروض تسمّي المجهول`);
  assert.notStrictEqual(cell, 0, 'الخلية اتكتبت صفر');
  assert.notStrictEqual(cell, '', 'الخلية فاضية');
  // ١١ ديسمبر (إضافة على الحارس): `SUM` بتتخطى النص بصامت — فلازم سطر استبعاد مكتوب في الورقة.
  const flat = raw.map((r) => r.map((c) => clean(String(c))).join(' | ')).join('\n');
  assert.match(flat, /مستبعد/, 'مفيش سطر استبعاد في الملف — المحاسب هيجمع ويطلع إجمالي ناقص بلا كلمة:\n' + flat.slice(0, 400));
});

if (CASE === 'clean') await test('خلايا المبالغ في ملف Excel أرقام — SUM بتجمع', async () => {
  const { raw } = await salesFileCells(900);
  const cols = moneyColumns(raw[0] || []);
  const row = raw[1] || [];
  const expected = [1000, 100, 900];
  const wrongValue = cols.filter((c, i) => Number(row[c]) !== expected[i]);
  assert.equal(wrongValue.length, 0, 'قيم خلايا المبالغ غلط: ' + JSON.stringify(cols.map((c, i) => ({ col: c, got: row[c], want: expected[i] }))));
  const bad = cols.filter((c) => typeof row[c] !== 'number');
  assert.strictEqual(bad.length, 0, `خلايا مش أرقام: ${JSON.stringify(bad.map((c) => ({ col: c, value: row[c], type: typeof row[c] })))} — أي SUM في Excel هيدّي 0.00 والملف شكله سليم`);
});

try { [stubCtx, stubPdf, entry, out].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
