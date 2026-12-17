/**
 * مصفوفة كسر المراجع — الرف مقابل التقييم في كل خطوة (نفس أرقام المشرف).
 * (أ) تعديل فاتورة بيعيد ترقيم الطبقة · (ب) مرتجع مندوب لوحده · (ج) مرتجع عميل + إلغاؤه.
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
const now = new Date().toISOString();
const today = now.slice(0, 10);
const reset = () => db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
reset();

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
const out = path.join(ROOT, 'node_modules', '.tmp', `probe-matrix-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};
export { getInventoryValuationAsOf, getPeriodValuationBasis } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`,
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getInventoryValuationAsOf, getPeriodValuationBasis } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));

const rows = [];
const snap = (label) => {
  const d = db.loadAllData();
  const shelf = Math.round((d.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
  const base = { layers: d.inventoryLayers || [], invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], repReturns: d.representativeReturns || [] };
  const v = getInventoryValuationAsOf({ ...base, date: today, boundary: 'end' });
  const basis = getPeriodValuationBasis({ ...base, fromDate: today, toDate: today });
  rows.push({
    خطوة: label,
    'الرف': shelf,
    'التقييم': v.value,
    'الفرق': Math.round((v.value - shelf) * 100) / 100,
    'آخر المخزون (الفترة)': basis.closing ? basis.closing.value : null,
    'فرق الفترة': basis.closing ? Math.round((basis.closing.value - shelf) * 100) / 100 : null
  });
};
const addReceipt = async (qty, cost) => {
  await act(async () => { await api.addStockReceipt({ representativeId: '', supplierCompany: 'شركة', date: today, notes: '', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: qty, unitCost: cost, total: qty * cost }], total: qty * cost }); });
  await new Promise((r) => setTimeout(r, 300));
};

await addReceipt(10, 60);
await addReceipt(10, 70);
snap('استلام ١٠×٦٠ + ١٠×٧٠');

const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 12, unitPrice: 100, total: 1200 }], subtotal: 1200, discount: 0, total: 1200, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 350));
const inv = (db.loadAllData().invoices || []).find((i) => !before.has(i.id));
snap('فاتورة ١٢');

await act(async () => { await api.updateInvoice(inv.id, { items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 100, total: 1000 }], subtotal: 1000, discount: 0, total: 1000, notes: 'تعديل' }, { items: [] }); });
await new Promise((r) => setTimeout(r, 400));
snap('تعديل الفاتورة لـ١٠');

// مرتجع مندوب ٣ وحدات
await act(async () => { await api.addRepresentativeReturn({ representativeId: 'rep1', representativeName: 'مندوب', date: today, notes: '', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitPrice: 70, total: 210 }], total: 210 }); });
await new Promise((r) => setTimeout(r, 400));
snap('مرتجع مندوب ٣');

// مرتجع عميل وحدة + إلغاؤه
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }], total: 100, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 400));
snap('مرتجع عميل ١');
const ret = (db.loadAllData().returns || [])[0];
if (ret) {
  await act(async () => { await api.cancelReturn(ret.id, 'إلغاء للاختبار', true); });
  await new Promise((r) => setTimeout(r, 400));
  snap('إلغاء مرتجع العميل');
}

console.log(JSON.stringify(rows, null, 1));
process.exit(0);
