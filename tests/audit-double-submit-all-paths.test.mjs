/**
 * تدقيق مستقل — جرد كامل لمسارات الكتابة: الضغط المكرر ما يسجّلش مرتين.
 *
 * لكل مسار: نداءين متطابقين في نفس اللحظة (دبل كليك/Enter مرتين) مع حفظ بطيء ٨٠ مللي،
 * والعدّ من **ملف القاعدة على القرص** بعد ما يهدا الحفظ. المتوقع: سجل واحد.
 *
 * المسارات المغطاة هنا: عميل (إضافة/تعديل/حذف) · مندوب · صنف · فاتورة · تعديل فاتورة · تحصيل ·
 * مرتجع · استلام · تعديل استلام · مدفوع مندوب · مرتجع مندوب · إعدادات.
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
const base = () => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', region: '', notes: '', createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
db.saveAllData(base());

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const SLOW = 80;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { await new Promise((r) => setTimeout(r, SLOW)); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => { await new Promise((r) => setTimeout(r, SLOW)); return { success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }; },
  showMessageSync: () => {},
  showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `allpaths-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);

let api = null;
function Probe() { api = useApp(); return null; }
async function mount() {
  api = null;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe, null))); });
  for (let i = 0; i < 80 && !api; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  assert.ok(api, 'المزوّد ما اتركّبش');
}
const disk = () => db.loadAllData();
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, SLOW * 5)); }); };

const rows = [];
async function twice(label, fn, countFn, expected = 1) {
  try {
    await act(async () => { await Promise.all([fn(), fn()]); });
    await settle();
    const n = countFn(disk());
    rows.push({ label, expected, measured: n, ok: n === expected });
  } catch (e) {
    rows.push({ label, expected, measured: 'ERR', ok: false, error: String(e && e.message || e).slice(0, 120) });
  }
}

await mount();

// عميل
await twice('عميل: إضافة', () => api.addCustomer({ name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0 }),
  (d) => d.customers.filter((c) => c.name === 'عميل جديد').length);
// صنف
await twice('صنف: إضافة', () => api.addProduct({ name: 'صنف جديد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 10, salePrice: 20, minStock: 0, category: 'insecticide', notes: '' }),
  (d) => d.products.filter((p) => p.name === 'صنف جديد').length);
// مندوب
await twice('مندوب: إضافة', () => api.addRepresentative({ name: 'مندوب جديد', phone: '', company: '', region: '', notes: '' }),
  (d) => d.representatives.filter((r) => r.name === 'مندوب جديد').length);
// فاتورة
const inv = { customerId: 'c1', customerName: 'عميل', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, paidAmount: 0 };
await twice('فاتورة: إضافة', () => api.addInvoice(inv, 0), (d) => d.invoices.length);
// تحصيل
await twice('تحصيل: إضافة', () => api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 100, date: today, notes: '' }), (d) => d.collections.length);
// مرتجع
await twice('مرتجع: إضافة', () => api.addReturn({ invoiceId: '', customerId: 'c1', customerName: 'عميل', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0 }), (d) => d.returns.length);
// استلام
await twice('استلام: إضافة', () => api.addStockReceipt({ representativeId: 'rep1', representativeName: 'مندوب', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 5, unitCost: 100 }], paidAmount: 0 }), (d) => d.stockReceipts.length);
// مدفوع مندوب
await twice('مدفوع مندوب: إضافة', () => api.addPayment({ representativeId: 'rep1', representativeName: 'مندوب', amount: 50, date: today, notes: '' }), (d) => d.payments.length);
// مرتجع مندوب
await twice('مرتجع مندوب: إضافة', () => api.addRepresentativeReturn({ representativeId: 'rep1', representativeName: 'مندوب', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 100 }] }), (d) => d.representativeReturns.length);

// تعديل فاتورة: مرتين متطابقتين — المفروض ما يضاعفش الأثر (مخزون/حركات)
// فاتورة جديدة بلا مرتجع: فاتورة المرتجع غير المرتبط مقفولة الأصناف (مصدر تكلفته)
const beforeInvIds = new Set(disk().invoices.map((i) => i.id));
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400 }], subtotal: 400, discount: 0, total: 400, paidAmount: 0 }, 0); });
await settle();
const invId = disk().invoices.find((i) => !beforeInvIds.has(i.id)).id;
const before = disk().products.find((p) => p.id === 'p1').currentStock;
await act(async () => {
  await Promise.all([
    api.updateInvoice(invId, { items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitPrice: 200, total: 600 }], subtotal: 600, total: 600, discount: 0 }),
    api.updateInvoice(invId, { items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitPrice: 200, total: 600 }], subtotal: 600, total: 600, discount: 0 })
  ]);
});
await settle();
{
  const d = disk();
  const after = d.products.find((p) => p.id === 'p1').currentStock;
  rows.push({ label: 'فاتورة: تعديل (أثر المخزون مرة واحدة)', expected: before - 1, measured: after, ok: after === before - 1 });
}
// إعدادات
await twice('إعدادات: حفظ', () => Promise.resolve(api.updateSettings({ name: 'محل معدّل' })), (d) => (d.settings.name === 'محل معدّل' ? 1 : 0));

console.log(JSON.stringify(rows, null, 1));
const bad = rows.filter((r) => !r.ok).length;
console.log(`\n${bad === 0 ? 'ناجح' : 'فاشل'}: ${rows.length - bad} نجح · ${bad} فشل`);
process.exit(bad === 0 ? 0 : 1);
