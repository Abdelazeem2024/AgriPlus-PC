/** C-02 (قياس ١٤ ديسمبر): تكلفة مجهولة (بلا طبقات) — هل بترجع «معروفة» بسعر الشراء الحالي عند المرتجع/الاستعادة؟ */
const { boot } = await import('./helpers/repro/_harness.mjs');
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13';
// صنف بلا أي طبقة ولا مستند: تكلفته مجهولة فعلاً. سعر الشراء الحالي ٦٠ (عرض فقط، مش تكلفة بيع).
db.saveAllData({ customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }], representatives: [], products: [{ id: 'p1', name: 'صنف أ', unit: 'كيس', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 5, createdAt: D, updatedAt: D }], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: D });
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = { getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }), dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p), licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }), dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }), showMessageSync: () => {}, showConfirmSync: () => true };
const out = path.join(ROOT, 'node_modules', '.tmp', `c02-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise(r => setTimeout(r, 25));
const wait = () => new Promise(r => setTimeout(r, 350));
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 100, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: D }, 0); });
await wait();
const inv = db.loadAllData().invoices[0];
const line = inv.items[0];
console.log(`سطر البيع: costAtSale=${JSON.stringify(line.costAtSale)} · costUnknown=${JSON.stringify(line.costUnknown)} · costEstimated=${JSON.stringify(line.costEstimated)} · stockShortfall=${JSON.stringify(line.stockShortfall)}`);
await act(async () => { await api.addReturn({ invoiceId: inv.id, customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 100, total: 100 }], total: 100, date: D, notes: '' }); });
await wait();
const d2 = db.loadAllData();
const ret = (d2.returns || [])[0];
if (ret) {
  const ri = ret.items[0];
  console.log(`سطر المرتجع: costAtSale=${JSON.stringify(ri.costAtSale)} · costUnknown=${JSON.stringify(ri.costUnknown)} · totalCost=${JSON.stringify(ret.totalCost)} · costUnknown(المرتجع)=${JSON.stringify(ret.costUnknown)}`);
} else { console.log('المرتجع ما اتحفظش'); }
const ls = (d2.inventoryLayers || []).filter(l => l.productId === 'p1');
console.log(`الطبقات بعد المرتجع: ${JSON.stringify(ls.map(l => `${l.quantity}×${l.unitCost}${l.costUnknown ? ' (مجهولة)' : ''}`))} · الرصيد=${(d2.products || []).find(p => p.id === 'p1')?.currentStock}`);
process.exit(0);
