/**
 * قياس عيب المشرف (٣): استلام بتاريخ أقدم من فاتورة بيع من صفر.
 * صنف رصيده ٠ ← فاتورة وحدة (النهاردة) ⇒ الرصيد -١ و stockShortfall ١
 * ← استلام ٦×١١٠ بتاريخ ١٢/١٢ (أقدم) ⇒ الصح: الرصيد ٥ والتقييم ٥٥٠.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('.', import.meta.url).pathname;
const { boot } = await import('./tests/helpers/repro/_harness.mjs');
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const today = new Date().toISOString().slice(0, 10);
const older = '2026-12-12';
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: today, updatedAt: today }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 110, salePrice: 200, minStock: 0, currentStock: 0, createdAt: today, updatedAt: today }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: today
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `probe-sf-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getInventoryValuationAsOf } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));

const snap = (label) => {
  const d = db.loadAllData();
  const v = getInventoryValuationAsOf({ layers: d.inventoryLayers || [], invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: [], returns: d.returns || [], repReturns: d.representativeReturns || [], date: today, boundary: 'end' });
  console.log(JSON.stringify({
    خطوة: label,
    'رصيد الصنف': (d.products || [])[0]?.currentStock,
    'وحدات الطبقات': (d.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0), 0),
    'التقييم': v.value,
    'عجز على الفاتورة': (d.invoices || [])[0]?.items?.[0]?.stockShortfall ?? 0
  }));
};

// فاتورة وحدة من رصيد صفر
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 350));
snap('بيع وحدة من صفر');

// استلام ٦×١١٠ بتاريخ أقدم
await act(async () => { await api.addStockReceipt({ representativeId: '', supplierCompany: 'شركة', date: older, notes: '', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 6, unitCost: 110, total: 660 }], total: 660 }); });
await new Promise((r) => setTimeout(r, 400));
snap('استلام ٦×١١٠ بتاريخ ١٢/١٢');
process.exit(0);
