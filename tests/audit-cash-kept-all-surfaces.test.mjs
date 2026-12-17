/**
 * حارس «الكاش اللي فضل مع العميل» — لازم يظهر في كل مكان، مش في دالة واحدة.
 *
 * المشهد (من قياس المشرف): فاتورة 500 · تحصيل 300 · مرتجع 150 **مدفوع كاش** · إلغاء المرتجع
 * والعميل ما رجّعش الـ150.
 * قبل الإصلاح: `getCustomerBalance` = 350، لكن **كشف الحساب** (الجدول والسطر الحسابي
 * «لماذا هذا الرقم؟») = 200 — مفيش سطر للـ150 — و**صافي التحصيلات** = 300 (150 خرجت من الدرج
 * وما رجعتش). يعني نفس العميل بثلاث أرقام على ثلاث شاشات.
 * بعد الإصلاح: الكشف 350 = الدالة = ورقة الفاتورة، وصافي التحصيلات 150.
 */
// SKIP: يختبر «إلغاء المرتجع» (cancelReturn) — الميزة اتشالت بقرار المالك ١٤ ديسمبر (بديلها «تعديل المرتجع»)، والسكربت بيقيس واجهة مش موجودة. يحتاج إعادة كتابة على مسار التعديل قبل ما يرجع للبوابة.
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
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 250, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: '', date: today, seq: 1 }],
  representativeReturns: [], payments: [], stockMovements: [],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `cashkept-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};
export { getCustomerBalance, getNetCollections } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export { whyCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/whyBalance.ts'))}; export { executeParsedClause } from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/queryExecutor.ts'))}; export { getOrBuildAIIndex } from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/indexCache.ts'))};
export { default as CustomerStatement } from ${JSON.stringify(path.join(ROOT, 'src/pages/CustomerStatement.tsx'))};`,
    resolveDir: ROOT, loader: 'tsx'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { MemoryRouter, Routes, Route } = await import('react-router-dom');
const { AppProvider, useApp, getCustomerBalance, getNetCollections, whyCustomerBalance, CustomerStatement, executeParsedClause, getOrBuildAIIndex } = await import(out);

let api = null;
function Probe() { api = useApp(); return null; }
const probeRoot = createRoot(document.createElement('div'));
await act(async () => { probeRoot.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

const customer = { id: 'c1', name: 'عميل', openingBalance: 0 };
const bal = () => getCustomerBalance(customer, db.loadAllData());

// فاتورة 500
const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 250, total: 500 }], subtotal: 500, discount: 0, total: 500, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 300));
const inv = (db.loadAllData().invoices || []).find((i) => !before.has(i.id));
assert.ok(inv, 'الفاتورة ما اتحفظتش');

// تحصيل 300
await act(async () => { await api.addCollection({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, amount: 300, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 300));

// مرتجع 150 مدفوع كاش
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 150, total: 150 }], total: 150, refundAmount: 150, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 350));
const ret = (db.loadAllData().returns || []).find((r) => r.invoiceId === inv.id);
assert.ok(ret, 'المرتجع ما اتحفظش');

// إلغاء المرتجع والكاش **لسه مع العميل**
const cancelOk = await act(async () => await api.cancelReturn(ret.id, 'العميل ما رجّعش الكاش', false));
await new Promise((r) => setTimeout(r, 400));

const d = db.loadAllData();
const collections = (d.collections || []).filter((c) => c.customerId === 'c1');
const balanceFn = bal();
const why = whyCustomerBalance(customer, d);
const net = getNetCollections(collections, d.returns || []);

