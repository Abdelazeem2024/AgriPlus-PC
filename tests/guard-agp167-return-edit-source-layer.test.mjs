/**
 * AGP-167 (١٧ ديسمبر): تعديل مرتجع عميل يرجّع للطبقة الأصلية اللي اتستهلكت، مش لطبقة عامة.
 *
 * العيب المقاس على الشيت: تعديل مرتجع عميل كان بيسحب من طبقات عامة أو يخلق طبقة بتاريخ المرتجع
 * بدل ما يرجّع للطبقة اللي البيعة استهلكت منها — فالتقييم والتكلفة يتلوّثوا.
 * الإصلاح: `updateReturn` = نفس مسار الإنشاء بسحب أثر المرتجع القديم أولاً، والمرتجع بيرجع
 * للطبقة الأصلية بتكلفتها وتاريخها (PC-065).
 *
 * الحارس بيمشي `addInvoice` ثم `addReturn` ثم `updateReturn` من الستور ويقيس الطبقات في القاعدة.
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
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [
    { id: 'rc1::2026-12-01::60', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'rc1', date: '2026-12-01' },
    { id: 'rc2::2026-12-05::80', productId: 'p1', quantity: 5, unitCost: 80, receiptId: 'rc2', date: '2026-12-05' }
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
const layerView = () => (db.loadAllData().inventoryLayers || []).filter((l) => l.productId === 'p1')
  .map((l) => ({ cost: Number(l.unitCost), qty: Number(l.quantity), date: String(l.date || '').slice(0, 10) }))
  .sort((a, b) => a.date.localeCompare(b.date));

await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, notes: '', date: '2026-12-06' }, 0); });
await new Promise((r) => setTimeout(r, 350));
const inv = (db.loadAllData().invoices || [])[0];
assert.ok(inv, 'الفاتورة ما اتحفظتش');
console.log('      بعد البيع ٢: ' + JSON.stringify(layerView()));

let okRet = null;
await act(async () => { okRet = await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: '', date: '2026-12-07' }); });
await new Promise((r) => setTimeout(r, 350));
eq('١) مرتجع ١ اتحفظ', okRet, true);
const afterCreate = layerView();
console.log('      بعد المرتجع ١: ' + JSON.stringify(afterCreate));
eq('٢) الوحدة رجعت لطبقة ٦٠ بتاريخ ١٢-٠١ (مجموع المقسوم بإتاحة المرتجع U01)', afterCreate.filter((l) => l.cost === 60 && l.date === '2026-12-01').reduce((sum, l) => sum + l.qty, 0), 4);
eq('٣) مفيش طبقة بتاريخ المرتجع', afterCreate.some((l) => l.date === '2026-12-07'), false);

const retId = (db.loadAllData().returns || [])[0].id;
let okEdit = null;
await act(async () => { okEdit = await api.updateReturn(retId, { customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 200, total: 400 }], total: 400, refundAmount: 0, notes: '', date: '2026-12-07' }); });
await new Promise((r) => setTimeout(r, 400));
eq('٤) التعديل لـ٢ اتحفظ', okEdit, true);
const afterEdit = layerView();
console.log('      بعد التعديل لـ٢: ' + JSON.stringify(afterEdit));
eq('٥) طبقة ٦٠ رجعت ٥ (مش ٣ ولا ٦)', afterEdit.filter((l) => l.cost === 60).reduce((s, l) => s + l.qty, 0), 5);
eq('٦) طبقة ٨٠ زي ما هي ٥', afterEdit.filter((l) => l.cost === 80).reduce((s, l) => s + l.qty, 0), 5);
eq('٧) إجمالي الطبقات ١٠ = المخزون', afterEdit.reduce((s, l) => s + l.qty, 0), 10);
eq('٨) مفيش طبقة بتاريخ المرتجع بعد التعديل', afterEdit.some((l) => l.date === '2026-12-07'), false);

console.log(`\nالنتيجة: ${pass}/${pass + fail} ناجحة`);
process.exit(fail ? 1 : 0);
