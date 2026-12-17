/**
 * ١٥ ديسمبر: فاتورة باسم العميل لكن customerId بتاعها مش موجود (المعرّفات مختلفة بين النسختين).
 * الكشف كان بيعرض «فواتير البيع (0)» ورصيد مقلوب بلا تحذير.
 *  (أ) المعرّف مش موجود والاسم موجود ⇒ المستند يتاخد معرّف العميل الصح، والكشف يعرض الفاتورة والرصيد صح.
 *  (ب) المعرّف والاسم مش موجودين ⇒ المستند يتوسّم شارد، والبرنامج يسمّيه في تنبيه — مش صفراً كأنه حقيقة.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const CUSTOMER = { id: 'c-real', name: 'مزارع الحاج سيد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now };
function seed({ invoiceCustomerId, invoiceCustomerName }) {
  db.saveAllData({
    customers: [CUSTOMER], representatives: [],
    products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: invoiceCustomerId, customerName: invoiceCustomerName, date: '2026-12-10', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitPrice: 100, total: 500, costAtSale: 100 }], subtotal: 500, discount: 0, total: 500, notes: '', createdAt: now, updatedAt: now }],
    collections: [],
    returns: [{ id: 'r1', invoiceId: 'i1', customerId: 'c-real', customerName: 'مزارع الحاج سيد', date: '2026-12-11', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 100, total: 200, costAtSale: 100 }], total: 200, totalCost: 200, notes: '', createdAt: now }],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
  });
  return db.loadAllData();
}
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `guard-orphan-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: [
      `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
      `export { default as CustomerStatement } from ${JSON.stringify(path.join(ROOT, 'src/pages/CustomerStatement.tsx'))};`,
      `export { default as Layout } from ${JSON.stringify(path.join(ROOT, 'src/components/Layout.tsx'))};`,
      `export { orphanDocumentsForCustomer, orphanCustomerWarning, getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`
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
const { AppProvider, useApp, CustomerStatement, Layout, orphanDocumentsForCustomer, orphanCustomerWarning, getCustomerBalance } = await import(out);
const router = await import('react-router-dom');
try { fs.unlinkSync(out); } catch { /* ignore */ }
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
async function appData() {
  document.body.innerHTML = '';
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const Grab = () => { globalThis.__probe = useApp().data; return null; };
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Grab, null))); });
  await act(async () => { await settle(700); });
  const d = globalThis.__probe;
  try { root.unmount(); } catch { /* ignore */ }
  return d;
}
async function renderScreen(element) {
  document.body.innerHTML = '';
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => { root.render(element); });
  await act(async () => { await settle(600); });
  return { text: String(document.body.textContent || ''), root };
}
const layoutEl = () => React.createElement(AppProvider, null,
  React.createElement(router.MemoryRouter, { initialEntries: ['/'] },
    React.createElement(router.Routes, null, React.createElement(router.Route, { path: '/', element: React.createElement(Layout, null) }))));

console.log('\n[أ] فاتورة customerId=c-ghost باسم «مزارع الحاج سيد»');
seed({ invoiceCustomerId: 'c-ghost', invoiceCustomerName: 'مزارع الحاج سيد' });
{
  await renderScreen(layoutEl());
  const notice = document.querySelector('[data-testid="customer-relink-notice"]');
  eq('١٠) تنبيه الربط ظاهر في الواجهة أول تحميل بعد الاستيراد', !!notice, true);
  eq('١١) التنبيه بيقول «اتربط … بالاسم»', /اتربط 1 مستند بعميله بالاسم/.test(String(notice && notice.textContent || '')), true);
}
let data = await appData();
const inv = (data.invoices || [])[0] || {};
eq('١) الفاتورة اتاخدت معرّف العميل الصح بالاسم', String(inv.customerId), 'c-real');
eq('٢) المعرّف اللي في الملف محفوظ للتتبع', String(inv.customerIdFromFile || ''), 'c-ghost');
eq('٣) مفيش وسم شارد على الفاتورة', !!inv.orphanCustomerId, false);
eq('٤) التنبيه بيقول اتربط مستند واحد', data.customerRelinkNotice && data.customerRelinkNotice.relinked, 1);
eq('٥) الرصيد بقى ٥٠٠ − ٢٠٠ = ٣٠٠', getCustomerBalance(CUSTOMER, data), 300);
eq('٦) مفيش مستندات شاردة متبقية', orphanDocumentsForCustomer(CUSTOMER, data).count, 0);
{
  const { text } = await renderScreen(
    React.createElement(AppProvider, null,
      React.createElement(router.MemoryRouter, { initialEntries: ['/customers/c-real/statement'] },
        React.createElement(router.Routes, null,
          React.createElement(router.Route, { path: '/customers/:id/statement', element: React.createElement(CustomerStatement, null) }))))
  );
  const invoicesLine = (text.match(/فواتير البيع \((\d+)\)\s*([\d.]+)/) || []).slice(1);
  eq('٧) الشاشة بتعرض «فواتير البيع (1)»', invoicesLine[0], '1');
  eq('٨) الشاشة بتعرض ٥٠٠ مش صفر', invoicesLine[1], '500.00');
  eq('٩) مفيش تحذير كاذب على الكشف', !!document.querySelector('[data-testid="orphan-customer-warning"]'), false);
}

console.log('\n[ب] فاتورة customerId=c-ghost باسم مش موجود');
seed({ invoiceCustomerId: 'c-ghost', invoiceCustomerName: 'عميل قديم محذوف' });
data = await appData();
const inv2 = (data.invoices || [])[0] || {};
eq('١٢) الفاتورة متوسّمة شارد', !!inv2.orphanCustomerId, true);
eq('١٣) التنبيه بيقول فيه مستند معرّفه واسمه مش موجودين', data.customerRelinkNotice && data.customerRelinkNotice.orphans, 1);
eq('١٤) نص التنبيه بيقول «متوسّم ومش محسوب»', /متوسّم ومش محسوب/.test(String((data.customerRelinkNotice || {}).message || '')), true);
eq('١٥) رصيد العميل ما اتلغبطش (٠ − ٢٠٠) = −٢٠٠', getCustomerBalance(CUSTOMER, data), -200);
eq('١٦) تحذير الكشف بيسمّي العدد', /1/.test(orphanCustomerWarning({ count: 1, invoices: 1, returns: 0, collections: 0, names: ['عميل قديم محذوف'] }) || ''), true);
{
  await renderScreen(layoutEl());
  const notice = document.querySelector('[data-testid="customer-relink-notice"]');
  eq('١٧) تنبيه المستند الشارد ظاهر في الواجهة', !!notice, true);
  eq('١٨) التنبيه بيعدّد المستند الشارد', /1 مستند بمعرّف عميل مش موجود/.test(String(notice && notice.textContent || '')), true);
}
console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
