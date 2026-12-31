/**
 * حارس س٥٠ (مقاس ١٤ ديسمبر) — استلام بتاريخ أقدم لازم يعيد تخصيص الفيفو للصنف.
 *
 * العيب المقاس (قبل الإصلاح): فاتورة ٤ ثم استلام ٢×١٣٩ ثم فاتورة ٤ ثم تعديل الفاتورة الأولى
 * لـ١، ثم استلام ٥×٨٣ بتاريخ **١٢/١٢** ⇒ الرف ٢٢٢ (طبقات ١×٨٣ + ١×١٣٩) والأوراكل ٢٧٨.
 * السبب: الفاتورة الأولى اتخصّصت لطبقة ١٣٩ قبل وجود طبقة ٨٣، والتخصيص ما اتعادش.
 * بعد الإصلاح: الرف = الأوراكل = ٢٧٨ (٢×١٣٩)، وتكلفة السطرين ٨٣.
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D12 = '2026-12-12', D13 = '2026-12-13';
db.saveAllData({ customers: [{ id: 'c1', name: 'مزارع أ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D12, updatedAt: D12 }], representatives: [{ id: 'r1', name: 'مندوب أ', phone: '', company: '', region: '', notes: '', createdAt: D12, updatedAt: D12 }], products: [{ id: 'p2', name: 'سماد ب', unit: 'كيس', purchasePrice: 40, salePrice: 60, minStock: 0, currentStock: 0, createdAt: D12, updatedAt: D12 }], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: D12 });
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = { getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }), dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p), licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }), dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }), showMessageSync: () => {}, showConfirmSync: () => true };
const out = path.join(ROOT, 'node_modules', '.tmp', `p50g-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getInventoryValuationAsOf } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise(r => setTimeout(r, 25));
const wait = () => new Promise(r => setTimeout(r, 400));
const snap = () => {
  const d = db.loadAllData(); const ls = (d.inventoryLayers || []).filter(l => l.productId === 'p2');
  const shelf = Math.round(ls.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0) * 100) / 100;
  const oracle = getInventoryValuationAsOf({ invoices: d.invoices || [], products: d.products || [], receipts: d.stockReceipts || [], openingDocs: [], returns: d.returns || [], repReturns: [], layers: [], date: D13, boundary: 'end' }).value;
  return { shelf, oracle, stock: (d.products || []).find(p => p.id === 'p2')?.currentStock, layers: ls.map(l => `${l.quantity}×${l.unitCost}@${l.date}`).sort(), costs: (d.invoices || []).map(i => i.items[0].costAtSale).sort((x, y) => x - y) };
};
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p2', productName: 'سماد ب', quantity: 4, unitPrice: 122, total: 488 }], subtotal: 488, discount: 0, total: 488, notes: '', date: D13 }, 0); });
await wait();
await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', date: D13, notes: '', items: [{ productId: 'p2', productName: 'سماد ب', quantity: 2, unitCost: 139, total: 278 }], total: 278 }); });
await wait();
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p2', productName: 'سماد ب', quantity: 4, unitPrice: 78, total: 312 }], subtotal: 312, discount: 0, total: 312, notes: '', date: D13 }, 0); });
await wait();
const first = (db.loadAllData().invoices || [])[0];
await act(async () => { await api.updateInvoice(first.id, { items: [{ productId: 'p2', productName: 'سماد ب', quantity: 1, unitPrice: 122, total: 122 }], subtotal: 122, discount: 0, total: 122, notes: '', date: D13 }, { items: [] }); });
await wait();
const before = snap();
console.log(`  قبل الاستلام الرجعي: الرف ${before.shelf} · الأوراكل ${before.oracle} · ${JSON.stringify(before.layers)}`);
await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', date: D12, notes: '', items: [{ productId: 'p2', productName: 'سماد ب', quantity: 5, unitCost: 83, total: 415 }], total: 415 }); });
await wait();
const a = snap();
console.log(`  بعد: الرف ${a.shelf} · الأوراكل ${a.oracle} · الرصيد ${a.stock} · ${JSON.stringify(a.layers)} · تكاليف ${JSON.stringify(a.costs)}`);
eq('١) الرف بعد الاستلام الرجعي = ٢٧٨ (كان ٢٢٢)', a.shelf, 278);
eq('٢) الرف = الأوراكل (مصدر واحد للحقيقة)', a.shelf, a.oracle);
eq('٣) الطبقات = ٢×١٣٩ (الفيفو خد الـ٨٣ الأقدم أولاً)', a.layers, ['2×139@2026-12-13']);
eq('٤) عالي٤: المجهول اتملى ٨٣ والمختوم المعروف ١١١ ثابت لا يُعاد كتابته', a.costs, [83, 111]);
eq('٥) الرصيد ٢ (٧ داخل − ٥ خارج)', a.stock, 2);
for (let i = 0; i < 3; i++) {
  await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', date: D12, notes: 'حارس ثبات', items: [{ productId: 'p2', productName: 'سماد ب', quantity: 0.0001, unitCost: 0, total: 0 }], total: 0 }); });
  await wait();
}
const rep = [snap(), snap(), snap()];
eq('٦) ثبات: ٣ قراءات متتالية متطابقة', rep[0].shelf === rep[1].shelf && rep[1].shelf === rep[2].shelf, true);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
