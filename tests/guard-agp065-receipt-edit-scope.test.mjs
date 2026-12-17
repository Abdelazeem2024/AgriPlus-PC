/**
 * AGP-065 (B-NEW-5، مقاس المشرف ١١:٢٨): تصحيح تكلفة استلام مندوب كان بيعيد تسعير **مرتجعات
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
const rep = (id, name) => ({ id, name, phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now });
db.saveAllData({
  customers: [],
  representatives: [rep('r1', 'مندوب ١'), rep('r2', 'مندوب ٢')],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 7, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [
    { id: 'rc1', representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitCost: 100 }], totalValue: 200, paidAmount: 0, notes: '', createdAt: now },
    { id: 'rc2', representativeId: 'r2', representativeName: 'مندوب ٢', date: '2026-12-11', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: now }
  ],
  inventoryLayers: [
    { id: 'rc1::2026-12-10::100', productId: 'p1', quantity: 2, unitCost: 100, receiptId: 'rc1', date: '2026-12-10' },
    { id: 'rc2::2026-12-11::100', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'rc2', date: '2026-12-11' }
  ],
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
const out = path.join(ROOT, 'node_modules', '.tmp', `agp065-${process.pid}.mjs`);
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

// ١) مرتجع مندوب ١ (٢ وحدة) — بيتصرف من rc1
await act(async () => { await api.addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-12', notes: '', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }], total: 200 }); });
await new Promise((r) => setTimeout(r, 350));
// ٢) مرتجع مندوب ٢ (٢ وحدة) — بيتصرف من rc2
await act(async () => { await api.addRepresentativeReturn({ representativeId: 'r2', representativeName: 'مندوب ٢', date: '2026-12-13', notes: '', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }], total: 200 }); });
await new Promise((r) => setTimeout(r, 350));

const before = db.loadAllData().representativeReturns || [];
const rr1 = before.find((r) => r.representativeId === 'r1');
const rr2 = before.find((r) => r.representativeId === 'r2');
assert.ok(rr1 && rr2, 'المرتجعان ما اتحفظوش');
const consumed = (r) => (r.items[0].consumedLayers || []).map((l) => String(l.receiptId || '')).join(',');
console.log('  استهلاك المرتجعات:', JSON.stringify({ rr1: consumed(rr1), rr2: consumed(rr2) }));
eq('٠) كل مرتجع استهلك من استلامه (rc1 / rc2)', { a: consumed(rr1), b: consumed(rr2) }, { a: 'rc1', b: 'rc2' });

// ٣) تصحيح تكلفة استلام مندوب ١: ١٠٠ → ١٢٠
await act(async () => { await api.updateStockReceipt('rc1', { representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitCost: 120 }], totalValue: 240, paidAmount: 0, notes: '' }, { confirmNegativeStock: true }); });
await new Promise((r) => setTimeout(r, 500));

const after = db.loadAllData().representativeReturns || [];
const a1 = after.find((r) => r.representativeId === 'r1');
const a2 = after.find((r) => r.representativeId === 'r2');
console.log('  بعد التصحيح:', JSON.stringify({
  r1: { unitPrice: Number(a1.items[0].unitPrice), totalValue: Number(a1.totalValue) },
  r2: { unitPrice: Number(a2.items[0].unitPrice), totalValue: Number(a2.totalValue) }
}));
eq('١) مرتجع مندوب ١ (اللي استهلك من الاستلام المعدَّل) اتسعّر ١٢٠', Number(a1.items[0].unitPrice), 120);
eq('٢) وإجماليه ٢٤٠', Number(a1.totalValue), 240);
eq('٣) مرتجع مندوب ٢ (استلام تاني) **ما اتلمسش**: ١٠٠', Number(a2.items[0].unitPrice), 100);
eq('٤) وإجماليه فضل ٢٠٠', Number(a2.totalValue), 200);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
