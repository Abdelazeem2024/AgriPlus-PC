/**
 * PC-009 (قرار ١٤ ديسمبر): فاتورة عليها مرتجع ساري كانت **مقفولة على أي تعديل** — حتى تعديل
 * ملاحظة — لأن الشاشة بتبعت البنود مع كل حفظ. الرسالة كانت بتقول «لا يمكن تعديل أصناف أو عميل
 * أو خصم» والحقيقة إن الكل مقفول.
 *
 * المطلوب والمقاس هنا: تعديل الملاحظة بيمشي، وتعديل كمية صنف مرفوض برسالة بتوصف اللي بيحصل
 * وبتقول طريق الحل (عدّل المرتجع).
 */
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
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 50, unitCost: 100, receiptId: 'rcpt1', date: '2026-01-01' }], representativeReturns: [], payments: [], stockMovements: [],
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
const confirms = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m)); return true; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `pc009-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

const items = [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400 }];
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items, subtotal: 400, discount: 0, total: 400, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 250));
const inv = (db.loadAllData().invoices || [])[0];
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 250));

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ١) تعديل ملاحظة بس (الشاشة بتبعت نفس البنود)
alerts.length = 0;
const noteOk = await act(async () => await api.updateInvoice(inv.id, { ...inv, notes: 'ملاحظة جديدة' }));
await new Promise((r) => setTimeout(r, 250));
const afterNote = (db.loadAllData().invoices || [])[0];
console.log(`  تعديل الملاحظة: ok=${noteOk} · alerts=${JSON.stringify(alerts.slice(0, 1))}`);
eq('١) تعديل الملاحظة بيمشي', noteOk, true);
eq('٢) والملاحظة اتخزنت', afterNote.notes, 'ملاحظة جديدة');

// ٢) تعديل كمية صنف مرفوض برسالة صادقة
alerts.length = 0;
const qtyOk = await act(async () => await api.updateInvoice(inv.id, { ...inv, notes: 'ملاحظة جديدة', items: [{ ...items[0], quantity: 3, total: 600 }], subtotal: 600, total: 600 }));
await new Promise((r) => setTimeout(r, 200));
const msg = String(alerts.slice(-1)[0] || '');
console.log(`  تعديل الكمية: ok=${qtyOk} · الرسالة=${JSON.stringify(msg.slice(0, 120))}`);
eq('٣) تعديل الكمية مرفوض', qtyOk, false);
eq('٤) والرسالة بتقول اللي مقفول (أصناف/عميل/خصم)', /الأصناف والعميل والخصم مقفولين/.test(msg), true);
eq('٥) وبتقول إن الملاحظات مسموحة', /الملاحظات والتاريخ والطباعة مسموحين/.test(msg), true);
eq('٦) وبتقول طريق الحل', /عدّل المرتجع/.test(msg), true);
eq('٧) والكمية ما اتغيرتش على القرص', (db.loadAllData().invoices || [])[0].items[0].quantity, 2);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
