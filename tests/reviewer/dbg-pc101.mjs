process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('.', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  invoices: [{ id: 'i1', number: 'INV-261214-0002', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 300, total: 300 }], subtotal: 300, discount: 50, total: 250, notes: '', date: '2026-12-10', createdAt: now, updatedAt: now }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/customers/c1/statement' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node; globalThis.navigator = dom.window.navigator;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = { getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }), dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p), licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }), showMessageSync: () => {}, showConfirmSync: () => true };
const out = path.join(ROOT, 'node_modules', '.tmp', `pc101-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider } from ${JSON.stringify(path.join(ROOT,'src/store/AppContext.tsx'))}; export { default as Page } from ${JSON.stringify(path.join(ROOT,'src/pages/CustomerStatement.tsx'))}; export { MemoryRouter, Routes, Route } from 'react-router-dom';`, resolveDir: ROOT, loader: 'tsx', bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react','react-dom','react-dom/client','react/jsx-runtime'], loader: { '.ttf': 'dataurl' } } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, Page, MemoryRouter, Routes, Route } = await import(out);
const root = createRoot(document.getElementById('root'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(MemoryRouter, { initialEntries: ['/customers/c1/statement'] }, React.createElement(Routes, null, React.createElement(Route, { path: '/customers/:id/statement', element: React.createElement(Page) }))))); });
await new Promise((r) => setTimeout(r, 1200));
const html = document.body.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
console.log('HAS_DISCOUNT:', /خصم/.test(html));
console.log('TEXT:', html.slice(0, 600));
