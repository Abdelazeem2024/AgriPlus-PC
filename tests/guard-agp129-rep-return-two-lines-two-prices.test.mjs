/**
 * AGP-129 (١٧ ديسمبر): مرتجع مندوب بسطرين لنفس الصنف من طبقتين بسعرين.
 *
 * العيب المقاس على الشيت: استلام ٥×١٠٠ واستلام ٥×٢٠٠ · مرتجع مندوب بسطرين (٥ ثم ٥) كان
 * بيسعّر **الاتنين** بسعر أول طبقة (١٠٠) ⇒ الإجمالي ١٠٠٠ بدل ١٥٠٠، ودين المندوب يطلع ناقص.
 * الإصلاح: كل سطر بيتسعّر من نسخة حيّة من الطبقات بتتقدم مع السطر اللي قبله (FIFO).
 *
 * الحارس بيمشي `addRepresentativeReturn` من الستور ويقيس أسعار السطور والإجمالي في القاعدة.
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
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [
    { id: 'rc1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-01', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: now },
    { id: 'rc2', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-02', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 200 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: now }
  ],
  representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [
    { id: 'rc1::2026-12-01::100', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'rc1', date: '2026-12-01' },
    { id: 'rc2::2026-12-02::200', productId: 'p1', quantity: 5, unitCost: 200, receiptId: 'rc2', date: '2026-12-02' }
  ],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `agp131-${process.pid}.mjs`);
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

let okRet = null;
await act(async () => {
  okRet = await api.addRepresentativeReturn({
    representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-05',
    items: [
      { productId: 'p1', productName: 'صنف', quantity: 5, unitPrice: 0, total: 0 },
      { productId: 'p1', productName: 'صنف', quantity: 5, unitPrice: 0, total: 0 }
    ],
    totalValue: 0, paidAmount: 0, notes: ''
  });
});
await new Promise((r) => setTimeout(r, 400));
eq('١) المرتجع اتحفظ', okRet, true);
const saved = (db.loadAllData().representativeReturns || [])[0];
assert.ok(saved, 'مفيش مرتجع مندوب في القاعدة');
const prices = (saved.items || []).map((it) => Number(it.unitPrice));
console.log('      أسعار السطور: ' + JSON.stringify(prices) + ' · الإجمالي: ' + saved.totalValue);
eq('٢) السطر الأول بسعر الطبقة الأولى ١٠٠', prices[0], 100);
eq('٣) السطر التاني بسعر الطبقة التانية ٢٠٠ (مش ١٠٠)', prices[1], 200);
eq('٤) الإجمالي ١٥٠٠ مش ١٠٠٠', Number(saved.totalValue), 1500);
const layers = (db.loadAllData().inventoryLayers || []).filter((l) => l.productId === 'p1');
eq('٥) الطبقات اتفضّت (١٠ اترجعوا)', layers.reduce((s, l) => s + Number(l.quantity || 0), 0), 0);

console.log(`\nالنتيجة: ${pass}/${pass + fail} ناجحة`);
process.exit(fail ? 1 : 0);
