/**
 * معاينة مرتجع المندوب = المحفوظ (مقاس المحاكاة ١١:٤٦).
 *
 * العيب: لما السطرين بيتضافوا بنفس السعر المقترح، الشاشة بتدمجهم ٧×٢٠٠ = ١٤٠٠، والحفظ بيعيد
 * التسعير FIFO ويسجّل ٩٠٠ (٥@١٠٠ + ٢@٢٠٠). نفس عيلة AGP-061 في اتجاه تاني.
 *
 * الحارس بيقيس دالة المعاينة اللي الشاشة بتستخدمها (`priceRepReturnByFifo`) على المحفوظ الفعلي
 * من الستور — مش بيحسب رقم بنفسه.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const rep = { id: 'r1', name: 'مندوب ١', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now };
db.saveAllData({
  customers: [], representatives: [rep],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [
    { id: 'rc1', representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: now },
    { id: 'rc2', representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-11', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 200 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: now }
  ],
  inventoryLayers: [
    { id: 'rc1::2026-12-10::100', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'rc1', date: '2026-12-10' },
    { id: 'rc2::2026-12-11::200', productId: 'p1', quantity: 5, unitCost: 200, receiptId: 'rc2', date: '2026-12-11' }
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
const out = path.join(ROOT, 'node_modules', '.tmp', `agp-preview-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { getRepresentativeReturnValue } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export { priceRepReturnByFifo } from ${JSON.stringify(path.join(ROOT, 'src/lib/repReturnPricing.ts'))};\nexport { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const mod = await import(out);
const { AppProvider, useApp } = mod;
// على البناء القديم مفيش الدالة المشتركة: بنستخدم اللي الشاشة القديمة كانت بتحسب بيه
// (مجموع كمية × سعر مكتوب) عشان الحارس يقيس الفرق بالرقم بدل ما يموت على استيراد ناقص.
const priceRepReturnByFifo = typeof mod.priceRepReturnByFifo === 'function'
  ? mod.priceRepReturnByFifo
  : (items) => {
      const legacy = mod.getRepresentativeReturnValue({ items }, []);
      return { total: legacy == null ? null : legacy, lines: [], unknownLines: 0 };
    };
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// نفس اللي الشاشة بتعمله لما السطرين يتضافوا بنفس السعر المقترح (٢٠٠): بتدمجهم ٧×٢٠٠
const previewItems = [{ productId: 'p1', productName: 'صنف', quantity: 7, unitPrice: 200 }];
const layers = db.loadAllData().inventoryLayers || [];
const preview = priceRepReturnByFifo(previewItems, layers);
console.log('  المعاينة:', JSON.stringify(preview));

await act(async () => {
  await api.addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-12', notes: '',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 7, unitPrice: 200, total: 1400 }], total: 1400
  });
});
await new Promise((r) => setTimeout(r, 400));
const saved = (db.loadAllData().representativeReturns || [])[0];
const savedTotal = Number(saved && (saved.totalValue ?? saved.total));
console.log('  المحفوظ:', savedTotal, '· أسعار السطور:', JSON.stringify((saved.items || []).map((i) => Number(i.unitPrice))));

eq('١) المعاينة = المحفوظ بالقرش', preview.total, savedTotal);
eq('٢) والمعاينة ٩٠٠ (٥@١٠٠ + ٢@٢٠٠) مش ١٤٠٠', preview.total, 900);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
