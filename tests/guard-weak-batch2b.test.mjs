/**
 * بنود ضعيفة — قياس سلوك: 037 (حراس الحذف) · 030 (إعادة الاستيراد) · 048 (CSP وحدود المبلغ)
 * =====================================================================================
 * التشغيل: node tests/guard-weak-batch2b.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + (db.loadAllData().invoices.length + 1) }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `weak2b-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 240 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const lib = async (file, tag) => { const o = path.join(ROOT, 'node_modules', '.tmp', `${tag}-${process.pid}.mjs`); esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, file))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: o, logLevel: 'silent' }); return import(o); };
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\nAGP-037 — حارس حذف مسودة أول المدة: المعتمد ما يتمسحش');
const item = (pid, pname, qty, cost) => ({ id: 'oi-' + pid + '-' + qty, productId: pid, productName: pname, unit: 'عبوة', quantity: qty, unitCost: cost, costUnknown: false, supplierCompany: 'مورّد', representativeName: '' });
const doc = {
  id: 'open-1', docNumber: 'OP-1', openingDate: '2026-12-01', createdAt: now, updatedAt: now, createdBy: 'مدير',
  status: 'draft', entryMode: 'manual', groups: [{ id: 'g1', supplierCompany: 'مورّد', representativeName: '' }],
  items: [item('p1', 'صنف', 5, 100)], itemCount: 1, totalQuantity: 5, totalValuedAmount: 500, unknownCostCount: 0, notes: ''
};
await act(async () => { api.saveOpeningDraft(doc); });
await wait();
const draftCount = () => (db.loadAllData().openingInventoryDocs || []).length;
const beforeApprove = draftCount();
let appr = null;
await act(async () => { appr = await api.approveOpeningInventory(doc, 'مدير'); });
await wait(600);
check('الاعتماد نجح', appr && appr.ok, appr && appr.error);
const afterApprove = draftCount();
await act(async () => { api.deleteOpeningDraft('open-1'); });
await wait(600);
const afterDelete = draftCount();
check('المسودة (قبل الاعتماد) كانت بتتمسح', beforeApprove >= 1);
check('المستند المعتمد ما اتمسحش', afterDelete === afterApprove, 'قبل=' + afterApprove + ' بعد=' + afterDelete);

console.log('\nAGP-030 — إعادة الاستيراد ما تضاعفش');
const imp = await lib('src/lib/importDates.ts', 'imp');
const payload = {
  invoices: [
    { id: 'i1', number: 'INV-1', date: '2026-12-02', total: 600 },
    { id: 'i2', number: 'INV-2', date: '2026-12-03', total: 900 }
  ],
  collections: [{ id: 'c1', date: '2026-12-04', amount: 200 }]
};
const once = imp.prepareImportedData(payload, { today: '2026-12-10' });
const twice = imp.prepareImportedData(once.data, { today: '2026-12-10' });
check('مرة واحدة: نفس عدد الفواتير', (once.data.invoices || []).length === 2, 'count=' + (once.data.invoices || []).length);
check('مرتين: ما اتضاعفتش', (twice.data.invoices || []).length === 2, 'count=' + (twice.data.invoices || []).length);
check('والتحصيلات كذلك', (twice.data.collections || []).length === 1, 'count=' + (twice.data.collections || []).length);
check('والتواريخ ما اتغيّرتش في التطبيع التاني', (twice.report.normalized || 0) === 0, 'normalized=' + twice.report.normalized);
check('وقيمة التاريخ نفسها ما اتغيّرتش بين الاستيرادين', String((once.data.invoices || [])[0]?.date) === String((twice.data.invoices || [])[0]?.date), (once.data.invoices || [])[0]?.date + ' ⇒ ' + (twice.data.invoices || [])[0]?.date);

console.log('\nAGP-048 — CSP وحدود المبلغ');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const csp = (html.match(/Content-Security-Policy"\s+content="([^"]+)"/) || [])[1] || '';
check('CSP موجودة', !!csp, csp.slice(0, 60));
check("default-src 'self'", /default-src 'self'/.test(csp), csp);
check("object-src 'none'", /object-src 'none'/.test(csp), csp);
check("frame-ancestors 'none'", /frame-ancestors 'none'/.test(csp), csp);
const lim = await lib('src/lib/limits.ts', 'lim');
const bigInv = lim.invoiceLimitViolation({ items: [{ quantity: 1, unitPrice: 1, total: 1 }], subtotal: 1, discount: 0, total: 6_000_000_000 });
check('فاتورة ٦ مليارات مرفوضة بحد أقصى', !!bigInv && typeof bigInv.message === 'string', JSON.stringify(bigInv).slice(0, 120));
const okInv = lim.invoiceLimitViolation({ items: [{ quantity: 1, unitPrice: 300, total: 300 }], subtotal: 300, discount: 0, total: 300 });
check('وفاتورة عادية بتعدي', okInv === null || okInv === undefined, JSON.stringify(okInv));
const bigPay = lim.paymentLimitViolation('تحصيل', 9_000_000_000);
check('تحصيل ٩ مليارات مرفوض', !!bigPay, JSON.stringify(bigPay));

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
