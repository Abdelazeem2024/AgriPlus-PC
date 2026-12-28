/**
 * PC-047 (قرار المالك ١٥ ديسمبر): «مسدد الآن» بيتأرخ بتاريخ الدفع، مش بتاريخ الفاتورة ولا «النهارده» دايماً.
 *
 * المقيس في التقرير: الخانة فيها مبلغ بس، والتاريخ مفروض «اليوم» — فتسجيل اليوم لدفعة حصلت أمس
 * أو الشهر الماضي بيحط الفلوس في شهر غير شهرها، وتقرير الفترة يغلط.
 *
 * الحارس بيمرّ من نفس باب المحل (`addInvoice` / `updateInvoice` في الستور) وبيقيس تاريخ صف
 * التحصيل المكتوب فعلاً في القاعدة.
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(HERE, 'node_modules', '.tmp', `pc047-${process.pid}.mjs`);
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
const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const lastCollection = () => (persisted.collections || [])[(persisted.collections || []).length - 1] || null;

const makeInvoice = async (paid, raws) => {
  alerts.length = 0;
  const beforeInv = (persisted.invoices || []).length;
  const beforeCol = (persisted.collections || []).length;
  let ok = false;
  await act(async () => {
    ok = await api.addInvoice({
      customerId: 'c1', customerName: 'مزارع', date: '2026-12-10',
      items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100, costAtSale: 40 }],
      subtotal: 100, discount: 0, total: 100, notes: ''
    }, paid, raws);
  });
  await new Promise((r) => setTimeout(r, 350));
  return {
    ok,
    invoiceAdded: (persisted.invoices || []).length > beforeInv,
    collectionAdded: (persisted.collections || []).length > beforeCol,
    collection: lastCollection(),
    alerts: [...alerts]
  };
};

// ١) يوم دفع في الشهر اللي فات ⇒ التحصيل بيتسجل بيه، مش بتاريخ النهارده
const past = await makeInvoice(100, { paidDate: '2026-11-05' });
console.log('  فاتورة بدفعة ٥ نوفمبر:', JSON.stringify({ ok: past.ok, date: past.collection && past.collection.date, amount: past.collection && past.collection.amount }));
eq('١) الفاتورة اتحفظت والتحصيل اتسجل', { ok: past.ok, collection: past.collectionAdded }, { ok: true, collection: true });
eq('٢) تاريخ التحصيل = يوم الدفع (2026-11-05)', past.collection && past.collection.date, '2026-11-05');

// ٢) بلا خانة ⇒ الافتراضي اليوم (ما نكسرش الحالة القديمة)
const noDate = await makeInvoice(100, {});
console.log('  فاتورة بلا خانة تاريخ:', JSON.stringify({ date: noDate.collection && noDate.collection.date, today: todayLocal() }));
eq('٣) بلا تاريخ ⇒ النهارده', noDate.collection && noDate.collection.date, todayLocal());

// ٣) تاريخ مستقبلي ⇒ مرفوض برسالة (فلوس ما دخلتش ما تتسجلش محصَّلة)
const future = await makeInvoice(100, { paidDate: '2030-01-01' });
console.log('  دفعة بتاريخ مستقبلي:', JSON.stringify({ added: future.invoiceAdded, alerts: future.alerts }).slice(0, 220));
eq('٤) تاريخ دفع مستقبلي ⇒ مفيش حفظ', future.invoiceAdded, false);
eq('٥) والرسالة بتقول إنه بعد النهارده', future.alerts.some((m) => /بعد النهارده/.test(m)), true);

// ٤) تاريخ غير صالح ⇒ مرفوض
const bad = await makeInvoice(100, { paidDate: '31/02/2026' });
eq('٦) تاريخ مش صالح ⇒ مفيش حفظ', bad.invoiceAdded, false);
eq('٧) والرسالة بتسمّي الشكل الصح', bad.alerts.some((m) => /2026-12-15|صالح/.test(m)), true);

// ٥) شاشة التعديل: دفعة إضافية بتاريخ محدد ⇒ التحصيل بتاريخها
const target = (persisted.invoices || [])[0];
alerts.length = 0;
const beforeCol = (persisted.collections || []).length;
await act(async () => {
  await api.updateInvoice(target.id, { notes: 'تعديل' }, { paidAmount: '50', paidDate: '2026-10-20' });
});
await new Promise((r) => setTimeout(r, 350));
const editCollection = (persisted.collections || []).length > beforeCol ? lastCollection() : null;
console.log('  تحصيل من شاشة التعديل:', JSON.stringify({ added: !!editCollection, date: editCollection && editCollection.date, alerts }));
eq('٨) تحصيل التعديل اتسجل', !!editCollection, true);
eq('٩) وتاريخه يوم الدفع (2026-10-20) مش النهارده', editCollection && editCollection.date, '2026-10-20');

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
