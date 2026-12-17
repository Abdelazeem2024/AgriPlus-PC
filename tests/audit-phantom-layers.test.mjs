/**
 * حارس «الطبقات الشبحية» — سطر اتباع من رصيد صفر (stockShortfall + تكلفة تقديرية).
 *
 * الجذر: أي عملية بترجّع السطر للمخزون كانت بتحوّل الوحدات «الشبحية» لطبقة بقيمة مخترَعة.
 * التلات أبواب: تعديل كمية الفاتورة · مرتجع عميل · حذف الفاتورة.
 *
 * المشهد الموحّد: صنف رصيده 0 (بلا طبقات) ⇒ بيع 5 وحدات (مسموح بقرار المالك) ⇒ العملية.
 * الصح في التلاتة: **صفر طبقات** والتقييم زي ما كان، ومفيش ربح «مؤكد» من بضاعة مش موجودة.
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `phantom-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));

const seedOnce = () => {
  const t = new Date().toISOString();
  db.saveAllData({
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: t, updatedAt: t }],
    representatives: [], products: ['p1', 'p2', 'p3'].map((id) => ({ id, name: 'صنف ' + id, unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 0, createdAt: t, updatedAt: t })),
    invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
    auditLogs: [], trialStart: t
  });
};
const state = (pid) => {
  const d = db.loadAllData();
  const layers = (d.inventoryLayers || []).filter((l) => String(l.productId) === pid);
  return {
    مخزون: Number((d.products || []).find((x) => x.id === pid)?.currentStock),
    طبقات: layers.length,
    كمية_الطبقات: layers.reduce((s, l) => s + Number(l.quantity || 0), 0),
    تقييم: Math.round(layers.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100
  };
};
const sell = async (pid, qty) => {
  const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
  await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: pid, productName: 'صنف ' + pid, quantity: qty, unitPrice: 100, total: qty * 100 }], subtotal: qty * 100, discount: 0, total: qty * 100, notes: '', date: today }, 0); });
  await new Promise((r) => setTimeout(r, 350));
  const inv = (db.loadAllData().invoices || []).find((i) => !before.has(i.id));
  assert.ok(inv, 'الفاتورة ما اتحفظتش — المشهد فاضي والقياس مالوش معنى');
  return inv;
};

const rows = [];
seedOnce();
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i2 = 0; i2 < 200 && !api; i2++) await new Promise((r) => setTimeout(r, 20));

// باب ١: تعديل كمية الفاتورة 5 ⇒ 3
let inv = await sell('p1', 5);
const afterSale1 = state('p1');
assert.equal(afterSale1['مخزون'], -5, 'البيع من صفر لازم يخلّي المخزون -5');
await act(async () => { await api.updateInvoice(inv.id, { items: [{ productId: 'p1', productName: 'صنف p1', quantity: 3, unitPrice: 100, total: 300 }], subtotal: 300, discount: 0, total: 300 }, { items: [] }); });
await new Promise((r) => setTimeout(r, 400));
rows.push({ الباب: 'تعديل كمية فاتورة ٥ ⇒ ٣', بعد_البيع: afterSale1, بعد_العملية: state('p1') });

// باب ٢: مرتجع وحدة
inv = await sell('p2', 5);
const afterSale2 = state('p2');
assert.equal(afterSale2['مخزون'], -5, 'بيع p2 من صفر لازم يخلّي المخزون -5');
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p2', productName: 'صنف p2', quantity: 1, unitPrice: 100, total: 100 }], total: 100, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 400));
rows.push({ الباب: 'مرتجع وحدة من سطر شبحى', بعد_البيع: afterSale2, بعد_العملية: state('p2') });

// باب ٣: حذف الفاتورة
inv = await sell('p3', 5);
const afterSale3 = state('p3');
assert.equal(afterSale3['مخزون'], -5, 'بيع p3 من صفر لازم يخلّي المخزون -5');
await act(async () => { await api.deleteInvoice(inv.id); });
await new Promise((r) => setTimeout(r, 450));
rows.push({ الباب: 'حذف الفاتورة', بعد_البيع: afterSale3, بعد_العملية: state('p3') });

console.log(JSON.stringify(rows, null, 1));
for (const r of rows) {
  assert.equal(r['بعد_العملية']['طبقات'], 0, `${r['الباب']}: مفيش طبقة شبحية (كانت ${r['بعد_العملية']['طبقات']})`);
  assert.equal(r['بعد_العملية']['تقييم'], 0, `${r['الباب']}: التقييم صفر — مفيش قيمة مخترَعة`);
}
console.log('\nPASS: التلات أبواب مابتعملش طبقات شبحية من وحدات اتباعت من رصيد مش موجود.');
process.exit(0);
