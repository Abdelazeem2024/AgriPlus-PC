/**
 * حارس دفتر مرتجعات العميل الموحّد — عيوب المراجعة المستقلة السبعة (2026-12-20):
 * تخصيص مزدوج مرتبط بعد غير مرتبط، حذف فاتورة مصدر، إعادة تشغيل بترتيب السعر،
 * تعديل سابق فوق لاحق، خصم غير المرتبط، طبقة زائد مجهولة، سقف سعر غير المرتبط.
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
const cust = (id) => ({ id, name: 'عميل ' + id, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now });
const prod = (id, stock) => ({ id, name: 'صنف ' + id, unit: 'لتر', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: stock, createdAt: now, updatedAt: now });
const layer = (id, pid, qty, cost, seq) => ({ id, productId: pid, quantity: qty, unitCost: cost, receiptId: 'r-' + id, date: today, seq });
db.saveAllData({
  customers: ['c1','c2','c3','c4','c5'].map(cust),
  representatives: [],
  products: [prod('p1',10), prod('p2',10), prod('p3',10), prod('p4',5), prod('p5',20)],
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [layer('L1','p1',10,100,1), layer('L2a','p2',5,100,1), layer('L2b','p2',5,200,2),
    layer('L3','p3',10,100,1), layer('L4','p4',5,100,1), layer('L5a','p5',10,100,1), layer('L5b','p5',10,200,2)],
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
const out = path.join(ROOT, 'node_modules', '.tmp', `retledger-${process.pid}.mjs`);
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

const sale = async (cid, pid, qty, price, discount = 0) => {
  const beforeIds = new Set((data().invoices || []).map((i) => i.id));
  await act(async () => { await api.addInvoice({ customerId: cid, customerName: 'عميل ' + cid, items: [{ productId: pid, productName: 'صنف ' + pid, quantity: qty, unitPrice: price, total: qty * price }], subtotal: qty * price, discount, total: qty * price - discount, notes: '', date: today }, 0); });
  await settle();
  return (data().invoices || []).find((i) => i.customerId === cid && !beforeIds.has(i.id));
};
const ret = async (cid, pid, qty, price, invoiceId = '') => {
  let accepted = true;
  await act(async () => { accepted = await api.addReturn({ invoiceId, customerId: cid, customerName: 'عميل ' + cid, items: [{ productId: pid, productName: 'صنف ' + pid, quantity: qty, unitPrice: price, total: qty * price }], total: qty * price, date: today, notes: '', refundAmount: 0 }); });
  await settle();
  return { accepted, row: (data().returns || []).filter((r) => r.customerId === cid).slice(-1)[0] };
};
const custProfit = (cid) => { const d = data(); return getProfitSummary((d.invoices || []).filter((i) => i.customerId === cid), (d.returns || []).filter((r) => r.customerId === cid), d.products || [], 0); };

// 1+2+7: بيع 5×300/100، مرتجع غير مرتبط 5 ⇒ ربح 0؛ مرتبط 5 بعدها يُرفض؛
// سعر 1000 يُرفض؛ حذف الفاتورة يُرفض
const inv1 = await sale('c1', 'p1', 5, 300);
await ret('c1', 'p1', 5, 300);
eq(custProfit('c1').netProfit, 0, 'مرتجع كامل غير مرتبط');
eq((await ret('c1', 'p1', 5, 300, inv1.id)).accepted, false, 'مرتبط بعد غير مرتبط كامل اتقبل');
eq(custProfit('c1').netProfit, 0, 'تخصيص مزدوج غيّر الربح');
eq((await ret('c1', 'p1', 1, 1000)).accepted, false, 'سعر فوق سعر البيع اتقبل');
await act(async () => { await api.deleteInvoice(inv1.id); });
await settle();
ok((data().invoices || []).some((i) => i.id === inv1.id), 'فاتورة مصدر مرتجع غير مرتبط اتحذفت');
eq(custProfit('c1').netProfit, 0, 'الربح بعد محاولة حذف المصدر');

// 3: فاتورتان 5×300/100 و5×250/200، مرتجعان غير مرتبطين بترتيب السعر
await sale('c2', 'p2', 5, 300);
await sale('c2', 'p2', 5, 250);
await ret('c2', 'p2', 5, 300);
await ret('c2', 'p2', 5, 250);
eq(custProfit('c2').returnsCost, 1500, 'تكلفة مرتجعين بأسعار مختلفة');
eq(custProfit('c2').netProfit, 0, 'كل المباع رجع فالربح صفر');

// 5: خصم فاتورة 300 على بيع 5×300، مرتجع غير مرتبط 2 ⇒ قيمة 480 وربح 420
await sale('c3', 'p3', 5, 300, 300);
const r5 = await ret('c3', 'p3', 2, 300);
eq(r5.row.total, 480, 'قيمة مرتجع غير مرتبط صافية الخصم');
eq(custProfit('c3').netProfit, 420, 'ربح بعد مرتجع من فاتورة خصم');

// 6: مرتجع 8 من مبيعة 5 ⇒ الزائد طبقة مجهولة موسومة
await sale('c4', 'p4', 5, 300);
await ret('c4', 'p4', 8, 300);
const unknownLayer = (data().inventoryLayers || []).find((l) => l.productId === 'p4' && l.quantity === 3);
ok(unknownLayer && unknownLayer.costUnknown === true, 'طبقة الزائد مش موسومة مجهولة');
// 1.7.49 (A1): مرتجع 8 = 5 معروف + 3 مجهول في سطر واحد ⇒ المؤكد 0 (كان 1000 بابتلاع المعروف)
eq(custProfit('c4').netProfit, 0, 'المؤكد مع مرتجع زائد مسمّى');

// 4: تعديل مرتجع سابق فوق لاحق يُرفض
await sale('c5', 'p5', 5, 300);
await sale('c5', 'p5', 5, 300);
const first = await ret('c5', 'p5', 5, 300);
await ret('c5', 'p5', 5, 300);
let editAccepted = true;
await act(async () => { editAccepted = await api.updateReturn(first.row.id, { invoiceId: '', customerId: 'c5', customerName: 'عميل c5', items: [{ productId: 'p5', productName: 'صنف p5', quantity: 1, unitPrice: 300, total: 300 }], total: 300, date: today, notes: '', refundAmount: 0 }); });
await settle();
eq(editAccepted, false, 'تعديل سابق فوق لاحق اتقبل');
eq(custProfit('c5').returnsCost, 1000, 'تكلفة مرتجعات c5 بعد رفض التعديل');

// تعديل فاتورة لاحقة بلا مرتجع مسموح رغم مرتجع غير مرتبط سابق لنفس العميل والصنف
const inv1b = await sale('c1', 'p1', 2, 300);
let editOk2 = false;
await act(async () => { editOk2 = await api.updateInvoice(inv1b.id, { items: [{ productId: 'p1', productName: 'صنف p1', quantity: 3, unitPrice: 300, total: 900 }], subtotal: 900, total: 900, discount: 0 }); });
await settle();
eq(editOk2, true, 'تعديل فاتورة لاحقة بلا مرتجع اترفض');

console.log(`guard-1.7.45-return-ledger: ${checks} checks passed`);
process.exit(0);
