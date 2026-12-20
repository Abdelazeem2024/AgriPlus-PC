/**
 * حارس 1.7.45 — صافي الربح مع مرتجع العميل (سيناريو المالك 2026-12-20 حرفيًا):
 * كالسيوم اللتر تكلفته 100 ويُباع 300. بيع 5 لتر ربحه 1000، مرتجع 2 لتر ⇒ الربح 600 فقط،
 * لا 800 ولا 900 ولا 1000. المرتجع بلا ربط فاتورة كان تكلفته «غير معروف» رغم إدخال
 * قيمته وسعر بيعه، فصافي الربح المؤكد يظهر 1000 كأن المرتجع ما حصلش.
 * القاعدة: مرتجع العميل يرث تكلفة بيعه الأصلية من فواتير العميل نفسه متى وُجدت،
 * وسعر الوحدة إجباري، والمجهول يفضل مجهولًا مسمّى فقط بلا تاريخ بيع للعميل.
 * ومعه: الصفحة الرئيسية لا تعرض صافي الربح (الأرباح خلف صفحة الأرباح فقط).
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let checks = 0;
const eq = (a, b, msg) => { checks += 1; assert.equal(a, b, `${msg}: ${a} !== ${b}`); };
const ok = (v, msg) => { checks += 1; assert.ok(v, msg); };

// الرئيسية بلا صافي ربح
const dash = fs.readFileSync(path.join(ROOT, 'src/pages/Dashboard.tsx'), 'utf8');
ok(!dash.includes('صافي الربح بعد المصروفات'), 'بطاقة صافي الربح لسه في الصفحة الرئيسية');

const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'كالسيوم', unit: 'لتر', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'r0', date: today, seq: 1 }],
  representativeReturns: [], payments: [], stockMovements: [],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `retprofit-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getProfitSummary } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getProfitSummary } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const settle = () => new Promise((r) => setTimeout(r, 350));
const profit = () => { const d = db.loadAllData(); return getProfitSummary(d.invoices || [], d.returns || [], d.products || [], 0); };

// بيع 5×300 بتكلفة 100 ⇒ ربح 1000
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 5, unitPrice: 300, total: 1500 }], subtotal: 1500, discount: 0, total: 1500, notes: '', date: today }, 0); });
await settle();
eq(profit().netProfit, 1000, 'ربح بيع 5 لتر');

// مرتجع 2 لتر بلا ربط فاتورة، بسعر وحدة 300 مدخل ⇒ الربح 600 وتكلفة المرتجعات 200 معروفة
await act(async () => { await api.addReturn({ invoiceId: '', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 2, unitPrice: 300, total: 600 }], total: 600, date: today, notes: '', refundAmount: 0 }); });
await settle();
let p = profit();
eq(p.returnsCost, 200, 'تكلفة المرتجعات بلا فاتورة');
eq(p.netProfit, 600, 'صافي الربح بعد مرتجع 2 لتر بلا فاتورة');
eq(p.unknownCostLines, 0, 'بنود مجهولة بعد مرتجع له تاريخ بيع');

// مرتجع مرتبط بالفاتورة 1 لتر ⇒ الربح 400
const inv = (db.loadAllData().invoices || [])[0];
await act(async () => { await api.addReturn({ invoiceId: inv.id, customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 1, unitPrice: 300, total: 300 }], total: 300, date: today, notes: '', refundAmount: 0 }); });
await settle();
p = profit();
eq(p.netProfit, 400, 'صافي الربح بعد مرتجع مرتبط إضافي');
eq(p.unknownCostLines, 0, 'بنود مجهولة بعد مرتجع مرتبط');

// سعر وحدة فارغ مرفوض
alerts.length = 0;
let accepted = true;
await act(async () => { accepted = await api.addReturn({ invoiceId: '', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 1, unitPrice: '', total: 0 }], total: 0, date: today, notes: '', refundAmount: 0 }); });
await settle();
eq(accepted, false, 'مرتجع بلا سعر وحدة اتقبل');
eq(profit().netProfit, 400, 'الربح اتغير بمرتجع مرفوض');

console.log(`guard-1.7.45-return-profit: ${checks} checks passed`);
process.exit(0);
