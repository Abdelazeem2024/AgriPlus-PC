/**
 * AGP-059 (مقاس المشرف ١١:٣١): تصحيح تكلفة استلام مندوب كان بيعيد تسعير **مرتجعات
 * مندوبين تانيين** لنفس الصنف بنفس السعر، حتى لو مرتجعهم اتصرف من استلام تاني.
 *
 * السيناريو: استلام rc1 (مندوب ١) ٢×١٠٠ · استلام rc2 (مندوب ٢) ٥×١٠٠ · مرتجع مندوب ١ ٢ وحدة
 * (اتصرف من rc1) · مرتجع مندوب ٢ ٢ وحدة (اتصرف من rc2) ⇒ تصحيح تكلفة rc1 لـ١٢٠:
 *   الصح: مرتجع مندوب ١ بقى ١٢٠×٢ = ٢٤٠، ومرتجع مندوب ٢ **يفضل** ١٠٠×٢ = ٢٠٠.
 *   العيب: الاتنين بقوا ١٢٠ — رصيد مندوب ٢ اتحرك بلا مستند.
 *
 * الحارس بيمشي على مسار المنتج الحقيقي: `addRepresentativeReturn` و`updateStockReceipt` من الستور.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const cust = (id, name) => ({ id, name, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now });
const rep = (id, name) => ({ id, name, phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now });
db.saveAllData({
  customers: [cust('c1', 'أحمد')],
  representatives: [rep('r1', 'مندوب أ')],
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب أ', date: '2026-12-10', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'rc1::2026-12-10::100', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'rc1', date: '2026-12-10' }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-1' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `agp059-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

await act(async () => {
  await api.addInvoice({ customerId: 'c1', customerName: 'أحمد', date: '2026-12-12', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '' }, 0);
});
await new Promise((r) => setTimeout(r, 350));
const inv = (db.loadAllData().invoices || [])[0];
await act(async () => { await api.addCollection({ customerId: 'c1', customerName: 'أحمد', amount: 100, invoiceId: inv.id, date: '2026-12-12', notes: '' }); });
await new Promise((r) => setTimeout(r, 300));
await act(async () => { await api.addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب أ', date: '2026-12-13', notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 }], total: 100 }); });
await new Promise((r) => setTimeout(r, 350));

await act(async () => { await api.updateCustomer('c1', { name: 'أحمد الجديد' }); });
await new Promise((r) => setTimeout(r, 300));
await act(async () => { await api.updateRepresentative('r1', { name: 'مندوب ب' }); });
await new Promise((r) => setTimeout(r, 300));
await act(async () => { await api.updateProduct('p1', { name: 'مبيد جديد' }); });
await new Promise((r) => setTimeout(r, 300));

const after = db.loadAllData();
const inv2 = (after.invoices || [])[0];
const col2 = (after.collections || [])[0];
const rc2 = (after.stockReceipts || [])[0];
const rr2 = (after.representativeReturns || [])[0];
console.log('  المستندات بعد التسمية:', JSON.stringify({
  invoice: inv2.customerName, collection: col2.customerName, receipt: rc2.representativeName,
  invoiceItem: inv2.items[0].productName, receiptItem: rc2.items[0].productName, repReturnItem: rr2.items[0].productName,
  repReturn: rr2.representativeName
}));
eq('١) اسم العميل في الفاتورة اتحدّث', inv2.customerName, 'أحمد الجديد');
eq('٢) اسم العميل في التحصيل اتحدّث', col2.customerName, 'أحمد الجديد');
eq('٣) اسم المندوب في الاستلام اتحدّث', rc2.representativeName, 'مندوب ب');
eq('٤) اسم المندوب في مرتجع المندوب اتحدّث', rr2.representativeName, 'مندوب ب');
eq('٥) اسم الصنف في سطر الفاتورة اتحدّث', inv2.items[0].productName, 'مبيد جديد');
eq('٦) اسم الصنف في سطر الاستلام اتحدّث', rc2.items[0].productName, 'مبيد جديد');
eq('٧) اسم الصنف في سطر مرتجع المندوب اتحدّث', rr2.items[0].productName, 'مبيد جديد');
eq('٨) والجدول الأب اتحدّث كمان', [after.customers[0].name, after.representatives[0].name, after.products[0].name], ['أحمد الجديد', 'مندوب ب', 'مبيد جديد']);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
