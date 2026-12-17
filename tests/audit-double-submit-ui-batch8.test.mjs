/**
 * دبل كليك على زرار الطباعة في شاشة الفواتير — React حقيقي + jsdom + قاعدة على القرص.
 *
 * المقاس الفارق: عدد **أوامر الطباعة** اللي وصلت للنظام. ضغطتان بلا حارس = ورقتان تطلعان من الطابعة
 * (وختم طباعة مرتين)؛ بالحارس = أمر واحد.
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
const date = now.slice(0, 10);
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل نقدي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 48, createdAt: now, updatedAt: now }],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل نقدي', date,
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400, costAtSale: 100 }],
    subtotal: 400, discount: 0, total: 400, paidAmount: 0, notes: '', createdAt: now, updatedAt: now
  }],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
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
let printJobs = 0;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { await new Promise((r) => setTimeout(r, SLOW)); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T' }),
  // أمر الطباعة نفسه: عدّاد لكل نداء وصل للنظام.
  printHtmlReport: async () => { printJobs += 1; await new Promise((r) => setTimeout(r, SLOW * 2)); return { success: true }; },
  showMessageSync: () => {}, showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `uib8-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { default as Invoices } from ${JSON.stringify(path.join(ROOT, 'src/pages/Invoices.tsx'))};`
    ].join(' '),
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, Invoices } = await import(out);
const { MemoryRouter } = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }

const rowsOnDisk = (sql) => {
  const reader = new b.DatabaseSync(dbFile, { readOnly: true });
  try { return Number(Object.values(reader.prepare(sql).get())[0]); } finally { reader.close(); }
};
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

const root = createRoot(document.body.appendChild(document.createElement('div')));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(MemoryRouter, null, React.createElement(Invoices, null)))); });
await act(async () => { await new Promise((r) => setTimeout(r, 500)); });

const printBtn = document.querySelector('button[title]');
const candidates = [...document.querySelectorAll('button')];
const printButton = candidates.find((x) => x.getAttribute('title') && x.getAttribute('title').length > 0 && !x.textContent.trim()) || printBtn;
assert.ok(printButton, 'زرار الطباعة مش موجود');

await act(async () => { click(printButton); click(printButton); await new Promise((r) => setTimeout(r, SLOW * 14)); });
check('طباعة: ضغطتان = أمر طباعة واحد للنظام', printJobs === 1, 'أوامر الطباعة=' + printJobs);
// ختم الطبع نفسه مقيس في حارس tip31-invoice-printed-marker؛ هنا المقاس هو عدد أوامر الطباعة.

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
