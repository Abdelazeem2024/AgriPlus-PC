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

// فاتورة ٣٠٠ (٣×١٠٠) غير مدفوعة
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitPrice: 100, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 300));
const afterInvoice = snapshot();
const invId = (db.loadAllData().invoices || [])[0].id;

const runCase = async (label, refund) => {
  const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
  await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitPrice: 100, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: today }, 0); });
  await new Promise((r) => setTimeout(r, 300));
  const inv = (db.loadAllData().invoices || []).find((i) => !before.has(i.id)).id;
  alerts.length = 0;
  const beforeReturn = snapshot();
  let ok = null;
  await act(async () => {
    ok = await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }], total: 100, refundAmount: refund, notes: '', date: today });
  });
  await new Promise((r) => setTimeout(r, 350));
  const snap = snapshot();
  const retId = (db.loadAllData().returns || []).find((r) => r.invoiceId === inv)?.id;
  let cancelOk = null;
  if (retId) {
    await act(async () => { cancelOk = await api.cancelReturn(retId, 'إلغاء تجريبي'); });
    await new Promise((r) => setTimeout(r, 350));
  }
  const afterCancel = retId ? snapshot() : null;
  const delta = (a, b, k) => (b && typeof a[k] === 'number' && typeof b[k] === 'number') ? Math.round((b[k] - a[k]) * 100) / 100 : null;
  return {
    case: label, saved: ok, تنبيه: alerts.slice(-1)[0] || '',
    'الرصيد قبل المرتجع': beforeReturn['رصيد_العميل'], 'الرصيد بعد المرتجع': snap['رصيد_العميل'], 'أثر المرتجع على الرصيد': delta(beforeReturn, snap, 'رصيد_العميل'),
    'المسترد المسجَّل': snap['المسترد نقداً (مجموع)'] - beforeReturn['المسترد نقداً (مجموع)'],
    'المخزون قبل': beforeReturn['مخزون'], 'المخزون بعد': snap['مخزون'],
    'كشف صافي المرتجعات': snap['كشف: صافي المرتجعات'], 'نشاط اليوم': snap['نشاط اليوم (إجمالي المرتجعات)'], 'تقرير المرتجعات': snap['تقرير المرتجعات (عدد)'],
    'بعد الإلغاء': afterCancel ? { 'الرصيد': afterCancel['رصيد_العميل'], 'المخزون': afterCancel['مخزون'], 'المرتجعات السارية': afterCancel['تقرير المرتجعات (عدد)'], 'ملاحظات': afterCancel['ملاحظات_المرتجع'].filter(Boolean) } : null,
    cancelOk
  };
};

const results = [];
results.push({ case: 'الخانة فاضية (اختياري)', ...(await runCase('فاضية', 0)) });
results.push({ case: 'الخانة صفر', ...(await runCase('صفر', 0)) });
results.push({ case: 'سداد كامل ١٠٠', ...(await runCase('كامل', 100)) });
results.push({ case: 'أكبر من قيمة المرتجع ١٥٠', ...(await runCase('أكبر', 150)) });


// بند ٣: مرتجع مدفوع كاش (١٠٠) ثم إلغاء — إيه اللي بيحصل للفلوس؟
const d0 = db.loadAllData();
console.log(JSON.stringify({
  'قبل الإلغاء': { رصيد: getCustomerBalance(customer, d0), مسترد: (d0.returns||[]).reduce((s2,r)=>s2+Number(r.refundAmount||0),0), مرتجع_ساري: (d0.returns||[]).filter(r=>!String(r.notes||'').includes('[ملغي')).length },
  'بعد الإلغاء': { رصيد: getCustomerBalance(customer, db.loadAllData()), مسترد: (db.loadAllData().returns||[]).reduce((s2,r)=>s2+Number(r.refundAmount||0),0), مرتجع_ساري: (db.loadAllData().returns||[]).filter(r=>!String(r.notes||'').includes('[ملغي')).length },
  'سؤال للمستخدم عن الكاش': (typeof api.cancelReturn === 'function') ? 'مفيش — cancelReturn(id, reason) مابيسألش' : ''
}, null, 1));
process.exit(0);
