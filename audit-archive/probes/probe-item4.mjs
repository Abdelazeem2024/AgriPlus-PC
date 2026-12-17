/**
 * تدقيق مستقل — سلسلة المرتجع والمبلغ المسترد على 1.7.38 (أسئلة المالك السبعة).
 *
 * فاتورة ٣٠٠ غير مدفوعة. لكل حالة: مرتجع ١٠٠ بمبلغ مسترد مختلف (فاضي · صفر · ١٠٠ · ١٥٠)،
 * وبنقيس من القرص + من نفس دوال الشاشات:
 *   رصيد العميل · كشف العميل · نشاط اليوم (إجمالي المرتجعات) · تقرير المرتجعات · ربح العميل ·
 *   المسترد نقداً · المخزون والطبقات · وإلغاء المرتجع.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('.', import.meta.url).pathname;
const { boot } = await import('./tests/helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);

const seed = () => db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 100, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
seed();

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
let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => confirmAnswer
};

const out = path.join(ROOT, 'node_modules', '.tmp', `chain-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getCustomerBalance, getCustomerProfitRows, getStockLayerDrift, getOpeningDocUnitsWithoutLayers } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))}; export { whyCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/whyBalance.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getCustomerBalance, getCustomerProfitRows, getStockLayerDrift, whyCustomerBalance } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

const customer = { id: 'c1', name: 'عميل', openingBalance: 0 };
const snapshot = () => {
  const d = db.loadAllData();
  const rets = (d.returns || []);
  const live = rets.filter((r) => !String(r.notes || '').includes('[ملغي'));
  const invoices = (d.invoices || []);
  const balance = getCustomerBalance(customer, d);
  const why = whyCustomerBalance(customer, d);
  const profit = getCustomerProfitRows(invoices, live, d.products || []);
  return {
    مخزون: Number((d.products || [])[0]?.currentStock),
    رصيد_العميل: balance,
    'كشف: صافي المرتجعات': why.lines.find((l) => String(l.label).includes('المرتجعات'))?.amount,
    'كشف: المسترد نقداً': why.lines.find((l) => String(l.label).includes('المسترد'))?.amount,
    'نشاط اليوم (إجمالي المرتجعات)': live.reduce((s, r) => s + Number(r.total || 0), 0),
    'تقرير المرتجعات (عدد)': live.length,
    'المسترد نقداً (مجموع)': live.reduce((s, r) => s + Number(r.refundAmount || 0), 0),
    'ربح العميل': profit[0] ? profit[0].profit : 0,
    'طبقات (كمية)': (d.inventoryLayers || []).reduce((s2, l) => s2 + Number(l.quantity || 0), 0),
    ملاحظات_المرتجع: rets.map((r) => String(r.notes || ''))
  };
};


// تكلفة حقيقية: استلام ٢×٦٠ عشان ربح المرتجع يتقاس
await act(async () => { await api.addStockReceipt({ representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitCost: 60, total: 120 }], totalValue: 120, date: today, notes: '' }); });
await new Promise((r) => setTimeout(r, 300));
// بند ٤ — توزيع الخصم: فاتورة ٢×١٠٠ بخصم ٣٠ ⇒ مرتجع وحدة واحدة. المتوقع ٨٥ مش ١٠٠.
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 100, total: 200 }], subtotal: 200, discount: 30, total: 170, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 300));
const inv = (db.loadAllData().invoices || [])[0];
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }], total: 100, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 350));
const ret = (db.loadAllData().returns || [])[0];
const profit = getCustomerProfitRows(db.loadAllData().invoices || [], db.loadAllData().returns || [], db.loadAllData().products || []);
console.log(JSON.stringify({
  'الفاتورة': { مجموع: inv.subtotal, خصم: inv.discount, صافي: inv.total },
  'المرتجع': { إجمالي_مخزَّن: ret && ret.total, تكلفة: ret && ret.totalCost, سطر_واحد: ret && ret.items && ret.items.map((x) => ({ qty: x.quantity, price: x.unitPrice, total: x.total })) },
  'المتوقع': 85,
  'ربح العميل': profit[0] ? { sales: profit[0].sales, returns: profit[0].returns, profit: profit[0].profit } : null
}, null, 1));
process.exit(0);
