/**
 * محاكاة شاملة لنظام الأرباح (حكم المالك 2026-12-20: «لا اريد اي اخطاء نهائيا
 * في حساب الارباح») — كل خطوة برقم متوقع محسوب يدويًا يقارن بناتج البرنامج:
 * شراء وFIFO بأسعار مختلفة، بيع آجل وتحصيل، مرتجع غير مرتبط ومرتبط وجزئي وكامل،
 * مصروفات، خصم، تعديل مرتجع، مرتجع مندوب، حذف فاتورة، بيع بعجز، تكلفة مجهولة،
 * فترات، وتصدير/استيراد (حفظ وتحميل). المثال الحاكم: 100/300، بيع 5، مرتجع 2 = 600.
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

const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: '', notes: '', openingBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'كالسيوم', unit: 'لتر', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], expenses: [],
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
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: () => {},
  showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `profitsys-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getProfitSummary } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getProfitSummary } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const settle = () => new Promise((r) => setTimeout(r, 300));
const data = () => db.loadAllData();
const profit = () => { const d = data(); const exp = (d.expenses || []).reduce((s, e) => s + (Number(e.amount) || 0), 0); return getProfitSummary(d.invoices || [], d.returns || [], d.products || [], exp); };
const net = (expected, msg) => eq(profit().netProfit, expected, msg);
const sale = async (qty, price, discount = 0) => {
  const total = qty * price - discount;
  await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: qty, unitPrice: price, total: qty * price }], subtotal: qty * price, discount, total, notes: '', date: today }, 0); });
  await settle();
  return (data().invoices || []).slice(-1)[0];
};
const ret = async (qty, invoiceId = '') => {
  await act(async () => { await api.addReturn({ invoiceId, customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: qty, unitPrice: 300, total: qty * 300 }], total: qty * 300, date: today, notes: '', refundAmount: 0 }); });
  await settle();
  return (data().returns || []).slice(-1)[0];
};

// شراء 10×100 من مندوب
await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب', date: today, notes: '', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 10, unitCost: 100, total: 1000 }], total: 1000 }); });
await settle(); net(0, 'بعد الشراء');

// بيع آجل 5×300 ⇒ 1000، وتحصيله لا يغيّر الربح
const invA = await sale(5, 300); net(1000, 'بيع 5×300');
await act(async () => { await api.addCollection({ customerId: 'c1', customerName: 'عميل', invoiceId: invA.id, amount: 1500, date: today, notes: '', method: 'cash' }); });
await settle(); net(1000, 'بعد التحصيل');

// المثال الحاكم: مرتجع 2 غير مرتبط ⇒ 600، تكلفة مرتجعات 200
const retUnlinked = await ret(2); net(600, 'مرتجع 2 غير مرتبط');
eq(profit().returnsCost, 200, 'تكلفة المرتجعات');
eq(profit().unknownCostLines, 0, 'مجهول بعد مرتجع له بيع مسجل');

// مرتجع مرتبط 1 ⇒ 400
await ret(1, invA.id); net(400, 'مرتجع مرتبط 1');

// مصروف 50 ⇒ 350
await act(async () => { await api.addExpense({ category: 'نقل', amount: 50, date: today, notes: '' }); });
await settle(); net(350, 'بعد مصروف 50');
eq(profit().expenses, 50, 'بند المصروفات');

// شراء ثانٍ 10×200؛ المخزون 8×100 + 10×200. بيع 10×300: تكلفة FIFO ‏1200 وربح 1800 ⇒ 2150
await act(async () => { await api.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب', date: today, notes: '', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 10, unitCost: 200, total: 2000 }], total: 2000 }); });
await settle(); net(350, 'بعد شراء ثانٍ');
await sale(10, 300); net(2150, 'بيع عبر طبقتين FIFO');

// بيع بخصم: 2×300 − خصم 100 = 500، تكلفة 2×200=400، ربح 100 ⇒ 2250
await sale(2, 300, 100); const invC = (data().invoices || []).find((i) => i.total === 500); net(2250, 'بيع بخصم');

// تعديل مرتجع سابق فوق مرتجع لاحق لنفس الصنف يُرفض (لا رقم غلط) والربح ثابت
let editOk = true;
await act(async () => { editOk = await api.updateReturn(retUnlinked.id, { invoiceId: '', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 3, unitPrice: 300, total: 900 }], total: 900, date: today, notes: '', refundAmount: 0 }); });
await settle();
eq(editOk, false, 'تعديل سابق فوق لاحق اتقبل');
net(2250, 'الربح ثابت بعد رفض التعديل المزاحم');

// مرتجع مندوب 2 من طبقة 200 ⇒ قيمة 400، الربح لا يتغير، المخزون ينقص
await act(async () => { await api.addRepresentativeReturn({ representativeId: 'r1', representativeName: 'مندوب', date: today, notes: '', items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 2, unitPrice: 200 }], totalValue: 400 }); });
await settle(); net(2250, 'بعد مرتجع مندوب');
eq((data().representativeReturns || []).slice(-1)[0].totalValue, 400, 'قيمة مرتجع المندوب بسعر الطبقة');

// حذف فاتورة الخصم ⇒ 2150
await act(async () => { await api.deleteInvoice(invC.id); });
await settle(); net(2150, 'بعد حذف فاتورة الخصم');

// بيع بعجز: المخزون 6×200 (حذف فاتورة الخصم رجّع 2). بيع 10×300:
// 1.7.49 (A1): الجزء المعروف 6×(300-200)=600 يدخل المؤكد، والجزء
// التقديري 4 وحده خارج المؤكد ومسمّى ⇒ 2150+600=2750 (كان السطر كله برّه).
await sale(10, 300);
const pDef = profit();
net(2750, 'بيع بعجز: المعروف داخل المؤكد والتقديري برّه');
ok(pDef.estimatedCostLines >= 1, 'سطر العجز التقديري مسمّى');

// تكلفة مجهولة (وحدة): فاتورة بلا costAtSale لا تدخل المؤكد وتُسمّى
const unknownSummary = getProfitSummary(
  [{ id: 'x1', customerId: 'c1', total: 900, discount: 0, date: today, items: [{ productId: 'p1', productName: 'كالسيوم', quantity: 3, unitPrice: 300, total: 900, costUnknown: true }] }],
  [], data().products, 0
);
eq(unknownSummary.netProfit, 0, 'مبيعات مجهولة التكلفة خارج المؤكد');
eq(unknownSummary.unknownCostLines, 1, 'المجهول معدود ومسمّى');

// فترات: فلترة بتاريخ اليوم تعطي نفس الرقم، وفترة فارغة صفر
const d = data();
const exp = (d.expenses || []).reduce((s, e) => s + (Number(e.amount) || 0), 0);
eq(getProfitSummary((d.invoices || []).filter((i) => String(i.date).slice(0, 10) === today), (d.returns || []).filter((r) => String(r.date).slice(0, 10) === today), d.products, exp).netProfit, 2750, 'فترة اليوم');
eq(getProfitSummary([], [], d.products, 0).netProfit, 0, 'فترة فارغة');

// تصدير/استيراد: إعادة قراءة البيانات المحفوظة تعطي نفس الربح
eq(getProfitSummary(data().invoices, data().returns, data().products, exp).netProfit, 2750, 'إعادة قراءة البيانات');

// مرتجع كامل لباقي فاتورة A (باع 5 ورجع 3، باقي 2) ⇒ ربح A صفر، الإجمالي ينقص 400
await ret(2, invA.id); net(2350, 'مرتجع كامل لباقي الفاتورة الأولى');

console.log(`guard-1.7.45-profit-system: ${checks} checks passed`);
process.exit(0);
