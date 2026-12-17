/**
 * PC-063 (قرار المراجع/المالك ١٤ ديسمبر): عائلة «التاريخ بيتغيّر والطبقات ما بتتبعش التاريخ».
 *  (أ) مستند بتاريخ في الماضي **ما يستهلكش طبقة وصلت بعده** — ولا ياخد تكلفتها.
 *  (ب) تغيير تاريخ مستند موجود **يعيد التخصيص** — مش يسيب التكلفة القديمة.
 * السيناريو المقاس من المراجع نفسه: استلام ٥×٦٠ بتاريخ 2026-12-10 وفاتورة 2026-12-01.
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
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 60, salePrice: 200, minStock: 0, currentStock: 5, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  // مستند الاستلام نفسه (٥×٦٠ بتاريخ 2026-12-10) — إعادة التخصيص بتبني الأصل من المستندات.
  stockReceipts: [{ id: 'rc1', representativeId: '', representativeName: 'مخزن', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 60 }], totalValue: 300, paidAmount: 0, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'rc1', date: '2026-12-10' }],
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
let seq = 0;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: `INV-T-${++seq}` }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc063-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getProfitSummary } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getProfitSummary } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const lineOf = (inv) => (inv.items || [])[0] || {};
const invByNum = (num) => (db.loadAllData().invoices || []).find(i => i.number === num);
const stockOf = () => Number((db.loadAllData().products || []).find(p => p.id === 'p1')?.currentStock || 0);
const layerTotal = () => (db.loadAllData().inventoryLayers || []).filter(l => l.productId === 'p1').reduce((s, l) => s + Number(l.quantity || 0), 0);

// (أ) فاتورة بتاريخ 2026-12-01 — الاستلام بتاريخ 2026-12-10 (بعدها)
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, notes: '', date: '2026-12-01' }, 0); });
await new Promise((r) => setTimeout(r, 300));
const invA = (db.loadAllData().invoices || [])[0];
console.log(`  (أ) سطر الفاتورة: ${JSON.stringify({ costAtSale: lineOf(invA).costAtSale, costUnknown: lineOf(invA).costUnknown, future: lineOf(invA).consumedFutureStock })}`);
eq('(أ) تكلفة السطر مش ٦٠ من طبقة وصلت بعده', Number(lineOf(invA).costAtSale || 0), 0);
eq('(أ) السطر موسوم «تكلفة مجهولة»', lineOf(invA).costUnknown === true, true);
eq('(أ) كمية البضاعة اللي لسه ما وصلتش مسمّاة على السطر (٢)', Number(lineOf(invA).consumedFutureStock || 0), 2);
eq('(أ) المخزون نزل ٥ − ٢ = ٣', stockOf(), 3);
eq('(أ) الطبقات = ٣ (مطابقة للرف، مش ٥)', layerTotal(), 3);

// فاتورة بتاريخ 2026-12-15 — الاستلام 12-10 قبله ⇒ التكلفة معروفة ٦٠
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-15' }, 0); });
await new Promise((r) => setTimeout(r, 300));
const invC = (db.loadAllData().invoices || []).find(i => String(i.date || '').slice(0, 10) === '2026-12-15');
eq('(ضابط) فاتورة بعد الاستلام تكلفتها ٦٠ معروفة', Number(lineOf(invC).costAtSale || 0), 60);
eq('(ضابط) مفيش وسم مجهول عليها', lineOf(invC).costUnknown === true, false);

// (ب) فاتورة بتاريخ 2026-12-10 (الاستلام نفس اليوم) ← تغيير التاريخ لـ2026-12-01
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-10' }, 0); });
await new Promise((r) => setTimeout(r, 300));
const invB0 = (db.loadAllData().invoices || []).find(i => String(i.date || '').slice(0, 10) === '2026-12-10');
eq('(ب) قبل التغيير: التكلفة ٦٠ (الاستلام في نفس اليوم)', Number(lineOf(invB0).costAtSale || 0), 60);
await act(async () => { await api.updateInvoice(invB0.id, { date: '2026-12-01' }); });
await new Promise((r) => setTimeout(r, 400));
const invB1 = (db.loadAllData().invoices || []).find(i => i.id === invB0.id);
console.log('  DEBUG invoices:', JSON.stringify((db.loadAllData().invoices || []).map(i => ({ n: i.number, d: String(i.date||'').slice(0,10), cost: (i.items||[])[0]?.costAtSale, unk: (i.items||[])[0]?.costUnknown, fut: (i.items||[])[0]?.consumedFutureStock, qty: (i.items||[])[0]?.quantity }))));
console.log('  DEBUG stock:', stockOf(), 'layers:', JSON.stringify((db.loadAllData().inventoryLayers||[]).map(l=>({q:l.quantity,c:l.unitCost,d:l.date}))));
console.log(`  (ب) بعد تغيير التاريخ: ${JSON.stringify({ date: invB1.date, costAtSale: lineOf(invB1).costAtSale, costUnknown: lineOf(invB1).costUnknown, future: lineOf(invB1).consumedFutureStock })}`);
eq('(ب) تاريخ الفاتورة اتغيّر فعلاً', String(invB1.date || '').slice(0, 10), '2026-12-01');
eq('(ب) التكلفة **اتعاد تخصيصها** — مش فضلت ٦٠', Number(lineOf(invB1).costAtSale || 0), 0);
eq('(ب) السطر موسوم مجهول بعد إعادة التخصيص', lineOf(invB1).costUnknown === true, true);
eq('(ب) كمية «لسه ما وصلتش» مكتوبة بعد التغيير (١)', Number(lineOf(invB1).consumedFutureStock || 0), 1);
eq('(ب) الفاتورة (أ) فضلت مجهولة بعد إعادة التخصيص', lineOf((db.loadAllData().invoices || []).find(i => i.id === invA.id)).costUnknown === true, true);
eq('(ب) المخزون والطبقات متطابقين', stockOf(), layerTotal());
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
// ١٥ ديسمبر: خروج صريح في الحالتين — التست كان بيطبع النتيجة ويفضل حيّ (مقابض jsdom/مؤقتات مفتوحة)،
// فالبوابة كانت بتستناه لحد مهلة الملف. القياس ما اتغيّرش: نفس الفحوص، وكود الخروج نفسه.
process.exit(fail > 0 ? 3 : 0);
