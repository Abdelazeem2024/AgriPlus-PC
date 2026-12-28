// Real AppProvider and SQLite: confirm before changing sold-through receipt quantities.
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();

const now = new Date().toISOString();
const today = now.slice(0, 10);
const data = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 0, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
};
db.saveAllData(data);

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = [];
const confirms = [];
let accept = true, writes = 0;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { writes++; return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: data.license }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-X-' + Math.floor(Math.random() * 1e6) }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m)); return accept; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `receipt-neg-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);

let api = null;
function Probe() { api = useApp(); return null; }
async function mount() {
  api = null;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe, null))); });
  for (let i = 0; i < 60 && !api; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  assert.ok(api, 'المزوّد ما اتركّبش');
}
await mount();


const makeReceipt = quantity => ({
  representativeId: 'rep1', representativeName: 'مندوب', date: '2026-12-01', notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity, unitCost: 100 }], paidAmount: 0
});
const view = () => {
  const live = db.loadAllData();
  return {
    stock: live.products.find(p => p.id === 'p1').currentStock,
    receipt: live.stockReceipts[0], invoices: live.invoices,
    layers: live.inventoryLayers, payments: live.payments, movements: live.stockMovements,
    audit: live.auditLogs
  };
};
await act(async () => { assert.equal(await api.addStockReceipt(makeReceipt(10)), true); });
await act(async () => { assert.equal(await api.addInvoice({
  customerId: 'c1', customerName: 'عميل', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 8, unitPrice: 200, total: 1600 }],
  subtotal: 1600, discount: 0, total: 1600, paidAmount: 0
}, 0), true); });
const before = view();
assert.equal(before.stock, 2);
assert.equal(before.layers.filter(l => l.receiptId === before.receipt.id).reduce((sum, l) => sum + l.quantity, 0), 2);
const edit = async quantity => {
  let saved;
  await act(async () => { saved = await api.updateStockReceipt(before.receipt.id, makeReceipt(quantity)); });
  return saved;
};
const priorWrites = writes;
confirms.length = 0;
accept = false;
assert.equal(await edit(6), false);
assert.equal(confirms.length, 1, 'a concrete confirmation appears before attempting a write');
const prompt = confirms[0];
assert.match(prompt, /مانكوزيب/);
assert.match(prompt, /الكمية اللي هتتشال: 4/);
assert.match(prompt, /الكمية اللي اتباعت أو اتستهلكت: 8/);
assert.match(prompt, /الرصيد بعد التعديل: -2 .*سالب/);
assert.equal(writes, priorWrites, 'declining sends no save');
assert.deepEqual(view(), before, 'declining leaves document, stock, layers, sale, payments, movements and audit unchanged');
confirms.length = 0;
accept = true;
assert.equal(await edit(6), true, 'confirmation permits the correction');
assert.equal(confirms.length, 1);
const after = view();
assert.equal(after.stock, -2);
assert.equal(after.receipt.items[0].quantity, 6);
assert.equal(after.receipt.totalValue, 600);
assert.deepEqual(after.layers.filter(l => l.receiptId === before.receipt.id), [], 'no invented inventory layer');
// A-02: quantity cut below consumed (8 sold, receipt now 6) re-runs FIFO: the 2-unit
// shortfall is tagged unknown/estimated on the sale line instead of staying "known".
{
  const line = after.invoices[0].items[0];
  assert.equal(line.costUnknown, true, 'shortfall line tagged unknown');
  assert.equal(line.costEstimated, true, 'partial shortfall tagged estimated');
  assert.equal(line.unknownQty, 2, 'unknown quantity is exactly the 2-unit shortfall');
  assert.equal(after.invoices[0].total, before.invoices[0].total, 'sale total itself unchanged');
}
assert.deepEqual(after.payments, before.payments);
assert.equal(after.movements.length, before.movements.length + 2);
const movementDelta = after.movements.filter(m => !before.movements.some(old => old.id === m.id))
  .reduce((n, m) => n + (m.type === 'out' ? -m.quantity : m.quantity), 0);
assert.equal(movementDelta, -4);
assert.equal(writes, priorWrites + 1);
confirms.length = 0;
assert.equal(await edit(11), true, 'ordinary correction remains available');
// M13: restoring quantity reprices the sale line (unknown -> known 100), so the
// before-save preview fires once; it is a preview, not a negative-stock warning.
assert.equal(confirms.length, 1, 'one repricing preview for the restored cost');
assert.match(confirms[0], /معاينة قبل الحفظ/);
assert.doesNotMatch(confirms[0], /سالب/);
assert.equal(view().stock, 3);
assert.equal(view().layers.filter(l => l.receiptId === before.receipt.id).reduce((n, l) => n + l.quantity, 0), 3, 'raising the corrected quantity back does not invent available units');
{
  const line = view().invoices[0].items[0];
  assert.ok(!line.costUnknown && !line.costEstimated && !line.unknownQty, 'quantity restored: unknown tag cleared by reallocation');
  assert.equal(line.costAtSale, 100, 'cost known again at receipt cost 100');
}
console.log('PASS: named confirmation; decline writes nothing; accepted correction saves quantity/stock and tags the 2-unit shortfall unknown (A-02), cleared when quantity restored');
process.exit(0);
