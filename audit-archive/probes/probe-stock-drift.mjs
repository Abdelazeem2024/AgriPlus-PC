/**
 * تدقيق مستقل — هل «رصيد الصنف لا يطابق طبقاته» بيتولد على مسار نظيف في 1.7.38؟
 *
 * بلاغ قارئ الاستخدام (١٢ ديسمبر) على 1.7.30: بعد اعتماد بضاعة أول المدة (٤٠ + ٢٥) ظهر بند أحمر
 * «صنفان رصيدهم لا يطابق طبقاتهم، فرق -٦٥.٠٠». لو بيتكرر على 1.7.38 فهو عيب فلوس (تقييم مخزون
 * ورقم على شاشة الأصناف والتقارير)، ولو مش بيتكرر فهو اتصلح.
 *
 * القياس: نفس دالة الشاشة `getStockLayerDrift` على بيانات القرص بعد مسار كامل:
 * أول المدة (اعتماد) → بيع → مرتجع → إلغاء المرتجع.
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
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [
    { id: 'p1', name: 'سماد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now },
    { id: 'p2', name: 'مبيد', unit: 'عبوة', purchasePrice: 150, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }
  ],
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: () => {}, showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `drift-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getStockLayerDrift, getOpeningDocUnitsWithoutLayers } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getStockLayerDrift, getOpeningDocUnitsWithoutLayers } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

const drift = () => {
  const d = db.loadAllData();
  const r = getStockLayerDrift(d.products || [], d.inventoryLayers || [], {
    docUnitsByProduct: getOpeningDocUnitsWithoutLayers(d.openingInventoryDocs || [], d.inventoryLayers || [])
  });
  return { products: r.products, totalDifference: r.totalDifference, rows: (r.rows || []).map((x) => ({ name: x.productName, stock: x.stock, layers: x.layers, diff: x.difference })) };
};

const steps = [];
steps.push({ step: 'قبل أي حاجة', drift: drift() });

// أول المدة: صنفان ٤٠ و٢٥
const doc = {
  id: 'doc1', docNumber: 'OP-1', openingDate: today, date: today, createdAt: now, updatedAt: now,
  status: 'draft', entryMode: 'manual', groupsJson: '[]',
  items: [
    { productId: 'p1', productName: 'سماد', quantity: 40, unitCost: 100 },
    { productId: 'p2', productName: 'مبيد', quantity: 25, unitCost: 150 }
  ],
  itemCount: 2, totalQuantity: 65, totalValuedAmount: 7750, unknownCostCount: 0, notes: ''
};
// مسار الشاشة الحقيقي: حفظ مسودة أولاً، وبعدين الاعتماد من المسودة المحفوظة
const savedDraft = await act(async () => api.saveOpeningDraft(doc));
await new Promise((r) => setTimeout(r, 500));
const onDiskDraft = (db.loadAllData().openingInventoryDocs || [])[0];
console.log('draft on disk:', onDiskDraft ? `${onDiskDraft.id}|${onDiskDraft.status}|${(onDiskDraft.items || []).length} بند` : 'مفيش — المسودة ما اتحفظتش');
const approveRes = await act(async () => api.approveOpeningInventory(onDiskDraft || savedDraft, 'المالك'));
console.log('approve:', JSON.stringify(approveRes));
await new Promise((r) => setTimeout(r, 500));
steps.push({ step: 'بعد اعتماد أول المدة (٤٠ + ٢٥)', drift: drift() });

// نفس الاعتماد تاني (ضغط مكرر / مستند مكرر): المفروض ما يضاعفش الطبقات
const again = await act(async () => api.approveOpeningInventory(doc, 'المالك'));
await new Promise((r) => setTimeout(r, 400));
const afterAgain = db.loadAllData();
steps.push({ step: 'اعتماد تاني لنفس المستند', approveAgain: again && again.ok, p1: (afterAgain.products || []).find((p) => p.id === 'p1')?.currentStock, layers: (afterAgain.inventoryLayers || []).map((l) => `${l.productId}:${l.quantity}@${l.receiptId}`), drift: drift() });

// بيع ١٠ من الصنف الأول
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'سماد', quantity: 10, unitPrice: 200, total: 2000 }], subtotal: 2000, discount: 0, total: 2000, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 350));
steps.push({ step: 'بعد بيع ١٠', drift: drift() });

// مرتجع ٤ ثم إلغاؤه
const invId = (db.loadAllData().invoices || [])[0].id;
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'سماد', quantity: 4, unitPrice: 200, total: 800 }], total: 800, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 350));
steps.push({ step: 'بعد مرتجع ٤', drift: drift() });
const retId = (db.loadAllData().returns || [])[0].id;
await act(async () => { await api.cancelReturn(retId, 'اختبار'); });
await new Promise((r) => setTimeout(r, 400));
steps.push({ step: 'بعد إلغاء المرتجع', drift: drift() });

const disk = db.loadAllData();
console.log(JSON.stringify({
  steps,
  'القرص': { p1: (disk.products || []).find((p) => p.id === 'p1')?.currentStock, p2: (disk.products || []).find((p) => p.id === 'p2')?.currentStock, layers: (disk.inventoryLayers || []).map((l) => `${l.productId}:${l.quantity}`) }
}, null, 1));
process.exit(0);
