/**
 * PC-014 (تكملة): الإجمالي المحفوظ لمرتجع المندوب = سعر الطبقة × الكمية، مش إجمالي الشاشة.
 * PC-072: سطر تدقيق تعديل الاستلام بيقول تكلفة الوحدة قبل/بعد.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString(); const today = now.slice(0, 10);
db.saveAllData({
  customers: [], representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 20, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [{ id: 'rec1', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 70 }], totalValue: 350, paidAmount: 0, date: today, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 20, unitCost: 70, receiptId: 'rec1', date: '2026-01-01' }],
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
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc014b-${process.pid}.mjs`);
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

// مرتجع ٢ بسعر شاشة ١٠٠ وإجمالي شاشة ٢٠٠ ⇒ المحفوظ لازم ٢×٧٠ = ١٤٠
await act(async () => await api.addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 100, total: 200 }], totalValue: 200, paidAmount: 0, date: today, notes: '' }));
await new Promise((r) => setTimeout(r, 250));
const rr = (db.loadAllData().representativeReturns || [])[0] || {};
console.log(`  المرتجع المحفوظ: سعر=${(rr.items || [])[0]?.unitPrice} · الإجمالي=${rr.totalValue}`);
eq('١) سعر الوحدة = طبقة ٧٠', (rr.items || [])[0]?.unitPrice, 70);
eq('٢) والإجمالي المحفوظ ١٤٠ مش ٢٠٠', rr.totalValue, 140);

// PC-072: تعديل تكلفة الاستلام ٧٠ ← ٩٥ ⇒ سطر التدقيق فيه التكلفة قبل/بعد
await act(async () => await api.updateStockReceipt('rec1', { representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 95 }], paidAmount: 0, date: today, notes: '' }));
await new Promise((r) => setTimeout(r, 300));
const audits = (db.loadAllData().auditLogs || []).filter(a => String(a.entity || '') === 'stockReceipt');
const upd = audits.find(a => String(a.action || '') === 'update') || {};
console.log(`  تدقيق التعديل: ${JSON.stringify(String(upd.details || '').slice(0, 160))}`);
eq('٣) فيه سطر تدقيق للتعديل', !!upd.details, true);
eq('٤) وفيه تكلفة الوحدة قبل/بعد', /مانكوزيب=70/.test(String(upd.details || '')) && /مانكوزيب=95/.test(String(upd.details || '')), true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
