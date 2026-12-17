/**
 * حارس «سقف المرتجع بلا فاتورة» — نفس الحكم على كل باب.
 *
 * المشهد (قياس المشرف): فاتورة ٢×١٢٥ = ٢٥٠ للعميل، ثم مرتجع **٥ وحدات بلا فاتورة**.
 * قبل الإصلاح: اتقبل في صمت (صفر تنبيه) — المخزون من −2 لـ+3، وطبقة ٥ وحدات بتكلفة ٠،
 * ورصيد العميل ٧٥٠ ← ٥٠٠. ونفس المرتجع مربوطاً بفاتورته بيترفض برسالة واضحة «المتاح: 2».
 * بعد الإصلاح: الباب بلا فاتورة بيسأل سؤالاً صريحاً بالكمية المتاحة وأثرها — ولا يقبل في صمت.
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
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'سماد ب', unit: 'عبوة', purchasePrice: 100, salePrice: 125, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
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
const alerts = [];
const confirms = [];
let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m)); return confirmAnswer; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `cap-${process.pid}.mjs`);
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

// فاتورة ٢×١٢٥
const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'سماد ب', quantity: 2, unitPrice: 125, total: 250 }], subtotal: 250, discount: 0, total: 250, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 350));
const inv = (db.loadAllData().invoices || []).find((i) => !before.has(i.id));
assert.ok(inv, 'الفاتورة ما اتحفظتش');

// مرتجع ٥ بلا فاتورة — لازم يسأل، والرفض يمنع الحفظ
confirms.length = 0; alerts.length = 0; confirmAnswer = false;
const declined = await act(async () => await api.addReturn({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'سماد ب', quantity: 5, unitPrice: 125, total: 625 }], total: 625, refundAmount: 0, notes: '', date: today }));
await new Promise((r) => setTimeout(r, 350));
const savedAfterDecline = (db.loadAllData().returns || []).length;

// نفس المرتجع مع موافقة صريحة
confirmAnswer = true;
const accepted = await act(async () => await api.addReturn({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'سماد ب', quantity: 5, unitPrice: 125, total: 625 }], total: 625, refundAmount: 0, notes: '', date: today }));
await new Promise((r) => setTimeout(r, 350));
const savedAfterAccept = (db.loadAllData().returns || []).length;

const row = {
  'سأل قبل الحفظ': confirms.length > 0,
  'نص السؤال': confirms[0] || '',
  'الرفض منع الحفظ': declined === false && savedAfterDecline === 0,
  'الموافقة سجّلت': accepted === true && savedAfterAccept === 1
};
console.log(JSON.stringify(row, null, 1));

assert.equal(row['سأل قبل الحفظ'], true, 'مرتجع أكبر من المبيعة بلا فاتورة لازم يسأل صراحةً');
assert.ok(/المتاح/.test(row['نص السؤال']), `السؤال لازم يقول المتاح — قال: ${row['نص السؤال']}`);
assert.equal(row['الرفض منع الحفظ'], true, 'الرفض لازم يمنع حفظ المرتجع');
assert.equal(row['الموافقة سجّلت'], true, 'الموافقة الصريحة بتسمح بالحفظ');
console.log('\nPASS: الباب بلا فاتورة بقى له نفس السقف، وبيسأل صراحةً بدل ما يقبل في صمت.');
process.exit(0);
