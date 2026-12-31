/**
 * PC-018 / PC-021 (قرار المدقق ١٤ ديسمبر): العجز الجزئي في إعادة التخصيص ما يبقاش تكلفة «معروفة»
 * للسطر كله.
 *
 * السيناريو المقاس بالحرف: بيع ٥ من صفر ⇒ استلام ٢×١٠٠ بتاريخ أقدم.
 * الصواب: سطر الفاتورة `stockShortfall = 3` · `costEstimated = true` · `costUnknown = true` ·
 * `unknownQty = 3` — يعني السطر مش معروف، والربح ما يتعرضش كرقم مؤكد.
 * قبل الإصلاح: `costAtSale = 100` و`costEstimated = false` و`costUnknown = false` — «ربح مؤكد» وهمي.
 * 1.7.49 (A1): السطر بيتقسم — الجزء المعروف ٢ ربحه المؤكد ٢٠٠ (٢×١٠٠) يفضل،
 * والجزء المجهول ٣ وحده يتعدّ مجهولاً بمبيعات ٦٠٠، مش تقديراً مخترعاً من
 * باقي متوسط الجزء المعروف، ومش السطر كله مجهولاً زي قبل A1.
 */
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
const earlier = (() => { const d = new Date(); d.setDate(d.getDate() - 3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', region: '', notes: '', balance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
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
const alerts = [];
const confirms = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m)); return true; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `pc018-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getProfitSummary, isLineCostUnknown } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getProfitSummary, isLineCostUnknown } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

// بيع ٥ من صفر
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitPrice: 200, total: 1000 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 250));
// استلام ٢×١٠٠ بتاريخ أقدم
await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitCost: 100 }], paidAmount: 0, date: earlier, notes: '' }); });
await new Promise((r) => setTimeout(r, 300));

const data = db.loadAllData();
const line = ((data.invoices || [])[0]?.items || [])[0] || {};
const summary = getProfitSummary(data.invoices || [], data.returns || [], data.products || []);
console.log(JSON.stringify({
  'السطر': { costAtSale: line.costAtSale, costEstimated: line.costEstimated, costUnknown: line.costUnknown, stockShortfall: line.stockShortfall, unknownQty: line.unknownQty },
  'الربح': { sales: summary.sales, cost: summary.cost, unknownCostLines: summary.unknownCostLines, unknownCostSales: summary.unknownCostSales, estimatedCostLines: summary.estimatedCostLines, knownNetProfit: summary.knownNetProfit }
}, null, 1));

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
eq('١) العجز ٣ مسجَّل على السطر', Number(line.stockShortfall || 0), 3);
eq('٢) A1: لا تقدير مخترع بعد إعادة التخصيص (مجهول لا تقديري)', line.costEstimated === true, false);
eq('٣) وموسوم «تكلفة غير معروفة»', line.costUnknown === true, true);
eq('٤) وكمية المجهول ٣', Number(line.unknownQty || 0), 3);
eq('٥) والقارئ بيقرأه مجهول', isLineCostUnknown(line), true);
eq('٦) والربح ما بيعرضش رقم مؤكد للسطر ده', Number(summary.unknownCostLines || 0) >= 1, true);
eq('٧) A1: مبيعات الجزء المجهول وحده ٦٠٠ (٣×٢٠٠)', Number(summary.unknownCostSales || 0), 600);
eq('٨) A1: ربح الجزء المعروف المؤكد ٢٠٠ (٢×١٠٠)', Number(summary.knownNetProfit || 0), 200);
eq('٩) A1: مافيش تقدير مخترع للجزء المجهول', Number(summary.estimatedCostLines || 0), 0);
eq('١٠) A1: التكلفة المقيَّمة هي المعروفة بس ٢٠٠', Number(summary.cost || 0), 200);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
