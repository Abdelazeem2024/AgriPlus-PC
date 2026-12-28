/**
 * PC-048 (قرار المالك ١٥ ديسمبر، والقاعدة الأصلية ١٢ ديسمبر): «تاريخ مطلوب — الحفظ بلا تاريخ
 * كان بيكتب يوم UTC صامتاً».
 *
 * المقيس: `documentDateCheckIfProvided` كانت بتسمح بالحقل **الغايب** عن قصد (عشان ما تتكسرش
 * عقود قديمة)، فمسارات المتجر (مزامنة · مساعد · استيراد) كانت بتحفظ بلا تاريخ وتكتب يوم UTC
 * صامتاً — بين ١٢ و٢ بالليل القاهرة المستند بيتحفظ بتاريخ إمبارح.
 *
 * القرار: الغياب أو الفراغ في **مسارات الإنشاء** ⇒ مفيش حفظ برسالة مسمّاة. الشاشات بتعبّي
 * النهارده افتراضياً، فالمستخدم العادي مش هيحس بحاجة.
 *
 * الحارس بيمرّ من دوال الستور نفسها (نفس باب الشاشة والمزامنة).
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(HERE, 'node_modules', '.tmp', `pc048-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  nodePaths: [path.join(HERE, 'node_modules')],
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});

const CUSTOMER = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };
const PRODUCT = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 50, category: 'insecticide', notes: '', createdAt: NOW, updatedAt: NOW };

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

let persisted = {
  customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 50, unitCost: 40, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: NOW }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: NOW
};
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: persisted }), dbSave: async (p) => { persisted = applySavePayload(persisted, p); return { success: true }; },
  licenseRead: async () => ({ success: true, license: { activated: true, type: 'permanent', machineId: 'AAAA', state: 'permanent', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-2' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
const counts = () => ({ invoices: (persisted.invoices || []).length, collections: (persisted.collections || []).length, returns: (persisted.returns || []).length, receipts: (persisted.stockReceipts || []).length, payments: (persisted.payments || []).length });

const run = async (fn) => {
  alerts.length = 0;
  const before = counts();
  let ok = false;
  await act(async () => { ok = await fn(); });
  await new Promise((r) => setTimeout(r, 350));
  return { ok, before, after: counts(), alerts: [...alerts] };
};

// ١) تحصيل بلا تاريخ ⇒ مرفوض (المسار اللي المزامنة والمساعد بيعدّوا منه)
const noDateCollection = await run(() => api.addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 50, date: undefined, notes: '' }));
console.log('  تحصيل بلا تاريخ:', JSON.stringify({ ok: noDateCollection.ok, alerts: noDateCollection.alerts }).slice(0, 220));
eq('١) تحصيل بلا تاريخ ⇒ مرفوض', noDateCollection.ok, false);
eq('٢) ومافيش صف تحصيل اتكتب', noDateCollection.after.collections, noDateCollection.before.collections);
eq('٣) والرسالة بتسمّي «تاريخ التحصيل»', noDateCollection.alerts.some((m) => /تاريخ التحصيل/.test(m)), true);

// ٢) تحصيل بتاريخ فاضي صريح ⇒ مرفوض كمان
const emptyDateCollection = await run(() => api.addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 50, date: '', notes: '' }));
eq('٤) تاريخ فاضي صريح ⇒ مرفوض', emptyDateCollection.ok, false);

// ٣) فاتورة بلا تاريخ ⇒ مرفوضة
const noDateInvoice = await run(() => api.addInvoice({
  customerId: 'c1', customerName: 'مزارع', date: undefined,
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 40 }],
  subtotal: 100, discount: 0, total: 100, notes: ''
}, 0));
eq('٥) فاتورة بلا تاريخ ⇒ مرفوضة', noDateInvoice.ok, false);
eq('٦) ومافيش فاتورة اتكتبت', noDateInvoice.after.invoices, noDateInvoice.before.invoices);

// ٤) مرتجع بلا تاريخ ⇒ مرفوض
const invForReturn = await run(() => api.addInvoice({
  customerId: 'c1', customerName: 'مزارع', date: '2026-12-10',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200, costAtSale: 40 }],
  subtotal: 200, discount: 0, total: 200, notes: ''
}, 0));
const savedInvoice = (persisted.invoices || [])[(persisted.invoices || []).length - 1];
const noDateReturn = await run(() => api.addReturn({
  customerId: 'c1', customerName: 'مزارع', invoiceId: savedInvoice.id, date: undefined,
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }],
  total: 100, refundAmount: 0, notes: ''
}));
console.log('  مرتجع بلا تاريخ:', JSON.stringify({ ok: noDateReturn.ok, alerts: noDateReturn.alerts }).slice(0, 220));
eq('٧) مرتجع بلا تاريخ ⇒ مرفوض', noDateReturn.ok, false);
eq('٨) ومافيش مرتجع اتكتب', noDateReturn.after.returns, noDateReturn.before.returns);

// ٥) الضابط الموجب: تاريخ صريح ⇒ يعدّي والصف بيتكتب بتاريخه
const explicit = await run(() => api.addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 70, date: '2026-12-01', notes: '' }));
const lastCollection = (persisted.collections || [])[(persisted.collections || []).length - 1];
console.log('  تحصيل بتاريخ صريح:', JSON.stringify({ ok: explicit.ok, date: lastCollection && lastCollection.date }));
eq('٩) تاريخ صريح ⇒ مقبول', explicit.ok, true);
eq('١٠) والصف بتاريخه هو', lastCollection && lastCollection.date, '2026-12-01');

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
