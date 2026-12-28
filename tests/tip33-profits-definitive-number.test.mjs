/**
 * Agri Plus — حارس: الرقم القاطع على شاشة الأرباح ما يظهرش وهو ناقص.
 * القاعدة: لو فيه مجهول بيدخل في الرقم، الرقم نفسه لازم يقول «غير معروف» أو يشيل علامة عليه
 * (~ أو + أو —)، مش رقم عادي وتسمية في سطر تحته.
 * بيشغّل شاشة الأرباح الحقيقية على القاعدة الحقيقية (حفظ ثم قراءة).
 * التشغيل من جذر الشجرة: node tests/tip33-profits-definitive-number.test.mjs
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
const stub = path.join(TMP, `.tmp-tip33-ctx-${process.pid}.tsx`);
const entry = path.join(TMP, `.tmp-tip33-entry-${process.pid}.tsx`);
const out = path.join(TMP, `.tmp-tip33-page-${process.pid}.cjs`);
fs.writeFileSync(stub, `import React from 'react';
export const __rec: any = { data: null };
const noop = () => undefined;
export function useApp(): any { const api: any = { data: __rec.data || {}, verifyProfitPassword: async () => ({ valid: true }), setProfitPassword: async () => ({ success: true }), resolveMoneyMark: noop }; return new Proxy(api, { get(t: any, p) { return p in t ? t[p] : noop; } }); }
export function AppProvider({ children }: any) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entry, `import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { __rec } from ${JSON.stringify(stub)};
import Profits from ${JSON.stringify(path.join(ROOT, 'src/pages/Profits.tsx'))};
export function setData(d: any) { __rec.data = d; }
export function ProfitsPage() { return React.createElement(MemoryRouter, null, React.createElement(Profits)); }
`);
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react-router-dom'],
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' },
  nodePaths: [path.join(ROOT, 'node_modules')],
  plugins: [{ name: 'stub-ctx', setup(b) { b.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stub })); } }]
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

const LABELS = {
  sales: 'إجمالي المبيعات',
  cost: 'تكلفة المبيعات (FIFO)',
  returns: 'قيمة المرتجعات',
  returnsCost: 'تكلفة المرتجعات (معكوسة)',
  profit: 'صافي الربح',
  ratio: 'نسبة الربح الإجمالي (قبل المصروفات)'
};

function payloadFor(sc) {
  const invTotal = sc === 'invUnreadable' ? 'غير مقروء' : 1000;
  const costAtSale = sc === 'costUnknown' ? null : 100;
  return basePayload({
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 20, createdAt: NOW, updatedAt: NOW }],
    customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
    representatives: [],
    invoices: [{
      id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع',
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale }],
      subtotal: invTotal, discount: 0, total: invTotal, notes: '', date: DAY, createdAt: NOW, updatedAt: NOW
    }],
    returns: sc === 'returnUnreadable' ? [{
      id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع',
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: 100 }],
      total: 'غير مقروء', totalCost: 200, refundAmount: 0, date: DAY, notes: '', createdAt: NOW
    }] : [],
    collections: [], stockMovements: [], inventoryLayers: [], auditLogs: [],
    // قرار المالك ١٤ ديسمبر: مفيش كلمة سر افتراضية، وأول فتح = تعيين إجباري. الحارس ده بيقيس
    // أرقام الصفحة، فبيدخل من باب «كلمة معيَّنة + فتح ناجح» (الستّاب بيرد valid) مش من باب التعيين.
    // كلمة معيَّنة فعلاً في القاعدة (`profit_password`) — `hasProfitPassword` بتتحسب منها عند التحميل
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: 'Test12345' }
  });
}

async function seed(sc) {
  const { db } = loadArchiveModule({ tag: 'tip33' + Math.random().toString(36).slice(2, 7) });
  db.initDatabase();
  const saved = db.saveAllData(payloadFor(sc), { replaceAll: true, fullRestore: true });
  assert.ok(saved && saved.success, `الحفظ فشل: ${JSON.stringify(saved).slice(0, 200)}`);
  return db.loadAllData();
}

/** نص الرقم في كارت معيّن — العنصر اللي جنب العنوان مباشرة، مش نص الصفحة. */
function cardValue(label) {
  const ps = [...W.document.querySelectorAll('p')];
  const idx = ps.findIndex((p) => clean(p.textContent).startsWith(label));
  if (idx < 0) return null;
  const valueEl = ps[idx + 1];
  return valueEl ? clean(valueEl.textContent) : null;
}

