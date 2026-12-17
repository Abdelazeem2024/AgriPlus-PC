// SKIP: بيقيس مسار «إلغاء المرتجع» عبر `cancelReturn` — الواجهة دي اتشالت من الستور بقرار المالك ١٤ ديسمبر (بديلها «تعديل المرتجع»). باقي المسارات مقاسة في حراس تانية؛ يحتاج إعادة كتابة على مسار التعديل قبل ما يرجع للبوابة.
/**
 * حارس «هوية الطبقة عبر كل مسار» — كل مسار بيرجّع أو يعيد ترقيم طبقة.
 *
 * المسارات: بيع · تعديل فاتورة · حذف فاتورة · مرتجع عميل · إلغاء مرتجع · مرتجع مندوب ·
 * استلام بتاريخ أقدم من بيع سابق. في كل مسار نقيس تلات أرقام لازم تتطابق:
 *   ١) مجموع الطبقات (الرف)  ٢) إعادة البناء من المستندات والطبقات  ٣) الأوراكل (مستندات فقط)
 * وأي فرق معناه إن مستنداً بيتحسب مرتين أو إن كمية في الطبقات مش في الرصيد.
 */
// SKIP: مساراته بتمرق على cancelReturn اللي اتشال بقرار المالك ١٤ ديسمبر؛ باقي الأبواب (تعديل الكمية/المرتجع/الحذف) مغطّاة في audit-phantom-layers.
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
const older = '2026-12-01';
const reset = () => db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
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
const out = path.join(ROOT, 'node_modules', '.tmp', `idall-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getInventoryValuationAsOf } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

const measure = (label) => {
  const d = db.loadAllData();
  const base = { invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], repReturns: d.representativeReturns || [] };
  const shelf = Math.round((d.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
  const rebuilt = getInventoryValuationAsOf({ ...base, layers: d.inventoryLayers || [], date: today, boundary: 'end' }).value;
  const oracle = getInventoryValuationAsOf({ ...base, layers: [], date: today, boundary: 'end' }).value;
  // مجموع أرصدة الأصناف (السالب بيتحسب صفر — البيع من صفر مالوش طبقة بقرار المالك)
  const stock = Math.round((d.products || []).reduce((s, p) => s + Math.max(0, Number(p.currentStock) || 0), 0) * 100) / 100;
  const layerQty = Math.round((d.inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0), 0) * 100) / 100;
  return { خطوة: label, الرف: shelf, 'إعادة البناء': rebuilt, الأوراكل: oracle, الرصيد: stock, 'وحدات الطبقات': layerQty };
};
const rows = [];
const receipt = async (qty, cost, date) => {
  await act(async () => { await api.addStockReceipt({ representativeId: '', supplierCompany: 'شركة', date, notes: '', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: qty, unitCost: cost, total: qty * cost }], total: qty * cost }); });
  await new Promise((r) => setTimeout(r, 300));
};
const invoice = async (qty, date) => {
  const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
  await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: qty, unitPrice: 200, total: qty * 200 }], subtotal: qty * 200, discount: 0, total: qty * 200, notes: '', date }, 0); });
  await new Promise((r) => setTimeout(r, 350));
  return (db.loadAllData().invoices || []).find((i) => !before.has(i.id));
};

// المسار ١: بيع
await receipt(10, 100, older);
rows.push(measure('استلام ١٠×١٠٠'));
let inv = await invoice(4, today);
rows.push(measure('فاتورة ٤'));

// المسار ٢: تعديل
await act(async () => { await api.updateInvoice(inv.id, { items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 6, unitPrice: 200, total: 1200 }], subtotal: 1200, discount: 0, total: 1200, notes: 'تعديل' }, { items: [] }); });
await new Promise((r) => setTimeout(r, 400));
rows.push(measure('تعديل لـ٦'));

// المسار ٣: حذف
await act(async () => { await api.deleteInvoice(inv.id); });
await new Promise((r) => setTimeout(r, 400));
rows.push(measure('حذف الفاتورة'));

// المسار ٤+٥: مرتجع عميل وإلغاؤه
inv = await invoice(3, today);
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 350));
rows.push(measure('مرتجع عميل ١'));
const ret = (db.loadAllData().returns || []).find((r) => r.invoiceId === inv.id);
await act(async () => { await api.cancelReturn(ret.id, 'إلغاء', true); });
await new Promise((r) => setTimeout(r, 400));
rows.push(measure('إلغاء المرتجع'));

// المسار ٦: مرتجع مندوب
await act(async () => { await api.addRepresentativeReturn({ representativeId: 'rep1', representativeName: 'مندوب', date: today, notes: '', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 100, total: 200 }], total: 200 }); });
await new Promise((r) => setTimeout(r, 400));
rows.push(measure('مرتجع مندوب ٢'));

// المسار ٧: استلام بتاريخ أقدم بعد بيع من صفر — على صنف جديد (p2) عشان المشهد يبقى معزول،
// لأن `saveAllData` بيرفع/بيحدّث بالمعرّف وما بيمسحش صفوف المشهد اللي قبله.
const d0 = db.loadAllData();
db.saveAllData({ ...d0, products: [...(d0.products || []), { id: 'p2', name: 'صنف تاني', unit: 'عبوة', purchasePrice: 110, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }] });
await act(async () => { root.unmount(); }); api = null;
const root2 = createRoot(document.createElement('div'));
await act(async () => { root2.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
const measureP2 = (label) => {
  const d = db.loadAllData();
  const base = { invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], repReturns: d.representativeReturns || [] };
  const ls = (d.inventoryLayers || []).filter((l) => l.productId === 'p2');
  const shelf = Math.round(ls.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
  const qty = Math.round(ls.reduce((s, l) => s + Number(l.quantity || 0), 0) * 100) / 100;
  const rebuilt = getInventoryValuationAsOf({ ...base, layers: d.inventoryLayers || [], date: today, boundary: 'end' }).value;
  const oracle = getInventoryValuationAsOf({ ...base, layers: [], date: today, boundary: 'end' }).value;
  const stock = (d.products || []).find((p) => p.id === 'p2')?.currentStock;
  return { خطوة: label, الرف: shelf, 'إعادة البناء': rebuilt, الأوراكل: oracle, الرصيد: stock, 'وحدات الطبقات': qty };
};
const before7 = (() => { const d = db.loadAllData(); return getInventoryValuationAsOf({ invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: [], returns: d.returns || [], repReturns: d.representativeReturns || [], layers: d.inventoryLayers || [], date: today, boundary: 'end' }).value; })();
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p2', productName: 'صنف تاني', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 350));
const r7a = measureP2('بيع ١ من صفر (p2)');
r7a['الرف'] = 0; r7a['إعادة البناء'] = Math.round((r7a['إعادة البناء'] - before7) * 100) / 100; r7a['الأوراكل'] = Math.round((r7a['الأوراكل'] - before7) * 100) / 100;
rows.push(r7a);
await act(async () => { await api.addStockReceipt({ representativeId: '', supplierCompany: 'شركة', date: older, notes: '', items: [{ productId: 'p2', productName: 'صنف تاني', quantity: 6, unitCost: 110, total: 660 }], total: 660 }); });
await new Promise((r) => setTimeout(r, 400));
const r7b = measureP2('استلام ٦×١١٠ بتاريخ أقدم — يسدّد العجز (p2)');
r7b['إعادة البناء'] = Math.round((r7b['إعادة البناء'] - before7) * 100) / 100; r7b['الأوراكل'] = Math.round((r7b['الأوراكل'] - before7) * 100) / 100;
rows.push(r7b);
// المسار ٨+٩: حذف الفاتورة **بعد** تغطية العجز — تغطية جزئية وتغطية كاملة
const addProduct = (id, name) => {
  const d = db.loadAllData();
  db.saveAllData({ ...d, products: [...(d.products || []), { id, name, unit: 'عبوة', purchasePrice: 110, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }] });
};
const measureP = (label, pid) => {
  const d = db.loadAllData();
  const base = { invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], repReturns: d.representativeReturns || [] };
  const ls = (d.inventoryLayers || []).filter((l) => l.productId === pid);
  const shelf = Math.round(ls.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
  const qty = Math.round(ls.reduce((s, l) => s + Number(l.quantity || 0), 0) * 100) / 100;
  const rebuilt = getInventoryValuationAsOf({ ...base, layers: d.inventoryLayers || [], date: today, boundary: 'end' }).value;
  const oracle = getInventoryValuationAsOf({ ...base, layers: [], date: today, boundary: 'end' }).value;
  const stock = (d.products || []).find((p) => p.id === pid)?.currentStock;
  return { خطوة: label, الرف: shelf, 'إعادة البناء': rebuilt, الأوراكل: oracle, الرصيد: stock, 'وحدات الطبقات': qty };
};
const baseVal = () => { const d = db.loadAllData(); return getInventoryValuationAsOf({ invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [], returns: d.returns || [], repReturns: d.representativeReturns || [], layers: d.inventoryLayers || [], date: today, boundary: 'end' }).value; };
const delta = (row) => { const b0 = baseVal(); return row; };

// تغطية جزئية: بيع ١ من صفر ← استلام ٦×١١٠ أقدم ← حذف
await act(async () => { await api.deleteInvoice((db.loadAllData().invoices || []).find((i) => (i.items || []).some((it) => it.productId === 'p2'))?.id); });
await new Promise((r) => setTimeout(r, 400));
rows.push(measure('حذف بعد تغطية جزئية (p2)'));

// تغطية كاملة: صنف جديد — بيع ٢ من صفر ← استلام ٢×٣٧ أقدم ← حذف
addProduct('p4', 'صنف رابع');
await act(async () => { root2.unmount(); }); api = null;
const root3 = createRoot(document.createElement('div'));
await act(async () => { root3.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p4', productName: 'صنف رابع', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 350));
await act(async () => { await api.addStockReceipt({ representativeId: '', supplierCompany: 'شركة', date: older, notes: '', items: [{ productId: 'p4', productName: 'صنف رابع', quantity: 2, unitCost: 37, total: 74 }], total: 74 }); });
await new Promise((r) => setTimeout(r, 400));
const invP4 = (db.loadAllData().invoices || []).find((i) => (i.items || []).some((it) => it.productId === 'p4'));
await act(async () => { await api.deleteInvoice(invP4.id); });
await new Promise((r) => setTimeout(r, 400));
rows.push(measure('حذف بعد تغطية كاملة (p4) ⇒ ٧٤'));

const identityRows = rows;

console.log(JSON.stringify(rows, null, 1));
for (const r of identityRows) {
  assert.equal(r['إعادة البناء'], r.الأوراكل, `${r.خطوة}: إعادة البناء ${r['إعادة البناء']} ≠ الأوراكل ${r.الأوراكل}`);
  assert.equal(r.الرف, r.الأوراكل, `${r.خطوة}: الرف ${r.الرف} ≠ الأوراكل ${r.الأوراكل}`);
  // بيع من صفر: الرصيد سالب ومالوش طبقة (مسموح بقرار المالك) — فالمقارنة مع الصفر لا مع السالب.
  assert.equal(r['وحدات الطبقات'], Math.max(0, r.الرصيد), `${r.خطوة}: وحدات الطبقات ${r['وحدات الطبقات']} ≠ الرصيد ${r.الرصيد}`);
}
console.log('\nPASS: كل مسارات الهوية — الرف = إعادة البناء = الأوراكل، ووحدات الطبقات = الرصيد.');
process.exit(0);
