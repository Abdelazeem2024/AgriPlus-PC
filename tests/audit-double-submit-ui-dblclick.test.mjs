/**
 * دبل كليك حقيقي على الشاشة المبنية (React حقيقي + jsdom) مع قاعدة SQLite على القرص.
 *
 * الطريقة مختلفة عن حراس الـstore: هنا بنضغط زرار الحفظ **مرتين** في نفس اللحظة على الشاشة
 * (حدثان بينفّذهم React واحد ورا التاني قبل أي إعادة رسم)، والحفظ بطيء (٦٠ مللي) زي جهاز
 * المحل. الحكم بيتقرأ من ملف القاعدة نفسه بوصلة قراءة مستقلة، مش من ذاكرة الصفحة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
const { JSDOM } = await import('jsdom');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل نقدي', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
const dbFile = path.join(b.userData, 'data', 'agri-plus.db');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const SLOW = 60;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { await new Promise((r) => setTimeout(r, SLOW)); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => { globalThis.__numAlloc = (globalThis.__numAlloc || 0) + 1; await new Promise((r) => setTimeout(r, SLOW)); return { success: true, number: 'INV-T-' + (globalThis.__numAlloc) }; },
  showMessageSync: () => {}, showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `uidbl-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { default as Customers } from ${JSON.stringify(path.join(ROOT, 'src/pages/Customers.tsx'))}; export { default as Products } from ${JSON.stringify(path.join(ROOT, 'src/pages/Products.tsx'))}; export { default as NewInvoice } from ${JSON.stringify(path.join(ROOT, 'src/pages/NewInvoice.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, Customers, Products, NewInvoice } = await import(out);
const { MemoryRouter } = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }

// عدّاد مستقل من ملف القاعدة نفسه — وصلة قراءة تانية، مش ذاكرة الشاشة.
const rowsOnDisk = (sql) => {
  const reader = new b.DatabaseSync(dbFile, { readOnly: true });
  try { return Number(Object.values(reader.prepare(sql).get())[0]); } finally { reader.close(); }
};

const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const type = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
};

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

async function mountPage(Page) {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(MemoryRouter, null, React.createElement(Page, null)))); });
  await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
  return root;
}

// ١) شاشة العملاء: زرار «إضافة عميل» ⇒ اسم ⇒ دبل كليك على «حفظ»
{
  const root = await mountPage(Customers);
  const add = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('إضافة عميل'));
  assert.ok(add, 'زرار «إضافة عميل» مش موجود');
  await act(async () => { click(add); });
  const name = document.querySelector('input[placeholder="اسم العميل *"]');
  assert.ok(name, 'خانة اسم العميل مش ظاهرة');
  await act(async () => { type(name, 'عميل دبل كليك'); });
  const submit = name.closest('form').querySelector('button[type="submit"]');
  assert.ok(submit, 'زرار الحفظ مش موجود');
  await act(async () => {
    click(submit); click(submit);              // ضغطتان قبل أي إعادة رسم
    await new Promise((r) => setTimeout(r, SLOW * 6));
  });
  check('عملاء: دبل كليك على الشاشة = عميل واحد على القرص',
    rowsOnDisk("SELECT COUNT(*) FROM customers WHERE name='عميل دبل كليك'") === 1,
    'العدد على القرص=' + rowsOnDisk("SELECT COUNT(*) FROM customers WHERE name='عميل دبل كليك'"));
  await act(async () => { root.unmount(); });
}

// ٢) شاشة الأصناف: زرار «إضافة صنف» ⇒ اسم ⇒ دبل كليك على «حفظ»
{
  const root = await mountPage(Products);
  const add = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('إضافة صنف'));
  assert.ok(add, 'زرار «إضافة صنف» مش موجود');
  await act(async () => { click(add); });
  const name = document.querySelector('input[placeholder="اسم الصنف"]');
  assert.ok(name, 'خانة اسم الصنف مش ظاهرة');
  await act(async () => { type(name, 'صنف دبل كليك'); });
  const form = name.closest('form');
  const buy = form.querySelector('input[placeholder="0"]');
  if (buy) await act(async () => { type(buy, '10'); });
  const submit = form.querySelector('button[type="submit"]');
  await act(async () => {
    click(submit); click(submit);
    await new Promise((r) => setTimeout(r, SLOW * 6));
  });
  check('أصناف: دبل كليك على الشاشة = صنف واحد على القرص',
    rowsOnDisk("SELECT COUNT(*) FROM products WHERE name='صنف دبل كليك'") === 1,
    'العدد على القرص=' + rowsOnDisk("SELECT COUNT(*) FROM products WHERE name='صنف دبل كليك'"));
  await act(async () => { root.unmount(); });
}

// ٣) ضغطتان مقصودتان بعد ما الأولى خلصت: لازم يتسجلوا الاتنين (مش حماية بتخفي شغل حقيقي)
{
  const root = await mountPage(Customers);
  for (const name of ['عميل أول', 'عميل أول']) {
    const add = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('إضافة عميل'));
    await act(async () => { click(add); });
    const field = document.querySelector('input[placeholder="اسم العميل *"]');
    await act(async () => { type(field, name); });
    const submit = field.closest('form').querySelector('button[type="submit"]');
    await act(async () => { click(submit); await new Promise((r) => setTimeout(r, SLOW * 6)); });
  }
  check('عملاء: عمليتان متطابقتان مقصودتان اتسجلوا الاتنين',
    rowsOnDisk("SELECT COUNT(*) FROM customers WHERE name='عميل أول'") === 2,
    'العدد على القرص=' + rowsOnDisk("SELECT COUNT(*) FROM customers WHERE name='عميل أول'"));
  await act(async () => { root.unmount(); });
}

// ٤) الفاتورة: عميل ⇒ صنف ⇒ «إضافة صنف» ⇒ دبل كليك على «حفظ فاتورة البيع»
{
  const root = await mountPage(NewInvoice);
  const key = (el, k) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true }));
  const customerInput = document.querySelector('input[placeholder="ابحث باسم العميل أو رقم الهاتف..."]');
  assert.ok(customerInput, 'خانة العميل مش موجودة');
  await act(async () => { type(customerInput, 'عميل'); });
  for (const k of ['Enter', 'ArrowDown', 'Enter']) await act(async () => { key(customerInput, k); await new Promise((r) => setTimeout(r, 20)); });
  const productInput = document.querySelector('input[placeholder="ابحث عن اسم الصنف..."]');
  assert.ok(productInput, 'خانة الصنف مش موجودة');
  await act(async () => { type(productInput, 'مانكوزيب'); });
  for (const k of ['Enter', 'ArrowDown', 'Enter']) await act(async () => { key(productInput, k); await new Promise((r) => setTimeout(r, 20)); });
  const addLine = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('إضافة صنف'));
  await act(async () => { click(addLine); });
  const save = document.querySelector('[data-invoice-save-button]');
  assert.ok(save, 'زرار حفظ الفاتورة مش موجود');
  const before = rowsOnDisk('SELECT COUNT(*) FROM invoices');
  await act(async () => {
    click(save); click(save);
    await new Promise((r) => setTimeout(r, SLOW * 8));
  });
  const after = rowsOnDisk('SELECT COUNT(*) FROM invoices');
  check('فاتورة: دبل كليك على الشاشة = فاتورة واحدة على القرص', after === before + 1, `قبل=${before} بعد=${after}`);
  // المقياس اللي بيفرّق الاتجاهين: من غير الحارس الضغطة التانية بتوصل للمتجر وتطلب رقم فاتورة
  // تاني (رقم محروق + كتابة ضايعة). بالحارس ما بتوصلش أصلاً — طلب واحد ورقم واحد.
  check('فاتورة: دبل كليك ما بيحرقش رقم فاتورة تاني', (globalThis.__numAlloc || 0) === 1, 'عدد طلبات الترقيم=' + globalThis.__numAlloc);
  const stock = rowsOnDisk("SELECT current_stock FROM products WHERE id='p1'") ;
  check('فاتورة: المخزون نزل مرة واحدة (٤٩)', Number(stock) === 49, 'المخزون على القرص=' + stock);
  await act(async () => { root.unmount(); });
}

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
