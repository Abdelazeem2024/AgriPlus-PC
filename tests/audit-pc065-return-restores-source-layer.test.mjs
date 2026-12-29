/**
 * PC-065 (قرار عبدالعظيم ١٤ ديسمبر): المرتجع يرجع للطبقة **الأصلية** اللي اتستهلكت منها —
 * نفس التكلفة ونفس التاريخ — مش طبقة جديدة بتاريخ المرتجع.
 * مقاس: شراء ٥×٦٠ (12-01) · شراء ٥×٨٠ (12-05) · بيع ٢ · مرتجع ١ ⇒ الطبقات: ٤×٦٠ (12-01) + ٥×٨٠ (12-05).
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [
    { id: 'L1', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'rc1', date: '2026-12-01' },
    { id: 'L2', productId: 'p1', quantity: 5, unitCost: 80, receiptId: 'rc2', date: '2026-12-05' }
  ],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc065b-${process.pid}.mjs`);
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

await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, notes: '', date: '2026-12-06' }, 0); });
await new Promise((r) => setTimeout(r, 250));
const invId = (db.loadAllData().invoices || [])[0]?.id;
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: '', date: '2026-12-20' }); });
await new Promise((r) => setTimeout(r, 300));
const layers = (db.loadAllData().inventoryLayers || []).filter(l => l.productId === 'p1')
  .map(l => ({ q: Number(l.quantity || 0), cost: Number(l.unitCost || 0), date: String(l.date || '').slice(0, 10) }))
  .sort((a, b) => a.date.localeCompare(b.date));
console.log(`  الطبقات: ${JSON.stringify(layers)}`);
eq('١) الطبقة الأصلية رجعت ٤×٦٠ بتاريخ 12-01 (مقسومة بإتاحة المرتجع U01)', layers.filter(l => l.cost === 60 && l.date === '2026-12-01').reduce((sum, l) => sum + l.q, 0), 4);
eq('٢) والطبقة التانية فضلت ٥×٨٠ بتاريخ 12-05', layers.some(l => l.q === 5 && l.cost === 80 && l.date === '2026-12-05'), true);
eq('٣) ومفيش طبقة مرتجع بتاريخ 12-20', layers.some(l => l.date === '2026-12-20'), false);
eq('٤) وإجمالي الوحدات ٩ (١٠ − بيع ٢ + مرتجع ١)', layers.reduce((s, l) => s + l.q, 0), 9);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