async function readCards(sc) {
  const data = await seed(sc);
  page.setData(data);
  W.document.getElementById('root').innerHTML = '';
  const root = createRoot(W.document.getElementById('root'));
  await act(async () => { root.render(React.createElement(page.ProfitsPage)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  // قرار المالك ١٤ ديسمبر: مفيش كلمة سر افتراضية — أول فتح = تعيين إجباري (٨ أحرف على الأقل،
  // وتأكيد). التست كان بيكتب حرف واحد فالفورم يرفض والكروت ما تظهرش. بنعيّن كلمة حقيقية.
  const pws = [...W.document.querySelectorAll('input[type="password"]')];
  if (pws.length) {
    const setter = Object.getOwnPropertyDescriptor(W.HTMLInputElement.prototype, 'value').set;
    for (const el of pws) {
      setter.call(el, 'Test12345');
      el.dispatchEvent(new W.Event('input', { bubbles: true }));
    }
    const form = pws[0].closest('form');
    if (form) await act(async () => { form.dispatchEvent(new W.Event('submit', { bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  }
  const cards = {};
  for (const [k, lb] of Object.entries(LABELS)) cards[k] = cardValue(lb);
  await act(async () => { root.unmount(); });
  return cards;
}

const isBareNumber = (v) => /^[\d,]+\.\d{2}\s*ج\.م$/.test(String(v || ''));
const saysUnknown = (v) => /غير معروف|—/.test(String(v || '')) || /[~+]/.test(String(v || ''));

/** الحكم: كل كارت متوقَّع «ناقص» لازم رقمه يقول إنه ناقص؛ وكل كارت «كامل» لازم يبقى رقم عادي. */
async function assertCards(sc, expectations) {
  const cards = await readCards(sc);
  const bad = [];
  for (const [k, state] of Object.entries(expectations)) {
    const v = cards[k];
    if (v == null) { bad.push(`${LABELS[k]}: الكارت مش موجود`); continue; }
    if (state === 'incomplete' && !saysUnknown(v)) bad.push(`${LABELS[k]} = «${v}» رقم قاطع وفيه مجهول (مش مسمّى ولا عليه علامة)`);
    if (state === 'complete' && (!/\d/.test(v) || saysUnknown(v))) bad.push(`${LABELS[k]} = «${v}» والبيانات كاملة — المفروض رقم عادي`);
  }
  assert.strictEqual(bad.length, 0, bad.join(' · '));
  return cards;
}

await test('ضابط: بيانات كاملة ⇒ كل الأرقام عادية', async () => {
  await assertCards('clean', { sales: 'complete', cost: 'complete', returns: 'complete', returnsCost: 'complete', profit: 'complete', ratio: 'complete' });
});

await test('تكلفة مجهولة ⇒ التكلفة والربح والنسبة مسمّين، والمبيعات والمرتجعات عادية', async () => {
  await assertCards('costUnknown', { sales: 'complete', cost: 'incomplete', returns: 'complete', returnsCost: 'complete', profit: 'incomplete', ratio: 'incomplete' });
});

await test('مرتجع مبلغه غير مقروء ⇒ المرتجعات وتكلفتها والربح والنسبة مسمّين', async () => {
  await assertCards('returnUnreadable', { sales: 'complete', cost: 'complete', returns: 'incomplete', returnsCost: 'incomplete', profit: 'incomplete', ratio: 'incomplete' });
});

await test('فاتورة مبلغها غير مقروء ⇒ المبيعات والتكلفة والربح والنسبة مسمّين', async () => {
  await assertCards('invUnreadable', { sales: 'incomplete', cost: 'incomplete', returns: 'complete', returnsCost: 'complete', profit: 'incomplete', ratio: 'incomplete' });
});

try { [stub, entry, out].forEach((f) => { try { fs.unlinkSync(f); } catch { /* ignore */ } }); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed ? 1 : 0);
