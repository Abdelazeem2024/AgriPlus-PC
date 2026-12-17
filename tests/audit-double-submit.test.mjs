/**
 * تدقيق مستقل (١.٧.٣٤/١.٧.٣٥) — الضغط المكرر على الحفظ ما يسجّلش مرتين.
 *
 * العيب المقيس: دبل كليك على «حفظ» (أو Enter مرتين، أو جهاز بطيء) بيسجّل **فاتورتين** برقمين
 * مختلفين — المخزون ينزل مرتين ورصيد العميل يتضاعف. الحماية كانت في الشاشة وحدها (مفيش زر معطّل
 * أثناء الحفظ)، والشاشة بتنهار لو الحفظ بطيء.
 *
 * الحارس ده بيقيس من الـstore نفسه: نداءين متطابقين في نفس اللحظة مع حفظ بطيء ⇒ سجل واحد.
 * بيغطي: فاتورة بيع، تحصيل، مرتجع، استلام بضاعة.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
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
const SLOW = 80;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  // حفظ بطيء: ده اللي بيكشف الضغط المكرر (الجهاز البطيء)
  dbSave: async (payload) => { await new Promise((r) => setTimeout(r, SLOW)); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => { await new Promise((r) => setTimeout(r, SLOW)); return { success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }; },
  showMessageSync: () => {},
  showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `dup-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.body.appendChild(document.createElement('div')));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe, null))); });
for (let i = 0; i < 80 && !api; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
assert.ok(api, 'المزوّد ما اتركّبش');

let passed = 0, failed = 0;
const check = (name, cond, detail) => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) { console.log('  ✓', name); passed++; } else { console.log('  ✗', name, '—', detail || ''); failed++; } };
const disk = () => db.loadAllData();
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, SLOW * 4)); }); };

// ١) فاتورة بيع: دبل كليك
const inv = {
  customerId: 'c1', customerName: 'عميل', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400 }],
  subtotal: 400, discount: 0, total: 400, paidAmount: 0
};
await act(async () => { await Promise.all([api.addInvoice(inv, 0), api.addInvoice(inv, 0)]); });
await settle();
{
  const d = disk();
  check('فاتورة: سجل واحد على القرص', d.invoices.length === 1, `عدد=${d.invoices.length}`);
  check('فاتورة: المخزون نزل مرة واحدة (٤٨)', d.products.find((p) => p.id === 'p1').currentStock === 48, `stock=${d.products.find((p) => p.id === 'p1').currentStock}`);
  check('فاتورة: حركة مخزون واحدة', d.stockMovements.filter((m) => m.type === 'out').length === 1, `movements=${d.stockMovements.length}`);
}

// ٢) تحصيل
await act(async () => { await Promise.all([
  api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 100, date: today, notes: '' }),
  api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 100, date: today, notes: '' })
]); });
await settle();
check('تحصيل: سجل واحد', disk().collections.length === 1, `عدد=${disk().collections.length}`);

// ٣) مرتجع
const ret = { invoiceId: '', customerId: 'c1', customerName: 'عميل', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0 };
await act(async () => { await Promise.all([api.addReturn(ret), api.addReturn(ret)]); });
await settle();
check('مرتجع: سجل واحد', disk().returns.length === 1, `عدد=${disk().returns.length}`);
check('مرتجع: المخزون زاد مرة واحدة (٤٩)', disk().products.find((p) => p.id === 'p1').currentStock === 49, `stock=${disk().products.find((p) => p.id === 'p1').currentStock}`);

// ٤) استلام بضاعة
const rec = { representativeId: 'rep1', representativeName: 'مندوب', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 100 }], paidAmount: 0 };
await act(async () => { await Promise.all([api.addStockReceipt(rec), api.addStockReceipt(rec)]); });
await settle();
check('استلام: سجل واحد', disk().stockReceipts.length === 1, `عدد=${disk().stockReceipts.length}`);
check('استلام: المخزون زاد ٥ مرة واحدة (٥٤)', disk().products.find((p) => p.id === 'p1').currentStock === 54, `stock=${disk().products.find((p) => p.id === 'p1').currentStock}`);

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
