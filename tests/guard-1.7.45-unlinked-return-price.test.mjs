/**
 * حارس 1.7.45 — سعر مرتجع العميل غير المرتبط بفاتورة (حكم المالك 2026-12-20):
 * «المرتجع الغير مرتبط بفاتورة يسال صاحب المحل علي سعره اولا قبل الحفظ او ياتي
 * بالسعر من فاتورة بيع سابقة للعميل، اذا لم يستطيع الوصول الي اخر فاتورة لا يحفظ
 * حتي ان يقوم صاحب المحل بادخال القيمه يدويا».
 * أرقام يدوية: بيع قديم 250 ثم بيع أحدث 300 (تكلفة 100) ⇒ المقترح 300 لا 250
 * ولا سعر اليوم. مرتجع 2×300 بلا ربط ⇒ ربح 600. سعر صفر/فارغ بلا ربط مرفوض
 * في المتجر. عميل بلا فاتورة سابقة: صفر مرفوض، وقيمة يدوية 280 تُحفظ كما هي.
 * مرتجع مندوب بلا تكلفة طبقة وبلا قيمة مرفوض، وبقيمة يدوية 90 يُحفظ بقيمتها.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let checks = 0;
const eq = (a, b, msg) => { checks += 1; assert.equal(a, b, `${msg}: ${a} !== ${b}`); };
const ok = (v, msg) => { checks += 1; assert.ok(v, msg); };

// الشاشة تعرض مصدر السعر قبل الحفظ ولا تقترح سعر اليوم لغير المرتبط
const page = fs.readFileSync(path.join(ROOT, 'src/pages/CustomerReturns.tsx'), 'utf8');
ok(page.includes('lastCustomerSalePrice'), 'الشاشة لا تجلب آخر سعر بيع للعميل');
ok(page.includes('data-return-price-source'), 'مصدر السعر غير معروض قبل الحفظ');
ok(!page.includes('product?.salePrice'), 'الشاشة لسه تقترح سعر البيع الحالي لغير المرتبط');
ok(page.includes('clearPicker'), 'منتقي السعر لا يُصفَّر عند تغيير العميل/الفاتورة');
ok(page.includes('unlinkedNet'), 'معاينة غير المرتبط لا تحسب خصم فاتورة المصدر');

const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
db.saveAllData({
  customers: [
    { id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now },
    { id: 'c2', name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }
  ],
  representatives: [{ id: 'rep1', name: 'مندوب', phone: '', company: '', notes: '', openingBalance: 0, createdAt: now, updatedAt: now }],
  products: [
    { id: 'p1', name: 'كالسيوم', unit: 'لتر', purchasePrice: 100, salePrice: 350, minStock: 0, currentStock: 20, createdAt: now, updatedAt: now },
    { id: 'p2', name: 'صنف بلا طبقة', unit: 'عبوة', purchasePrice: 0, salePrice: 120, minStock: 0, currentStock: 5, createdAt: now, updatedAt: now }
  ],
  invoices: [], collections: [], returns: [],
  // 1.7.56: مرتجع مندوب استلم صفراً ممنوع — استلام يغطي المرتجع المقاس
  stockReceipts: [{ id: 'rc1', representativeId: 'rep1', representativeName: 'مندوب', date: today,
    items: [{ productId: 'p2', productName: 'صنف بلا طبقة', quantity: 5, unitCost: 90 }], totalValue: 450, paidAmount: 0, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 20, unitCost: 100, receiptId: 'r0', date: today, seq: 1 }],
  representativeReturns: [], payments: [], stockMovements: [],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `unlinkedprice-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getProfitSummary, lastCustomerSalePrice } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getProfitSummary, lastCustomerSalePrice } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const settle = () => new Promise((r) => setTimeout(r, 350));
const profit = () => { const d = db.loadAllData(); return getProfitSummary(d.invoices || [], d.returns || [], d.products || [], 0); };

// بيع قديم 1×250 ثم بيع أحدث 5×300 (تكلفة 100، سعر اليوم 350)
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 1, unitPrice: 250, total: 250 }], subtotal: 250, discount: 0, total: 250, notes: '', date: today }, 0); });
await settle();
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 5, unitPrice: 300, total: 1500 }], subtotal: 1500, discount: 0, total: 1500, notes: '', date: today }, 0); });
await settle();
eq(profit().netProfit, 1150, 'ربح البيعين 150+1000');

// المقترح = آخر فاتورة (300) لا الأقدم (250) ولا سعر اليوم (350)
const last = lastCustomerSalePrice(db.loadAllData().invoices, 'c1', 'p1');
eq(last?.unitPrice, 300, 'آخر سعر بيع للعميل');
eq(lastCustomerSalePrice(db.loadAllData().invoices, 'c2', 'p1'), null, 'عميل بلا فاتورة سابقة');
// فاتورة تالفة أحدث بسعر 777 لا تُقترح
eq(lastCustomerSalePrice([...db.loadAllData().invoices,
  { id: 'bad', customerId: 'c1', number: 'X', date: today, createdAt: new Date(Date.now() + 60000).toISOString(), dataDamaged: true,
    items: [{ productId: 'p1', quantity: 1, unitPrice: 777, total: 777 }] }], 'c1', 'p1')?.unitPrice,
  300, 'فاتورة تالفة صارت مصدر السعر المقترح');

// مرتجع 2 بالسعر المقترح المؤكد 300 بلا ربط ⇒ الربح ينقص 400: 1150-400=750
// (حصة مرتجع 2 من بيع 5×300 وحدها: 1000-400=600 كما في مثال المالك)
let accepted;
await act(async () => { accepted = await api.addReturn({ invoiceId: '', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 2, unitPrice: 300, total: 600 }], total: 600, date: today, notes: '', refundAmount: 0 }); });
await settle();
eq(accepted, true, 'مرتجع بالسعر المقترح اترفض');
eq(profit().netProfit, 750, 'الربح بعد مرتجع 2×300');
eq(profit().returnsCost, 200, 'تكلفة المرتجع موروثة 2×100');

// سعر صفر بلا ربط مرفوض في المتجر، والربح لا يتغير
alerts.length = 0;
await act(async () => { accepted = await api.addReturn({ invoiceId: '', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 1, unitPrice: 0, total: 0 }], total: 0, date: today, notes: '', refundAmount: 0 }); });
await settle();
eq(accepted, false, 'مرتجع غير مرتبط بسعر صفر اتقبل');
eq(profit().netProfit, 750, 'الربح اتغير بمرتجع صفر مرفوض');
ok(alerts.some(a => a.includes('يدويًا')), 'رسالة الرفض لا تطلب القيمة اليدوية');

// عميل بلا فاتورة سابقة: صفر مرفوض، وقيمة يدوية 280 تُحفظ كما هي
await act(async () => { accepted = await api.addReturn({ invoiceId: '', customerId: 'c2', customerName: 'عميل جديد', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 1, unitPrice: 0, total: 0 }], total: 0, date: today, notes: '', refundAmount: 0 }); });
await settle();
eq(accepted, false, 'مرتجع بلا تاريخ وبسعر صفر اتقبل');
await act(async () => { accepted = await api.addReturn({ invoiceId: '', customerId: 'c2', customerName: 'عميل جديد', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 1, unitPrice: 280, total: 280 }], total: 280, date: today, notes: '', refundAmount: 0 }); });
await settle();
eq(accepted, true, 'مرتجع بقيمة يدوية بلا تاريخ اترفض');
const manual = (db.loadAllData().returns || []).find(r => r.customerId === 'c2');
eq(Number(manual?.total), 280, 'قيمة المرتجع اليدوية المحفوظة');

// مرتجع مندوب بلا تكلفة طبقة وبلا قيمة مرفوض؛ بقيمة يدوية 90×2=180 يُحفظ
alerts.length = 0;
await act(async () => { accepted = await api.addRepresentativeReturn({ representativeId: 'rep1', representativeName: 'مندوب', items: [{ productId: 'p2', productName: 'صنف بلا طبقة', quantity: 2, unitPrice: 0 }], totalValue: 0, date: today, notes: '' }); });
await settle();
eq(accepted, false, 'مرتجع مندوب بلا قيمة اتقبل');
await act(async () => { accepted = await api.addRepresentativeReturn({ representativeId: 'rep1', representativeName: 'مندوب', items: [{ productId: 'p2', productName: 'صنف بلا طبقة', quantity: 2, unitPrice: 0, manualUnitCost: 90 }], totalValue: 180, date: today, notes: '' }); });
await settle();
eq(accepted, true, 'مرتجع مندوب بقيمة يدوية اترفض');
const repRet = (db.loadAllData().representativeReturns || [])[0];
eq(Number(repRet?.totalValue), 180, 'قيمة مرتجع المندوب اليدوية');

console.log(`guard-1.7.45-unlinked-return-price: ${checks} checks passed`);
process.exit(0);
