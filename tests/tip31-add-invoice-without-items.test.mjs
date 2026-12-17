// PC-107: the store rejects an empty invoice before any save, with a named reason.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

let JSDOM;
try { ({ JSDOM } = await import('jsdom')); } catch (e) { console.log('\nالنتيجة: فشل (1 فحص) — jsdom مش مثبّتة، الحارس ما اشتغّلش. شغّل npm install.'); process.exit(1); }

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const now = new Date().toISOString();
const base = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 10, salePrice: 15, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
};
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
let saves = 0;
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  showMessageSync: message => alerts.push(String(message)),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: JSON.parse(JSON.stringify(base)) }),
  dbSave: async () => { saves += 1; return { success: true }; },
  licenseRead: async () => ({ success: true, license: base.license }),
  dbNextInvoiceNumber: async () => ({ success: true, number: '1' })
};
const out = path.join(ROOT, 'node_modules', '.tmp', `noitems-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.body.appendChild(document.createElement('div')));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe, null))); });
for (let i = 0; i < 40 && !api; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
assert.ok(api, 'المزوّد ما اتركّبش');

const before = (api.data.invoices || []).length;
const ok = await act(async () => api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [], subtotal: 0, discount: 0, total: 0, paidAmount: 100, date: now.slice(0, 10), notes: '' }));
assert.equal(ok, false);
assert.match(alerts.at(-1), /صنف واحد على الأقل/);
assert.equal((api.data.invoices || []).length, before);
assert.equal(saves, 0);

console.log('\nالنتيجة: نجح (4 فحوص)');
process.exit(0);
