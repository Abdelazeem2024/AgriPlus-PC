/**
 * PC-108 (قرار ١٤ ديسمبر): القرش الضايع في المرتجعات الجزئية.
 * فاتورة ١٠٠ لـ٣ وحدات (٣٣٫٣٣ للوحدة) + ٣ مرتجعات وحدة وحدة ⇒ الرصيد يرجع ٥٠٠٫٠٠ بالظبط.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 500, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 20, salePrice: 40, minStock: 0, currentStock: 17, createdAt: now, updatedAt: now }],
  invoices: [{ id: 'inv-100', number: 'INV-100', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 3, unitPrice: 33.33, total: 100, costAtSale: 20, discountSharePi: 0 }], subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-12-10', createdAt: now, updatedAt: now }],
  collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 17, unitCost: 20, receiptId: 'r1', date: '2026-01-01' }],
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
let n = 0;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-P-' + (++n) }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc108-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getCustomerBalance } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const D = '2026-12-10';
const invId = 'inv-100';
const balAfterSale = getCustomerBalance({ id: 'c1', openingBalance: 500 }, db.loadAllData());
for (let k = 0; k < 3; k++) {
  await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 33.33, total: 33.33 }], total: 33.33, refundAmount: 0, notes: '', date: D }); });
  await new Promise((r) => setTimeout(r, 250));
}
const d = db.loadAllData();
const returnsTotal = (d.returns || []).reduce((s, r) => s + Number(r.total || 0), 0);
const bal = getCustomerBalance({ id: 'c1', openingBalance: 500 }, d);
console.log(`  بعد البيع ${balAfterSale} · إجمالي المرتجعات ${returnsTotal} · الرصيد ${bal}`);
eq('١) إجمالي المرتجعات = ١٠٠٫٠٠ بالظبط', returnsTotal, 100);
eq('٢) رصيد العميل رجع ٥٠٠٫٠٠', bal, 500);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
// ١٥ ديسمبر: خروج صريح في الحالتين — التست كان بيطبع النتيجة ويفضل حيّ (مقابض jsdom/مؤقتات مفتوحة)،
// فالبوابة كانت بتستناه لحد مهلة الملف. القياس ما اتغيّرش: نفس الفحوص، وكود الخروج نفسه.
process.exit(fail > 0 ? 3 : 0);
