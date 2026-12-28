/**
 * PC-051 (قرار المالك ١٥ ديسمبر): بوابات المتجر المتبقية.
 *
 * الوجهان المقيسان في التقرير:
 *  ١) تحصيل مربوط بفاتورة **مش بتاعة نفس العميل** — البوابة في الستور (لا الشاشة بس).
 *  ٢) «مسدد الآن» **غير مقروء** في شاشة التعديل كان بيتحوّل صفراً بصامت: الفاتورة تتعدّل،
 *     الفلوس ما تتسجلش، والرسالة تقول «تم الحفظ».
 *
 * الحارس بيمرّ من `addCollection` و`updateInvoice` في الستور — نفس الباب اللي الشاشة والمزامنة
 * والمساعد بيعدّوا منه.
 */
import assert from 'node:assert/strict';
import { applySavePayload } from './helpers/apply-save-payload.mjs';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
const NOW = '2026-12-11T10:00:00.000Z';
const out = path.join(HERE, 'node_modules', '.tmp', `pc051-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  nodePaths: [path.join(HERE, 'node_modules')],
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});

const C1 = { id: 'c1', name: 'مزارع أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };
const C2 = { id: 'c2', name: 'مزارع تاني', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };
const PRODUCT = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 40, salePrice: 100, minStock: 0, currentStock: 50, category: 'insecticide', notes: '', createdAt: NOW, updatedAt: NOW };

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

let persisted = {
  customers: [C1, C2], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [],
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
const collections = () => (persisted.collections || []);

// فاتورة للعميل الأول
await act(async () => {
  await api.addInvoice({
    customerId: 'c1', customerName: 'مزارع أول', date: '2026-12-10',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200, costAtSale: 40 }],
    subtotal: 200, discount: 0, total: 200, notes: ''
  }, 0);
});
await new Promise((r) => setTimeout(r, 300));
const invoice = (persisted.invoices || [])[0];

// ١) تحصيل للعميل التاني مربوط بفاتورة العميل الأول ⇒ مرفوض
alerts.length = 0;
const before1 = collections().length;
let okMismatch = false;
await act(async () => {
  okMismatch = await api.addCollection({ customerId: 'c2', customerName: 'مزارع تاني', amount: 100, invoiceId: invoice.id, date: '2026-12-11', notes: '' });
});
await new Promise((r) => setTimeout(r, 300));
console.log('  تحصيل لعميل تاني على فاتورة الأول:', JSON.stringify({ ok: okMismatch, alerts: alerts.slice(0, 1) }).slice(0, 240));
eq('١) التحصيل مرفوض', okMismatch, false);
eq('٢) ومافيش صف اتكتب', collections().length, before1);
eq('٣) والرسالة بتسمّي الفاتورة والعميل', alerts.some((m) => m.includes(invoice.number) && /مش للعميل/.test(m)), true);

// ٢) «مسدد الآن» غير مقروء في التعديل ⇒ مرفوض، والفاتورة ما اتغيّرتش والفلوس ما اتسجلتش
alerts.length = 0;
const before2 = collections().length;
let okUnreadable = false;
await act(async () => {
  okUnreadable = await api.updateInvoice(invoice.id, { notes: 'ملاحظة جديدة' }, { paidAmount: 'كلام' });
});
await new Promise((r) => setTimeout(r, 350));
const afterInvoice = (persisted.invoices || []).find((i) => i.id === invoice.id);
console.log('  تعديل بـ«مسدد» غير مقروء:', JSON.stringify({ ok: okUnreadable, alerts: alerts.slice(0, 1), notes: afterInvoice && afterInvoice.notes }).slice(0, 260));
eq('٤) التعديل مرفوض', okUnreadable, false);
eq('٥) ومافيش تحصيل اتسجل', collections().length, before2);
eq('٦) والفاتورة ما اتغيّرتش', afterInvoice && afterInvoice.notes, invoice.notes);
eq('٧) والرسالة بتسمّي النص والسبب', alerts.some((m) => /كلام/.test(m) && /مش رقم صالح/.test(m)), true);

// ٣) الضابط الموجب: تحصيل سليم على نفس العميل ⇒ مقبول · و«مسدد» مقروء في التعديل ⇒ مقبول
alerts.length = 0;
let okGood = false;
await act(async () => {
  okGood = await api.addCollection({ customerId: 'c1', customerName: 'مزارع أول', amount: 100, invoiceId: invoice.id, date: '2026-12-11', notes: '' });
});
await new Promise((r) => setTimeout(r, 300));
eq('٨) تحصيل سليم على نفس العميل ⇒ مقبول', okGood, true);

alerts.length = 0;
const before3 = collections().length;
let okEditGood = false;
await act(async () => {
  okEditGood = await api.updateInvoice(invoice.id, { notes: 'ملاحظة تانية' }, { paidAmount: '50' });
});
await new Promise((r) => setTimeout(r, 350));
eq('٩) «مسدد» مقروء في التعديل ⇒ مقبول', okEditGood, true);
eq('١٠) والتحصيل اتسجل', collections().length > before3, true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
