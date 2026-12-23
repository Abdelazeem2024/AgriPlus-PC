/**
 * PC-071 (قرار عبدالعظيم ١٤ ديسمبر): أي مستند بتاريخ بعد النهاردة ⇒ تحذير أحمر + «متابعة».
 * المسارات الأربعة: فاتورة بيع · مرتجع · تحصيل · استلام.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString(); const today = now.slice(0, 10);
const future = new Date(Date.now() + 160*864e5).toISOString().slice(0,10);
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 20, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 20, unitCost: 100, receiptId: 'rc', date: '2026-01-01' }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = []; const confirms = []; let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: (m) => { confirms.push(String(m)); return confirmAnswer; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc071-${process.pid}.mjs`);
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
const futureWarned = () => confirms.some(m => /في المستقبل/.test(m) && /2027-06-01/.test(m));

confirms.length = 0; confirmAnswer = true;
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: future }, 0); });
await new Promise((r) => setTimeout(r, 200));
eq('١) فاتورة بتاريخ مستقبلي ⇒ تحذير', futureWarned(), true);

confirms.length = 0; alerts.length = 0;
await act(async () => { await api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 10, date: future, notes: '' }, { overpayConfirmed: true }); });
await new Promise((r) => setTimeout(r, 200));
eq('٢) تحصيل بتاريخ مستقبلي ⇒ رفض مبكر مسمّى (PC-047: فلوس ما دخلتش)', (db.loadAllData().collections || []).length === 0 && alerts.some(m => /2027-06-01/.test(m) && /بعد النهارده/.test(m)), true);

confirms.length = 0;
await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitCost: 100 }], paidAmount: 0, date: future, notes: '' }); });
await new Promise((r) => setTimeout(r, 200));
eq('٣) استلام بتاريخ مستقبلي ⇒ تحذير', futureWarned(), true);

confirms.length = 0;
const invId = (db.loadAllData().invoices || [])[0]?.id || '';
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: '', date: future }); });
await new Promise((r) => setTimeout(r, 200));
eq('٤) مرتجع بتاريخ مستقبلي ⇒ تحذير', futureWarned(), true);

// الرفض بيمنع
confirms.length = 0; confirmAnswer = false;
const before = (db.loadAllData().stockReceipts || []).length;
await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitCost: 100 }], paidAmount: 0, date: future, notes: '' }); });
await new Promise((r) => setTimeout(r, 200));
eq('٥) رفض التحذير بيمنع الحفظ', (db.loadAllData().stockReceipts || []).length, before);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
