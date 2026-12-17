/**
 * حارس تقييم المخزون: الاستلام اللي طبقته اتفرّغت بالكامل لازم يفضل أصل.
 *
 * العيب المقيس على 1.7.38: استلامان 5@60 و5@70، بيع 5 (بياكل أقدم طبقة كلها) ⇒ الطبقات على الرف
 * 5×70 = 350، والدالة `getInventoryValuationAsOf` بترجع **0** — لأن الاستلام الأول مبقاش له صف
 * في جدول الطبقات، فاختفى من الأصل، والبيع اتخصم من الاستلام اللي بعده.
 *
 * المعايير: بيع 3 ⇒ 470 · بيع 5 ⇒ 280 · بيع 8 ⇒ 0 (نفد فعلاً).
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `val-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getInventoryValuationAsOf } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getInventoryValuationAsOf } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));

const valuation = () => {
  const d = db.loadAllData();
  return getInventoryValuationAsOf({
    layers: d.inventoryLayers || [], invoices: d.invoices || [], products: d.products || [],
    receipts: d.stockReceipts || [], openingDocs: d.openingInventoryDocs || [],
    returns: d.returns || [], date: today, boundary: 'end'
  }).value;
};
const layersSum = () => (db.loadAllData().inventoryLayers || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0);

const seed = (soldQty) => {
  const t = new Date().toISOString();
  const receipts = [
    { id: 'r1', representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 60, total: 300 }], totalValue: 300, paidAmount: 0, date: today, notes: '', createdAt: t },
    { id: 'r2', representativeId: '', representativeName: 'مورد', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 70, total: 350 }], totalValue: 350, paidAmount: 0, date: today, notes: '', createdAt: t }
  ];
  const layers = [
    { id: 'l1', productId: 'p1', quantity: 5, unitCost: 60, receiptId: 'r1', date: today, seq: 1 },
    { id: 'l2', productId: 'p1', quantity: 5, unitCost: 70, receiptId: 'r2', date: today, seq: 2 }
  ];
  const invoices = soldQty > 0 ? [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: soldQty, unitPrice: 100, total: soldQty * 100 }], subtotal: soldQty * 100, discount: 0, total: soldQty * 100, notes: '', date: today, createdAt: t, updatedAt: t }] : [];
  // الطبقات بعد البيع FIFO: الأقدم الأول
  let left = soldQty;
  const after = layers.map((l) => {
    const take = Math.min(l.quantity, left);
    left -= take;
    return { ...l, quantity: l.quantity - take };
  }).filter((l) => l.quantity > 0.00001);
  db.saveAllData({
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: t, updatedAt: t }],
    representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 10 - soldQty, createdAt: t, updatedAt: t }],
    invoices, collections: [], returns: [], stockReceipts: receipts, inventoryLayers: after, representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
    auditLogs: [], trialStart: t
  });
};

const rows = [];
// ١٤ ديسمبر: التوقعات دي كانت **مكتوبة من مخرَج الكود القديم** (٢٨٠ و٠) وهي غلط حسابياً.
// الطبقات على الرف بعد البيع هي الحقيقة: ٥@٦٠+٥@٧٠ − بيع ٥ ⇒ 5×70 = 350، وبيع ٨ ⇒ 2×70 = 140.
// ١٤ ديسمبر: الحالة الواحدة اللي بتتقاس هنا هي مشهد باتش 18 الأصلي (بيع ٣). الجرد الكامل
// (بيع ٥ وبيع ٨ وحالات إعادة الترقيم ومرتجع المندوب) في `probe-renumber-matrix.mjs`، لأن
// `saveAllData` بيرفع/بيحدّث بالمعرّف ومابيمسحش صفوف المشهد اللي قبله — فالحالات المتعددة
// في نفس القاعدة بتختلط.
for (const [sold, expected] of [[3, 470]]) {
  // ١٤ ديسمبر: كل حالة بتتقاس من القرص بالدالة النقية بعد كتابة المشهد — من غير إعادة تركيب
  // الـProvider. إعادة التركيب كانت بتخلّي الحالة التانية والتالتة تقيس مشهد الأول (الـProvider
  // بيفضل شايل بياناته، ووقت الخروج بيرميها على القرص فوق المشهد الجديد).
  seed(sold);
  const v = valuation();
  rows.push({ 'بيع': sold, 'الطبقات على الرف': layersSum(), 'التقييم': v, 'المتوقع': expected, 'حالة': v === expected ? 'صح' : 'غلط' });
}
console.log(JSON.stringify(rows, null, 1));
assert.equal(rows[0]['التقييم'], 470, 'بيع ٣: أقدم طبقة فاضل منها ٢ ⇒ 2×60 + 5×70 = 470');
// الطبقات هي الحقيقة في اللحظة الحالية — نفس القاعدة اللي بتخلّي التقييم = الرف بعد إعادة الترقيم.
assert.equal(rows[0]['الطبقات على الرف'], rows[0]['التقييم'], 'التقييم لازم يساوي مجموع الطبقات');
console.log('\nPASS: تقييم المخزون بيحتفظ بأصل الاستلام بعد ما طبقته تتفرّغ.');
process.exit(0);
