/**
 * دبل كليك حقيقي على شاشة المندوبين وشاشة مرتجع العميل — React حقيقي + jsdom + قاعدة على القرص.
 *
 * المقاس: سجل واحد على القرص بعد ضغطتين متتاليتين على الحفظ.
 * الفحص الفارق: على شجرة بلا حارس الهوية، مندوبين ومرتجعات بيسجلوا سجلين.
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `uib3-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { default as Representatives } from ${JSON.stringify(path.join(ROOT, 'src/pages/Representatives.tsx'))};`,
      `export { default as CustomerReturns } from ${JSON.stringify(path.join(ROOT, 'src/pages/CustomerReturns.tsx'))};`
    ].join(' '),
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, Representatives, CustomerReturns } = await import(out);
const { MemoryRouter } = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }

const rowsOnDisk = (sql) => {
  const reader = new b.DatabaseSync(dbFile, { readOnly: true });
  try { return Number(Object.values(reader.prepare(sql).get())[0]); } finally { reader.close(); }
};
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
const key = (el, k) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true }));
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
const buttonWith = (text) => [...document.querySelectorAll('button')].find((x) => x.textContent.includes(text));
async function pickFirst(placeholder, query) {
  const input = document.querySelector(`input[placeholder="${placeholder}"]`);
  assert.ok(input, 'خانة «' + placeholder + '» مش موجودة');
  await act(async () => { type(input, query); });
  for (const k of ['Enter', 'ArrowDown', 'Enter']) {
    await act(async () => { key(input, k); await new Promise((r) => setTimeout(r, 25)); });
  }
  return input;
}

// ١) المندوبين
{
  const root = await mountPage(Representatives);
  await act(async () => { click(buttonWith('إضافة مندوب')); });
  const name = document.querySelector('input[placeholder="اسم المندوب"]');
  assert.ok(name, 'خانة اسم المندوب مش موجودة');
  await act(async () => { type(name, 'مندوب دبل كليك'); });
  const submit = name.closest('form').querySelector('button[type="submit"]');
  await act(async () => { click(submit); click(submit); await new Promise((r) => setTimeout(r, SLOW * 8)); });
  check('مندوبين: دبل كليك = مندوب واحد على القرص',
    rowsOnDisk("SELECT COUNT(*) FROM representatives WHERE name='مندوب دبل كليك'") === 1,
    'العدد=' + rowsOnDisk("SELECT COUNT(*) FROM representatives WHERE name='مندوب دبل كليك'"));
  await act(async () => { root.unmount(); });
}

// ٢) مرتجع عميل: عميل ⇒ صنف ⇒ كمية/سعر ⇒ «إضافة» ⇒ دبل كليك على «حفظ المرتجع»
{
  const root = await mountPage(CustomerReturns);
  await act(async () => { click(buttonWith('تسجيل مرتجع عميل')); });
  await pickFirst('ابحث عن العميل...', 'عميل');
  await pickFirst('ابحث عن صنف...', 'مانكوزيب');
  const qty = document.querySelector('input[placeholder="الكمية"]');
  const price = document.querySelector('input[placeholder="السعر"]');
  assert.ok(qty && price, 'خانات الكمية/السعر مش موجودة');
  await act(async () => { type(qty, '1'); type(price, '200'); });
  await act(async () => { click(buttonWith('إضافة')); });
  const submit = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('حفظ المرتجع'));
  assert.ok(submit, 'زرار حفظ المرتجع مش موجود');
  const before = rowsOnDisk('SELECT COUNT(*) FROM returns');
  await act(async () => { click(submit); click(submit); await new Promise((r) => setTimeout(r, SLOW * 8)); });
  const after = rowsOnDisk('SELECT COUNT(*) FROM returns');
  check('مرتجع عميل: دبل كليك = مرتجع واحد على القرص', after - before === 1, `قبل=${before} بعد=${after}`);
  await act(async () => { root.unmount(); });
}

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
