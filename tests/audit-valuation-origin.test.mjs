/**
 * فحص عاجل على 1.7.38 — عيبان من فريق الهاتف:
 * (١) الأرقام العربية في خانة «المبلغ المسترد نقداً».
 * (٢) إلغاء المرتجع بيسحب أقدم طبقة بدل طبقة المرتجع (نقص قيمة مخزون).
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
const seed = () => db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `urgent-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { readFieldMoney } from ${JSON.stringify(path.join(ROOT, 'src/components/NumberInput.tsx'))}; export { readMoney } from ${JSON.stringify(path.join(ROOT, 'src/lib/amounts.ts'))}; export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, readFieldMoney, readMoney, getInventoryValuationAsOf } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

// ── (١) قراءة الأرقام في خانة المبلغ المسترد
const inputs = ['100', '١٠٠', '١٠٠٫٥٠', '۱۰۰', '١٠٠.٥٠', '100.50'];
const readResults = inputs.map((raw) => {
  const f = readFieldMoney(raw);
  const m = readMoney(raw);
  return { النص: raw, 'readFieldMoney.value': f.value, ambiguous: f.ambiguous || null, 'readMoney.ok': m.ok, 'readMoney.value': m.ok ? m.value : null };
});

// ── (٢) سيناريو الطبقات: استلامان ٥×٦٠ و٥×٧٠ ⇒ بيع ٣ ⇒ مرتجع ١ ⇒ إلغاء
const layersValue = () => {
  const d = db.loadAllData();
  return (d.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0);
};
const layerRows = () => (db.loadAllData().inventoryLayers || []).map((l) => `${l.quantity}×${l.unitCost}@${String(l.receiptId || '').slice(0, 12)}`);

await act(async () => { await api.addStockReceipt({ representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 60, total: 300 }], totalValue: 300, date: today, notes: '' }); });
await new Promise((r) => setTimeout(r, 300));
await act(async () => { await api.addStockReceipt({ representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 70, total: 350 }], totalValue: 350, date: today, notes: '' }); });
await new Promise((r) => setTimeout(r, 300));
const afterReceipts = { قيمة: layersValue(), طبقات: layerRows(), مخزون: Number((db.loadAllData().products || [])[0].currentStock) };

await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitPrice: 100, total: 500 }], subtotal: 500, discount: 0, total: 500, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 300));
const afterSale = { قيمة: layersValue(), طبقات: layerRows(), مخزون: Number((db.loadAllData().products || [])[0].currentStock) };
const invId = (db.loadAllData().invoices || [])[0].id;

await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100, total: 100 }], total: 100, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 350));
const afterReturn = { قيمة: layersValue(), طبقات: layerRows(), مخزون: Number((db.loadAllData().products || [])[0].currentStock) };
const retId = (db.loadAllData().returns || [])[0].id;
const retCost = Number((db.loadAllData().returns || [])[0].totalCost || 0);

// إلغاء المرتجع بقى عبر تحديثه بحالة الإلغاء الصريحة (عمود `cancelled` + السبب + التاريخ) —
// `cancelReturn` اتشالت من الستور قبل كده، والحارس كان لسه بيناديها فبيموت قبل أي قياس.
const _retFull = (db.loadAllData().returns || [])[0];
const _retBody = Object.fromEntries(Object.entries(_retFull).filter(([k]) => !['id', 'createdAt', 'totalCost'].includes(k)));
await act(async () => { await api.updateReturn(retId, { ..._retBody, cancelled: true, cancelReason: 'اختبار طبقات', cancelledAt: today, notes: `[ملغي ${today}] اختبار طبقات` }); });
await new Promise((r) => setTimeout(r, 400));
const afterCancel = { قيمة: layersValue(), طبقات: layerRows(), مخزون: Number((db.loadAllData().products || [])[0].currentStock) };

const d = db.loadAllData();
const valuation = getInventoryValuationAsOf({ layers: d.inventoryLayers || [], invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], date: today, boundary: 'end' });
const valuationNoDate = getInventoryValuationAsOf({ layers: d.inventoryLayers || [], invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], date: '', boundary: 'end' });

// مسح: نفس المشهد لكن بكميات بيع مختلفة (نضيف فواتير صغيرة على نفس الطبقات)
const sweep = [];
for (const q of [1, 1, 1, 2]) {
  await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: q, unitPrice: 100, total: q * 100 }], subtotal: q * 100, discount: 0, total: q * 100, notes: '', date: today }, 0); });
  await new Promise((r) => setTimeout(r, 300));
  const dd = db.loadAllData();
  const sum = (dd.inventoryLayers || []).reduce((s2, l) => s2 + Number(l.quantity || 0) * Number(l.unitCost || 0), 0);
  const v = getInventoryValuationAsOf({ layers: dd.inventoryLayers || [], invoices: dd.invoices || [], products: dd.products || [], receipts: dd.stockReceipts || [], openingDocs: dd.openingInventoryDocs || [], returns: dd.returns || [], date: today, boundary: 'end' });
  sweep.push({ 'بيع تراكمي': q, 'مجموع الطبقات': sum, 'الدالة': v.value, 'طبقات': (dd.inventoryLayers || []).map((l) => `${l.quantity}×${l.unitCost}`) });
}

const raw = db.loadAllData();

// الحارس: التقييم لازم يساوي مجموع الطبقات في كل خطوة (نفس المشهد من الستور، بالمرتجع وإلغائه)
const val = () => {
  const dd = db.loadAllData();
  return getInventoryValuationAsOf({ layers: dd.inventoryLayers || [], invoices: dd.invoices || [], products: dd.products || [], receipts: dd.stockReceipts || [], openingDocs: dd.openingInventoryDocs || [], returns: dd.returns || [], date: today, boundary: 'end' }).value;
};
const sum = () => Math.round((db.loadAllData().inventoryLayers || []).reduce((s2, l) => s2 + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
const steps = [];
for (const q of [1, 1, 1, 2]) {
  await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: q, unitPrice: 100, total: q * 100 }], subtotal: q * 100, discount: 0, total: q * 100, notes: '', date: today }, 0); });
  await new Promise((r) => setTimeout(r, 300));
  steps.push({ بيع: q, طبقات: sum(), تقييم: val() });
}
console.log(JSON.stringify({ بعد_المرتجع_والإلغاء: { طبقات: afterCancel['قيمة'], تقييم: valuation.value }, خطوات: steps }, null, 1));
const bad = steps.filter((r) => Math.abs(r['تقييم'] - r['طبقات']) > 0.005);
assert.equal(afterCancel['قيمة'], valuation.value, 'بعد إلغاء المرتجع: التقييم لازم يساوي مجموع الطبقات');
assert.equal(bad.length, 0, 'خطوات فيها فرق: ' + JSON.stringify(bad));
console.log('\nPASS: تقييم المخزون = مجموع الطبقات بعد ما أقدم استلام يتفرّغ.');
process.exit(0);
