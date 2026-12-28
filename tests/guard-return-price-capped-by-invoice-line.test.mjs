/**
 * PC-013 (قرار المالك ١٥ ديسمبر): مرتجع بقيمة أعلى من البيعة كان بيعدّي ويطلع كاش من الدرج.
 * مقاس التقرير: فاتورة ١٠٠ غير محصّلة + مرتجع بند ١×٢٠٠٠ ⇒ اتقبل واتحفظ بمسترد ٢٠٠٠.
 *
 * السقفان (قرار المالك: الاتنين مع بعض):
 *  (أ) سعر وحدة المرتجع ≤ أعلى سعر وحدة لنفس الصنف في الفاتورة الأصلية.
 *  (ب) المسترد نقداً ≤ المحصَّل فعلاً على الفاتورة.
 *
 * تصحيح ١٥ ديسمبر (قياس المدقق على 23c448a27053): السقف (ب) كان بيقرا `invoice.paidAmount` —
 * حقل مش موجود على الفاتورة (الدفع بيتسجل في `collections`)، فالمحصَّل كان دايماً صفر، وكل مرتجع
 * بكاش على فاتورة مدفوعة كان بيترفض. الحارس ده بقى بيعمل **العملية الحقيقية كاملة**:
 * فاتورة عن طريق `addInvoice` بمبلغ مسدد ⇒ صف تحصيل مربوط بالفاتورة ⇒ مرتجع بكاش.
 * الضابط الموجب مرتجع نقدي حقيقي لازم يعدّي، والضابط السالب نفس المرتجع بمسترد أكبر لازم يترفض.
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// AGRI_TREE: نفس الحارس يشتغل على شجرة تانية (البناء القديم) لإثبات إنه أحمر عليها.
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(HERE, 'node_modules', '.tmp', `pc013-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  nodePaths: [path.join(HERE, 'node_modules')],
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});

const CUSTOMER = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };
const PRODUCT = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: NOW, updatedAt: NOW };

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

let persisted = {
  customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 40, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: NOW }],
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
const returnsCount = () => (persisted.returns || []).length;

// ── العملية الحقيقية: فاتورة عن طريق `addInvoice` نفسه، بمبلغ مسدد ⇒ صف تحصيل مربوط بها ──
const makeInvoice = async (qty, paid) => {
  alerts.length = 0;
  const before = (persisted.invoices || []).length;
  let ok = false;
  await act(async () => {
    ok = await api.addInvoice({
      customerId: 'c1', customerName: 'مزارع', date: '2026-12-10',
      items: [{ productId: 'p1', productName: 'صنف', quantity: qty, unitPrice: 100, total: qty * 100, costAtSale: 40 }],
      subtotal: qty * 100, discount: 0, total: qty * 100, notes: ''
    }, paid);
  });
  await new Promise((r) => setTimeout(r, 350));
  const saved = (persisted.invoices || []).slice(before).find(Boolean) || null;
  const linked = (persisted.collections || []).filter((c) => c && saved && c.invoiceId === saved.id);
  return { ok, invoice: saved, linkedTotal: linked.reduce((x, c) => x + Number(c.amount || 0), 0) };
};

const A = await makeInvoice(2, 100);
console.log('  فاتورة أ (٢×١٠٠ = ٢٠٠، مسدد ١٠٠):', JSON.stringify({ saved: !!A.invoice, total: A.invoice && A.invoice.total, collected: A.linkedTotal }));
eq('٠) الفاتورة اتحفظت وفيه تحصيل مربوط بيها بـ١٠٠', { saved: !!A.invoice, collected: A.linkedTotal }, { saved: true, collected: 100 });
const invA = A.invoice ? A.invoice.id : 'inv-a';

const addReturn = async (unitPrice, qty, refund, targetInvoiceId) => {
  alerts.length = 0;
  const before = returnsCount();
  await act(async () => {
    await api.addReturn({
      customerId: 'c1', customerName: 'مزارع', invoiceId: targetInvoiceId,
      items: [{ productId: 'p1', productName: 'صنف', quantity: qty, unitPrice, total: unitPrice * qty }],
      total: unitPrice * qty, refundAmount: refund, notes: '', date: '2026-12-11'
    });
  });
  await new Promise((r) => setTimeout(r, 400));
  return { added: returnsCount() > before, alerts: [...alerts] };
};

// ١) سقف (ب) سالب: مرتجع كل الفاتورة (صافي ٢٠٠) بمسترد ١٥٠ والمحصَّل ١٠٠ ⇒ مرفوض
const overRefund = await addReturn(100, 2, 150, invA);
console.log('  مرتجع ٢×١٠٠ بمسترد ١٥٠ على محصَّل ١٠٠:', JSON.stringify(overRefund.alerts).slice(0, 240));
eq('١) مسترد أكبر من المحصَّل ⇒ مرفوض', overRefund.added, false);
eq('٢) والرسالة بتسمّي المحصَّل الحقيقي (١٠٠) مش صفر', overRefund.alerts.some((m) => /المحصَّل/.test(m) && /100/.test(m)), true);

// ٢) سقف (ب) موجب: مرتجع نقدي حقيقي ١×١٠٠ بمسترد ١٠٠ على فاتورة مدفوعة ١٠٠ ⇒ **لازم يعدّي**
const B = await makeInvoice(2, 100);
const realCashReturn = await addReturn(100, 1, 100, B.invoice ? B.invoice.id : 'inv-b');
console.log('  مرتجع نقدي حقيقي ١×١٠٠ بمسترد ١٠٠ على فاتورة مدفوعة:', JSON.stringify({ added: realCashReturn.added, alerts: realCashReturn.alerts }).slice(0, 240));
eq('٣) مرتجع بكاش على فاتورة مدفوعة ⇒ مقبول', realCashReturn.added, true);
eq('٤) ومافيش رسالة رفض', realCashReturn.alerts.length, 0);

// ٣) سقف (أ): سعر وحدة أعلى من سعر الفاتورة ⇒ مرفوض
const C = await makeInvoice(2, 100);
const overPrice = await addReturn(2000, 1, 0, C.invoice ? C.invoice.id : 'inv-c');
console.log('  مرتجع ١×٢٠٠٠ على سعر فاتورة ١٠٠:', JSON.stringify(overPrice.alerts).slice(0, 240));
eq('٥) سعر الوحدة فوق سعر الفاتورة ⇒ مرفوض', overPrice.added, false);
eq('٦) والرسالة بتسمّي السعرين', overPrice.alerts.some((m) => /2000/.test(m) && /100/.test(m)), true);

// ٤) فاتورة غير محصّلة: مسترد ١٠٠ على محصَّل صفر ⇒ مرفوض (الدرج ما بيطلعش فلوس ما دخلتش)
const D = await makeInvoice(1, 0);
const unpaidReturn = await addReturn(100, 1, 100, D.invoice ? D.invoice.id : 'inv-d');
console.log('  مرتجع بمسترد ١٠٠ على فاتورة غير محصّلة:', JSON.stringify(unpaidReturn.alerts).slice(0, 240));
eq('٧) المسترد على فاتورة غير محصّلة ⇒ مرفوض', unpaidReturn.added, false);
eq('٨) والرسالة بتقول إن الفرق يبقى رصيداً دائناً', unpaidReturn.alerts.some((m) => /رصيداً دائناً|رصيد دائم|المحصَّل/.test(m)), true);

// ٥) تحصيل جزئي متعدد: فاتورة ٣٠٠ بتحصيلين ١٠٠+١٠٠ ⇒ المحصَّل ٢٠٠ (مجموع الصفوف، مش صف واحد)
const E = await makeInvoice(3, 100);
if (E.invoice) {
  alerts.length = 0;
  await act(async () => {
    await api.addCollection({ customerId: 'c1', customerName: 'مزارع', amount: 100, invoiceId: E.invoice.id, date: '2026-12-10', notes: '' });
  });
  await new Promise((r) => setTimeout(r, 350));
}
const eCollections = (persisted.collections || []).filter((c) => c && E.invoice && c.invoiceId === E.invoice.id);
const eCollected = eCollections.reduce((x, c) => x + Number(c.amount || 0), 0);
console.log('  فاتورة ه (٣×١٠٠ = ٣٠٠، تحصيلين):', JSON.stringify({ rows: eCollections.length, collected: eCollected }));
eq('٩) تحصيلان على نفس الفاتورة ⇒ المحصَّل ٢٠٠', { rows: eCollections.length, collected: eCollected }, { rows: 2, collected: 200 });
const overMulti = await addReturn(100, 3, 250, E.invoice ? E.invoice.id : 'inv-e');
console.log('  مرتجع ٣×١٠٠ بمسترد ٢٥٠ على محصَّل ٢٠٠:', JSON.stringify(overMulti.alerts).slice(0, 200));
eq('١٠) مسترد ٢٥٠ > المحصَّل ٢٠٠ ⇒ مرفوض', overMulti.added, false);
eq('١١) والرسالة بتقول ٢٠٠', overMulti.alerts.some((m) => /المحصَّل/.test(m) && /200/.test(m)), true);
const okMulti = await addReturn(100, 3, 200, E.invoice ? E.invoice.id : 'inv-e');
console.log('  نفس المرتجع بمسترد ٢٠٠:', JSON.stringify({ added: okMulti.added, alerts: okMulti.alerts }).slice(0, 200));
eq('١٢) مسترد ٢٠٠ = المحصَّل ⇒ مقبول', okMulti.added, true);

// ٦) ١٥ ديسمبر (قياس المشرف): السقف كان لكل مرتجع لوحده ⇒ مرتجعين على نفس المحصَّل يسرّبوا كاش.
const F = await makeInvoice(2, 100);
const fFirst = await addReturn(100, 1, 100, F.invoice ? F.invoice.id : 'inv-f');
const fSecond = await addReturn(100, 1, 100, F.invoice ? F.invoice.id : 'inv-f');
console.log('  مرتجع أول ١٠٠:', JSON.stringify(fFirst.added), '· مرتجع تاني ١٠٠:', JSON.stringify({ added: fSecond.added, alerts: fSecond.alerts }).slice(0, 220));
eq('١٣) المرتجع الأول بمسترد ١٠٠ على محصَّل ١٠٠ ⇒ مقبول', fFirst.added, true);
eq('١٤) والمرتجع التاني بمسترد ١٠٠ ⇒ مرفوض (المحصَّل المتبقي صفر)', fSecond.added, false);
eq('١٥) والرسالة بتسمّي المتبقي (0)', fSecond.alerts.some((m) => /المتبقي/.test(m) && /\(0\)/.test(m)), true);

// ٧) ضابط موجب: فاتورة ٣٠٠ مدفوعة ٢٠٠ ⇒ مرتجعين ١٠٠+١٠٠ يعدّوا، والتالت يترفض
const G = await makeInvoice(3, 200);
const g1 = await addReturn(100, 1, 100, G.invoice ? G.invoice.id : 'inv-g');
const g2 = await addReturn(100, 1, 100, G.invoice ? G.invoice.id : 'inv-g');
const g3 = await addReturn(100, 1, 100, G.invoice ? G.invoice.id : 'inv-g');
console.log('  ثلاثة مرتجعات ١٠٠ على محصَّل ٢٠٠:', JSON.stringify([g1.added, g2.added, g3.added]));
eq('١٦) المرتجعان الأول والتاني يعدّوا', [g1.added, g2.added], [true, true]);
eq('١٧) والتالت مرفوض', g3.added, false);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
