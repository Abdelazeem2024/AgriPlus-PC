/**
 * X-02 + قرار الختم (٣٠ ديسمبر): الصفر المؤكَّد صراحةً في الاستلام هدية
 * معروفة الصفر (costKnownZero) — ربح بيعها كامل، وتعديل الاستلام بعدها
 * لا يحرّكه (متوسط ١٤). المجهول الصريح بوسمه يبقى مجهولاً ولا يُملأ.
 * القياس على مسار الستور الحقيقي (addStockReceipt ⇒ addInvoice) وعلى القرص.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب أول', phone: '0111', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.__alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T' }),
  showMessageSync: (m) => { globalThis.__alerts.push(String(m)); }, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `guard-unknown-cost-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { getInventoryValuation, getProfitSummary } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`
    ].join(' '),
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'],
  loader: { '.ttf': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.svg': 'dataurl', '.jpeg': 'dataurl', '.webp': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getInventoryValuation, getProfitSummary } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const Grab = () => { globalThis.__app = useApp(); return null; };
const root = createRoot(document.body.appendChild(document.createElement('div')));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Grab, null))); });
await act(async () => { await settle(800); });
const app = globalThis.__app;

let ok = false;
await act(async () => {
  ok = await app.addStockReceipt({
    representativeId: 'r1', representativeName: 'مندوب أول', date: '2026-12-10',
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 0 }], paidAmount: 0, notes: ''
  });
  await settle(400);
});
eq('٠) الاستلام اتحفظ', ok, true);
const raw = new DatabaseSync(db.getDbPath());
const layerRows = raw.prepare('SELECT id, quantity, unit_cost, cost_unknown FROM inventory_layers').all();
const receiptCols = raw.prepare('SELECT * FROM stock_receipts LIMIT 1').all();
raw.close();
console.log('     الطبقات على القرص:', JSON.stringify(layerRows));
eq('١) الطبقة صفر صريح معروف على القرص (cost_unknown = 0)', Number(layerRows[0]?.cost_unknown || 0), 0);
eq('٢) الطبقة ٥ وحدات', Number(layerRows[0]?.quantity || 0), 5);
eq('٣) سطر الاستلام موسوم صفراً معروفاً', /"costKnownZero":true/.test(String(receiptCols[0]?.items_json || '')), true);

let invOk = false;
await act(async () => {
  invOk = await app.addInvoice({
    customerId: 'c1', customerName: 'عميل', date: '2026-12-11', discount: 0, notes: '',
    items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, total: 400
  }, 0);
  await settle(500);
});
eq('٤) الفاتورة اتحفظت', invOk, true);
const data = db.loadAllData();
const line = ((data.invoices || [])[0]?.items || [])[0] || {};
console.log('     سطر البيع:', JSON.stringify({ quantity: line.quantity, costAtSale: line.costAtSale, costUnknown: line.costUnknown }));
eq('٥) سطر البيع: صفر هدية معروف مختوم', [line.costAtSale, line.costKnownZero === true, line.costUnknown === true], [0, true, false]);
eq('٦) الطبقة المستهلكة صفر معروف', (line.consumedLayers || [])[0]?.costKnownZero === true, true);
const profit = getProfitSummary(data.invoices || [], data.returns || [], data.products || []);
console.log('     الربح:', JSON.stringify({ netProfit: profit.netProfit, unknownCostLines: profit.unknownCostLines, zeroCostNames: profit.zeroCostNames }));
eq('٧) ربح الهدية كامل ٤٠٠', profit.netProfit, 400);
eq('٨) لا سطر مجهول التكلفة', profit.unknownCostLines, 0);
eq('٩) الصنف مسمّى في الربح', profit.zeroCostNames, ['مانكوزيب']);
const val = getInventoryValuation(data.inventoryLayers || [], data.products || []);
console.log('     التقييم:', JSON.stringify({ value: val.value, unknownLayers: val.unknownLayers, ids: val.unknownLayerProductIds }));
eq('١٠) التقييم: طبقة الهدية معروفة الصفر لا مجهولة', [val.unknownLayers, val.value], [0, 0]);
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
