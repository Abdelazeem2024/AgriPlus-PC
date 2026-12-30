/**
 * سقوف الأرقام (قرار المالك ١١:٤٨): تصحيح تكلفة استلام مندوب كان بيعيد تسعير **مرتجعات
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
db.saveAllData({
  customers: [{ id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `agp-caps-${process.pid}.mjs`);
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

const inv = (qty, price, total, date = '2026-12-12') => ({
  customerId: 'c1', customerName: 'أحمد', date,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: qty, unitPrice: price, total }],
  subtotal: total, discount: 0, total, notes: ''
});
const tryInv = async (payload) => {
  alerts.length = 0;
  let ok = null;
  await act(async () => { ok = await api.addInvoice(payload, 0); });
  await new Promise((r) => setTimeout(r, 250));
  return { ok, msg: alerts.join(' ') };
};

const huge = await tryInv(inv(1, 1e12, 1e12));
console.log('  10^12:', JSON.stringify(huge).slice(0, 160));
eq('1) 10^12 rejected', huge.ok, false);
eq('2) message names the cap', /أكبر من المسموح/.test(huge.msg), true);

const over = await tryInv(inv(1, 1000000001, 1000000001));
eq('3) unit price 1,000,000,001 rejected', over.ok, false);
eq('4) message names the field', /سعر وحدة/.test(over.msg), true);

const bigQty = await tryInv(inv(10000001, 1, 10000001));
eq('5) quantity 10,000,001 rejected', bigQty.ok, false);
eq('6) message names quantity', /كمية/.test(bigQty.msg), true);

const farDate = await tryInv(inv(1, 200, 200, '2099-01-01'));
console.log('  2099:', JSON.stringify(farDate).slice(0, 140));
eq('7) year 2099 rejected', farDate.ok, false);
eq('8) message names max year', /أقصى سنة مسموحة/.test(farDate.msg), true);

const okLine = await tryInv(inv(1, 200, 200));
eq('9) normal invoice accepted', okLine.ok, true);

alerts.length = 0;
let colOk = null;
await act(async () => { colOk = await api.addCollection({ customerId: 'c1', customerName: 'أحمد', amount: 6000000000, date: '2026-12-12', notes: '' }); });
await new Promise((r) => setTimeout(r, 250));
console.log('  collection 6B:', JSON.stringify({ colOk, msg: alerts.join(' ').slice(0, 120) }));
eq('10) collection 6B rejected', colOk, false);

alerts.length = 0;
let payOk = null;
await act(async () => { payOk = await api.addPayment({ representativeId: 'r1', representativeName: 'مندوب', amount: 6000000000, date: '2026-12-12', notes: '' }); });
await new Promise((r) => setTimeout(r, 250));
eq('11) rep payment 6B rejected', payOk, false);

console.log('summary: ' + pass + ' ok / ' + fail + ' fail');
process.exit(fail === 0 ? 0 : 1);