// الكشف على الشاشة: نركّب الصفحة الحقيقية ونقرا خلية الرصيد الأخيرة في الجدول
const pageRoot = createRoot(document.body.appendChild(document.createElement('div')));
await act(async () => {
  pageRoot.render(React.createElement(AppProvider, null,
    React.createElement(MemoryRouter, { initialEntries: ['/customers/c1/statement'] },
      React.createElement(Routes, null,
        React.createElement(Route, { path: '/customers/:id/statement', element: React.createElement(CustomerStatement, null) })))));
});
await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
const rows = [...document.querySelectorAll('table tbody tr')];
const lastRowCells = rows.length ? [...rows[rows.length - 1].querySelectorAll('td')].map((c) => c.textContent.trim()) : [];
const hasCashKeptRow = rows.some((r) => r.textContent.includes('كاش اتدفع ولم يُرَد'));
const parseMoney = (t) => { const v = parseFloat(String(t).replace(/[^0-9.\-]/g, '')); return Number.isFinite(v) ? v : NaN; };
const statementBalance = lastRowCells.length ? parseMoney(lastRowCells[lastRowCells.length - 1]) : NaN;

const askAssistant = (intent) => {
  const dd = db.loadAllData();
  const clause = {
    raw: '', normalized: '', tokens: [], intent, confidence: 1,
    dateRange: { from: today, to: today, label: 'اليوم' }, comparisonPair: null,
    entities: {
      customerCandidates: [], customerAmbiguous: false, representativeCandidates: [], representativeAmbiguous: false,
      productCandidates: [], productAmbiguous: false, excludedCustomers: [], excludedTextHints: []
    },
    conceptHits: {}
  };
  const res = executeParsedClause(clause, dd, getOrBuildAIIndex(dd));
  const stats = (res && res.result && res.result.stats) || [];
  const net = stats.find((st) => String(st.label || '').includes('صافي التحصيل'));
  return net ? String(net.value) : '';
};
const aiCollections = askAssistant('collections_summary');
const aiVsSales = askAssistant('collections_vs_sales');
const reportsSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Reports.tsx'), 'utf8');
const reportsPassesAll = /getNetCollections\(filteredCollections, filteredReturns\)/.test(reportsSrc);

const row = {
  'المساعد (تحصيلات الشهر)': aiCollections,
  'المساعد (تحصيلات مقابل المبيعات)': aiVsSales,
  'التقارير بتمرّر كل المرتجعات': reportsPassesAll,
  'الإلغاء نجح': cancelOk,
  'رصيد الدالة': balanceFn,
  'رصيد الكشف (الشاشة)': statementBalance,
  'سطر الكاش في الكشف': hasCashKeptRow,
  'لماذا هذا الرقم': why.total,
  'المعادلة': why.formula,
  'صافي التحصيلات': net,
  'سطور الجدول': rows.length
};
console.log(JSON.stringify(row, null, 1));

assert.equal(cancelOk, true, 'إلغاء المرتجع لازم ينجح');
assert.equal(balanceFn, 350, 'الدالة: 500 − 300 + 150 كاش في إيد العميل = 350');
assert.equal(hasCashKeptRow, true, 'الكشف لازم يعرض سطر «كاش اتدفع ولم يُرَد»');
assert.equal(statementBalance, 350, 'رصيد الكشف على الشاشة لازم يساوي رصيد الدالة');
assert.equal(why.total, 350, 'سطر «لماذا هذا الرقم؟» لازم يقفل على 350');
assert.ok(why.formula.includes('150'), `المعادلة لازم تسمّي الـ150 — قالت: ${why.formula}`);
assert.equal(net, 150, 'صافي التحصيلات = 300 − 150 (اللي فضل مع العميل)');
assert.equal(reportsPassesAll, true, 'شاشة التقارير لازم تمرّر كل مرتجعات الفترة لـgetNetCollections');
assert.ok(String(aiCollections).includes('150'), `المساعد (تحصيلات الشهر) لازم يقول 150 — قال: ${aiCollections}`);
assert.ok(String(aiVsSales).includes('150'), `المساعد (تحصيلات مقابل المبيعات) لازم يقول 150 — قال: ${aiVsSales}`);
console.log('\nPASS: الكاش اللي فضل مع العميل ظاهر في الكشف وفي المعادلة وخصم من التحصيل.');
process.exit(0);
