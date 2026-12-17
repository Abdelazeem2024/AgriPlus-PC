/**
 * دبل كليك حقيقي على شاشة «تعديل فاتورة» — React حقيقي + jsdom + قاعدة على القرص.
 *
 * المقاس: بعد ضغطتين على «حفظ»، أثر المخزون بيتطبّق مرة واحدة، وفاتورة واحدة على القرص.
 * (المراجع قاس على 1.7.35 إن التعديل المكرر بيطبّق أثر المخزون مرتين.)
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
  customers: [{ id: 'c1', name: 'عميل نقدي', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { await new Promise((r) => setTimeout(r, SLOW)); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T' }),
  showMessageSync: (m) => { globalThis.__alerts = globalThis.__alerts || []; globalThis.__alerts.push(String(m)); },
  showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `uib5-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { default as EditInvoice } from ${JSON.stringify(path.join(ROOT, 'src/pages/EditInvoice.tsx'))};`
    ].join(' '),
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, EditInvoice } = await import(out);
const { MemoryRouter, Routes, Route } = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }

const rowsOnDisk = (sql) => {
  const reader = new b.DatabaseSync(dbFile, { readOnly: true });
  try { return Number(Object.values(reader.prepare(sql).get())[0]); } finally { reader.close(); }
};
const type = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  if (el._valueTracker) el._valueTracker.setValue('');
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
};
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

const root = createRoot(document.body.appendChild(document.createElement('div')));
await act(async () => {
  root.render(React.createElement(AppProvider, null,
    React.createElement(MemoryRouter, { initialEntries: ['/invoices/i1/edit'] },
      React.createElement(Routes, null,
        React.createElement(Route, { path: '/invoices/:id/edit', element: React.createElement(EditInvoice, null) })))));
});
await act(async () => { await new Promise((r) => setTimeout(r, 500)); });

const notes = document.querySelector('textarea');
if (notes) await act(async () => { type(notes, 'تعديل من الاختبار'); await new Promise((r) => setTimeout(r, 40)); });
const saveBtn = [...document.querySelectorAll('button')].find((x) => /حفظ/.test(x.textContent));
assert.ok(saveBtn, 'زرار الحفظ في شاشة التعديل مش موجود');

const stockBefore = rowsOnDisk("SELECT current_stock FROM products WHERE id='p1'");
const invoicesBefore = rowsOnDisk('SELECT COUNT(*) FROM invoices');
const updatedBefore = String(db.initDatabase().prepare("SELECT updated_at FROM invoices WHERE id='i1'").get().updated_at);
await act(async () => { click(saveBtn); click(saveBtn); await new Promise((r) => setTimeout(r, SLOW * 10)); });
const stockAfter = rowsOnDisk("SELECT current_stock FROM products WHERE id='p1'");
const invoicesAfter = rowsOnDisk('SELECT COUNT(*) FROM invoices');
const updatedAfter = String(db.initDatabase().prepare("SELECT updated_at FROM invoices WHERE id='i1'").get().updated_at);
check('تعديل فاتورة: الحفظ اتنفّذ فعلاً (وقت التعديل اتغيّر)', updatedAfter !== updatedBefore, `قبل=${updatedBefore} بعد=${updatedAfter}`);

check('تعديل فاتورة: مفيش فاتورة زيادة على القرص', invoicesAfter === invoicesBefore, `قبل=${invoicesBefore} بعد=${invoicesAfter}`);
check('تعديل فاتورة: المخزون ما اتحركش مرتين', Number(stockAfter) === Number(stockBefore), `قبل=${stockBefore} بعد=${stockAfter}`);
// ملاحظة قياس: الحالة دي **مش فارقة** بين الشجرة بالحارس والشجرة من غيره — التعديل بنفس القيم
// بيرجع المخزون ويخصمه تاني فينتهي لنفس الرقم. يعني مفيش تكرار مقيس على المسار ده في السيناريو ده؛
// ده نتيجة قياس، مش دليل حماية.

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
