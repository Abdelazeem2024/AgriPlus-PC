/**
 * AGP-061 · AGP-066 · AGP-068 (مقاس المشرف ١١:٢٠ على الشجرة المتسلّمة) — عيوب مؤكدة بالقياس.
 *
 * ٠٦١: المعاينة في شاشة مرتجع العميل كانت بتحسب المرتجع اللي بيتعدّل ضمن «المرتجع قبل كده»،
 *      والستور بيستثنيه ⇒ المحل يشوف «المتبقي ٠» والدرج يسجّل ٩٠.
 * ٠٦٦: نص تأكيد دفعة المندوب كان بيقول «عليه ١٠٠» و«هيبقى ليه ٤٠٠» في نفس الجملة.
 * ٠٦٨: كشف المندوب كان يطبع «دفعة زيادة: ٢٠٠ بتاريخ …» وهو بيقول فوقها «مش محسوم» بسبب مستند مجهول.
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(HERE, 'node_modules', '.tmp', `agp061-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};\nexport * as disc from ${JSON.stringify(path.join(ROOT, 'src/lib/discount.ts'))};\nexport * as repSt from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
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
  stockReceipts: [{ id: 'sr0', representativeId: 'rep1', representativeName: 'مندوب', date: '2026-12-02', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }], totalValue: 100, paidAmount: 0, notes: '', createdAt: NOW }],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 50, unitCost: 40, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: NOW }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: NOW
};
const alerts = [];
let confirmText = '';
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: persisted }), dbSave: async (p) => { persisted = applySavePayload(persisted, p); return { success: true }; },
  licenseRead: async () => ({ success: true, license: { activated: true, type: 'permanent', machineId: 'AAAA', state: 'permanent', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-2' }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirmText = String(m || ''); return true; }
};
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, disc, repSt } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ── AGP-061 ────────────────────────────────────────────────────────────────────────
await act(async () => {
  await api.addInvoice({
    customerId: 'c1', customerName: 'مزارع', date: '2026-12-01',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200, costAtSale: 40 }],
    subtotal: 200, discount: 20, total: 180, notes: ''
  }, 0);
});
await new Promise((r) => setTimeout(r, 300));
const invoice = (persisted.invoices || [])[0];
await act(async () => {
  await api.addReturn({
    customerId: 'c1', customerName: 'مزارع', invoiceId: invoice.id, date: '2026-12-05',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }],
    total: 200, refundAmount: 0, notes: ''
  });
});
await new Promise((r) => setTimeout(r, 350));
const savedReturn = (persisted.returns || [])[0];
console.log('  المرتجع المحفوظ:', JSON.stringify({ total: savedReturn && savedReturn.total, qty: savedReturn && savedReturn.items[0].quantity }));

// تعديل لكمية ١: المعاينة (نفس دالة الصفحة) لازم تساوي اللي بيتحفظ
const editItems = [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }];
// على البناء القديم مفيش الدالة المشتركة: بنستخدم سلوك المعاينة القديم (بلا استثناء) عشان
// الحارس يقيس الفرق بدل ما يموت.
const priorForPreview = typeof disc.priorReturnsForInvoice === 'function'
  ? disc.priorReturnsForInvoice([savedReturn], invoice.id, savedReturn.id)
  : [savedReturn].filter((r) => String(r.invoiceId) === String(invoice.id));
const previewNet = disc.netReturnTotalForInvoice(
  invoice.items, invoice.discount, editItems,
  disc.alreadyReturnedByLine(invoice.items, priorForPreview)
).netPi / 100;
alerts.length = 0;
await act(async () => {
  await api.updateReturn(savedReturn.id, {
    customerId: 'c1', customerName: 'مزارع', invoiceId: invoice.id, date: '2026-12-05',
    items: editItems, total: 100, refundAmount: 0, notes: ''
  }, {});
});
await new Promise((r) => setTimeout(r, 400));
const afterEdit = (persisted.returns || []).find((r) => r.id === savedReturn.id);
console.log('  المعاينة:', previewNet, '· المحفوظ بعد التعديل:', afterEdit && afterEdit.total);
eq('١) معاينة التعديل = القيمة المحفوظة', previewNet, afterEdit && afterEdit.total);
eq('٢) والقيمة ٩٠ (نصيب الوحدة من صافي ١٨٠)', afterEdit && afterEdit.total, 90);

// ── AGP-066 ────────────────────────────────────────────────────────────────────────
// رصيد المندوب ١٠٠ (استلام محمَّل في البيانات) ثم دفعة ٥٠٠
confirmText = '';
await act(async () => {
  await api.addPayment({ representativeId: 'rep1', representativeName: 'مندوب', amount: 500, date: '2026-12-03', notes: '' });
});
await new Promise((r) => setTimeout(r, 300));
console.log('  نص التأكيد:', confirmText.replace(/\n/g, ' | ').slice(0, 220));
eq('٣) النص بيقول الاتجاه مرة واحدة (المستحق للمندوب على المحل)', /المستحق للمندوب/.test(confirmText), true);
eq('٤) ومش بيقول «عليه» و«ليه» في نفس الجملة', /عليه\s*100/.test(confirmText) && /هيبقى ليه/.test(confirmText), false);
eq('٥) والزيادة ٤٠٠ مسمّاة', /400\.00/.test(confirmText), true);

// ── AGP-068 ────────────────────────────────────────────────────────────────────────
const repData = {
  representatives: [REP], products: [PRODUCT],
  stockReceipts: [
    { id: 's1', representativeId: 'rep1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 100, total: 100 }], totalValue: 100, paidAmount: 0 }
  ],
  payments: [
    { id: 'p1', representativeId: 'rep1', representativeName: 'مندوب', amount: 300, date: '2026-12-12', notes: '' },
    { id: 'p2', representativeId: 'rep1', representativeName: 'مندوب', amount: 'غير مقروء', date: '2026-12-13', notes: '' }
  ],
  representativeReturns: []
};
const st = repSt.buildRepresentativeStatement(REP, repData, '2026-12-01', '2026-12-15');
console.log('  حكم الكشف:', JSON.stringify({ verdict: st && st.verdictText, overpaid: st && st.overpaid }).slice(0, 220));
eq('٦) الكشف بيقول «مش محسوم»', /مش محسوم/.test(String(st && st.verdictText)), true);
eq('٧) ومفيش رقم «دفعة زيادة» قاطع على بيانات ناقصة', st && st.overpaid, null);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
