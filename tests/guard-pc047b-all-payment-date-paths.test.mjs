/**
 * PC-047/PC-048 (قرار المالك ١٥ ديسمبر، ومقاس المشرف على f82bb928f4f9): كل مسار بياخد تاريخ
 * من المستخدم وبيحفظه لازم يمرّ على نفس البوابة — تاريخ مش صالح أو مستقبلي ⇒ مرفوض برسالة،
 * وتاريخ غايب في مستند جديد ⇒ مرفوض.
 *
 * المقاسات اللي المفتش لقاها:
 *  • `addCollection` و`addPayment`/`updatePayment`: تاريخ مستقبلي **بيتحفظ** (تحذير بس).
 *  • `addRepresentativeReturn`: تاريخ غايب ⇒ فشل حفظ صامت في القاعدة بلا أي رسالة للمستخدم.
 *  • `updateStockReceipt`: نفس نمط الحقل الغايب اللي بيعدّي.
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
const out = path.join(HERE, 'node_modules', '.tmp', `pc047b-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  nodePaths: [path.join(HERE, 'node_modules')],
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});

const CUSTOMER = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };
const REP = { id: 'rep1', name: 'مندوب', phone: '', company: '', notes: '', balance: 0, createdAt: NOW, updatedAt: NOW };
const PRODUCT = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 50, category: 'insecticide', notes: '', createdAt: NOW, updatedAt: NOW };

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

let persisted = {
  customers: [CUSTOMER], representatives: [REP], products: [PRODUCT], invoices: [], collections: [], returns: [],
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
const lens = () => ({ collections: (persisted.collections || []).length, payments: (persisted.payments || []).length, repReturns: (persisted.representativeReturns || []).length, receipts: (persisted.stockReceipts || []).length });
const run = async (fn) => { alerts.length = 0; const before = lens(); let ok = false; await act(async () => { ok = await fn(); }); await new Promise((r) => setTimeout(r, 350)); return { ok, before, after: lens(), alerts: [...alerts] }; };

// ١) تحصيل مستقل بتاريخ مستقبلي ⇒ مرفوض (كان بيتحفظ على f82bb928f4f9)
// بنعدّي بوابة «دفعة مقدمة» بتأكيد صريح عشان نوصل لبوابة التاريخ نفسها (الاتنين لازم يرفضوا).
const futureCollection = await run(() => api.addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 100, date: '2030-01-05', notes: '' }, { overpayConfirmed: true }));
console.log('  تحصيل بتاريخ ٢٠٣٠:', JSON.stringify({ ok: futureCollection.ok, alerts: futureCollection.alerts }).slice(0, 240));
eq('١) تحصيل بتاريخ مستقبلي ⇒ مرفوض', futureCollection.ok, false);
eq('٢) ومافيش صف اتكتب', futureCollection.after.collections, futureCollection.before.collections);
// ١٥ ديسمبر (قرار السقوف): الرسالة بقت تسمّي التاريخ و**أقصى سنة مسموحة** (٢٠٢٧-١٢-٣١) بدل
// «بعد النهارده». السلوك (الرفض ومافيش صف) مقاس في ١ و٢؛ ده فحص صياغة، فبيقبل الصيغتين.
eq('٣) والرسالة بتسمّي التاريخ وسبب الرفض', futureCollection.alerts.some((m) => /2030-01-05/.test(m) && /(بعد النهارده|أقصى سنة مسموحة)/.test(m)), true);

// ٢) دفع مندوب بتاريخ مستقبلي ⇒ مرفوض
const futurePayment = await run(() => api.addPayment({ representativeId: 'rep1', representativeName: 'مندوب', amount: 100, date: '2030-01-05', notes: '' }));
eq('٤) دفع مندوب بتاريخ مستقبلي ⇒ مرفوض', futurePayment.ok, false);
eq('٥) ومافيش صف اتكتب', futurePayment.after.payments, futurePayment.before.payments);

// ٣) مرتجع مندوب بلا تاريخ ⇒ مرفوض برسالة (مش فشل حفظ صامت في القاعدة)
const noDateRepReturn = await run(() => api.addRepresentativeReturn({ representativeId: 'rep1', representativeName: 'مندوب', date: undefined, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }], totalValue: 100, notes: '' }));
console.log('  مرتجع مندوب بلا تاريخ:', JSON.stringify({ ok: noDateRepReturn.ok, alerts: noDateRepReturn.alerts }).slice(0, 220));
eq('٦) مرتجع مندوب بلا تاريخ ⇒ مرفوض', noDateRepReturn.ok, false);
eq('٧) والرسالة بتسمّي «تاريخ مرتجع المندوب» (مش فشل صامت)', noDateRepReturn.alerts.some((m) => /تاريخ مرتجع المندوب/.test(m)), true);
eq('٨) ومافيش صف اتكتب', noDateRepReturn.after.repReturns, noDateRepReturn.before.repReturns);

// ٤) الضابط الموجب: تواريخ ماضية عدّت في نفس المسارات
// التحصيل السليم على عميل مالوش مستحق محتاج تأكيد «دفعة مقدمة» (AGP-062) — الشاشة بتبعته بعد سؤالها.
const okCollection = await run(() => api.addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 100, date: '2026-12-01', notes: '' }, { overpayConfirmed: true }));
eq('٩) تحصيل بتاريخ ماضي ⇒ مقبول', okCollection.ok, true);
const okPayment = await run(() => api.addPayment({ representativeId: 'rep1', representativeName: 'مندوب', amount: 100, date: '2026-12-02', notes: '' }));
eq('١٠) دفع مندوب بتاريخ ماضي ⇒ مقبول', okPayment.ok, true);

// ٥) (١١:٢٤) دفع مندوب **بلا تاريخ** ⇒ مرفوض برسالة (مفيش تاريخ صامت لفلوس داخلة)
const noDatePayment = await run(() => api.addPayment({ representativeId: 'rep1', representativeName: 'مندوب', amount: 50, date: '', notes: '' }));
console.log('  دفع بلا تاريخ:', JSON.stringify({ ok: noDatePayment.ok, alerts: noDatePayment.alerts }).slice(0, 200));
eq('١١) دفع بلا تاريخ ⇒ مرفوض', noDatePayment.ok, false);
eq('١٢) والرسالة بتسمّي «تاريخ الدفعة»', noDatePayment.alerts.some((m) => /تاريخ الدفعة/.test(m)), true);

// ٦) AGP-062: تحصيل من مسار بلا سؤال لعميل مالوش مستحق ⇒ مرفوض بالاسم
const syncStyle = await run(() => api.addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 1000, date: '2026-12-05', notes: '' }));
console.log('  تحصيل ١٠٠٠ من مسار بلا سؤال:', JSON.stringify({ ok: syncStyle.ok, alerts: syncStyle.alerts }).slice(0, 220));
eq('١٣) مسار بلا سؤال على عميل مالوش مستحق ⇒ مرفوض', syncStyle.ok, false);
eq('١٤) والرسالة بتقول «مالوش مستحق» وتسمّي دفعة مقدمة', syncStyle.alerts.some((m) => /مالوش مستحق/.test(m) && /دفعة مقدمة/.test(m)), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
