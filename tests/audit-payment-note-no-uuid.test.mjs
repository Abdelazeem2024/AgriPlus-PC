/**
 * حارس «ملاحظة السداد على كشف المندوب» — مرجع مفهوم بدل UUID داخلي.
 *
 * الخطوات (من عبده): إيصال استلام مخزون لمندوب بمبلغ مدفوع > ٠ ⇒ البرنامج بينشئ دفعة تلقائية
 * بملاحظة «سداد مع فاتورة استلام <UUID>». على الشاشة العرض بيقصّها، وفي نص الطباعة بتظهر كاملة.
 * المطلوب: رقم الاستلام، وإلا التاريخ + المورد — صفر UUID في النص.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
db.saveAllData({
  customers: [], representatives: [{ id: 'rep1', name: 'مندوب أول', phone: '', company: 'شركة أ', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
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
const out = path.join(ROOT, 'node_modules', '.tmp', `uuid-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

await act(async () => { await api.addStockReceipt({ representativeId: 'rep1', representativeName: 'مندوب أول', supplierCompany: 'شركة أ', date: today, notes: '', paidAmount: 300, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 100, total: 500 }], total: 500 }); });
await new Promise((r) => setTimeout(r, 400));

const d = db.loadAllData();
const pay = (d.payments || [])[0];
const note = String(pay?.notes || '');
const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const receipt = (d.stockReceipts || [])[0];
console.log(JSON.stringify({ 'ملاحظة الدفعة': note, 'فيها UUID': uuidRe.test(note), 'الاستلام له رقم': receipt?.number || receipt?.receiptNumber || '' }, null, 1));

assert.ok(pay, 'الدفعة التلقائية ما اتولدتش');
assert.equal(uuidRe.test(note), false, `الملاحظة فيها معرّف داخلي: ${note}`);
assert.ok(note.includes('سداد مع فاتورة استلام'), 'نص الملاحظة الأساسي اتغيّر');
assert.ok(note.trim().length > 'سداد مع فاتورة استلام'.length, 'الملاحظة بلا أي مرجع مفهوم');
console.log('\nPASS: ملاحظة السداد على كشف المندوب بلا معرّف داخلي.');
process.exit(0);
