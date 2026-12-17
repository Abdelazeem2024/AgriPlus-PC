/**
 * تدقيق مستقل — بوابة الكتابة/توكن الطلب على 1.7.38 (النسخة اللي هتركب عند المالك).
 *
 * ١) نفس التوكن على نفس الحفظة مرتين ⇒ كتابة واحدة (الفاتورة مرة، المخزون يتحرك مرة).
 * ٢) توكنين مختلفين على نفس الحفظة ⇒ النداء التاني بيحصل فعلاً (المنع مش عام على كل الحفظ).
 * ٣) `deleteReturn` مرتين ⇒ **مفيش حذف**: قرار المالك ١٣ ديسمبر إن المرتجع ما بيتمسحش،
 *    والتصفير مش متاح. القياس: الصف باقٍ بكميته، المخزون ما اتحركش، ومفيش حركة إلغاء ولا
 *    سطر تدقيق حذف، والرفض بيسمّي القاعدة والبديل (تعديل المرتجع).
 *
 * القياس من ملف القاعدة على القرص.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const alerts = [];
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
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
const SLOW = 60;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { await new Promise((r) => setTimeout(r, SLOW)); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => { alerts.push(String(m)); }, showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `gate-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { newWriteRequest, withWriteRequest } from ${JSON.stringify(path.join(ROOT, 'src/lib/writeRequest.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, newWriteRequest, withWriteRequest } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

const line = (qty, price) => [{ productId: 'p1', productName: 'مانكوزيب', quantity: qty, unitPrice: price, total: qty * price }];
const invoice = () => ({ customerId: 'c1', customerName: 'عميل', items: line(5, 200), subtotal: 1000, discount: 0, total: 1000, notes: '', date: today });
const disk = () => {
  const d = db.loadAllData();
  return {
    invoices: (d.invoices || []).length,
    stock: Number((d.products || []).find((p) => p.id === 'p1')?.currentStock ?? 0),
    returns: (d.returns || []).length,
    // قرار المالك ١٣ ديسمبر: المرتجع ما بيتمسحش — فالمقاس هو إن محاولة الحذف ما بتسيبش أثر.
    cancelMovements: (d.stockMovements || []).filter((m) => String(m.notes || '').includes('حذف مرتجع') || String(m.notes || '').includes('إلغاء مرتجع')).length,
    cancelAudit: (d.auditLogs || []).filter((a) => ['cancel_return', 'delete_return', 'delete'].includes(String(a.action)) && String(a.entity || '') === 'return').length,
    returnNotes: (d.returns || []).map((r) => String(r.notes || ''))
  };
};

// ١) نفس التوكن، نداءين في نفس اللحظة
const t1 = newWriteRequest();
let a1, a2;
await act(async () => {
  a1 = withWriteRequest(t1, () => api.addInvoice(invoice(), 0));
  a2 = withWriteRequest(t1, () => api.addInvoice(invoice(), 0));
  await Promise.all([a1, a2]);
});
await new Promise((r) => setTimeout(r, 400));
const sameToken = disk();

// ٢) توكنين مختلفين، نداءين متتاليين — لازم يتحفظوا الاتنين
const t2 = newWriteRequest(); const t3 = newWriteRequest();
await act(async () => { await withWriteRequest(t2, () => api.addInvoice(invoice(), 0)); });
await new Promise((r) => setTimeout(r, 250));
await act(async () => { await withWriteRequest(t3, () => api.addInvoice(invoice(), 0)); });
await new Promise((r) => setTimeout(r, 350));
const twoTokens = disk();

// ٣) حذف المرتجع مرتين — نفس القفل: الحركة والتدقيق مرة واحدة
const invId = (db.loadAllData().invoices || [])[0].id;
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400 }], total: 400, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 350));
const retId = (db.loadAllData().returns || [])[0].id;
const beforeCancel = disk();
await act(async () => {
  // توكنين مختلفين (بوابة الكتابة بتمنع نفس التوكن) — والقياس على أثر الحذف نفسه
  const t4 = newWriteRequest(); const t5 = newWriteRequest();
  const d1 = await withWriteRequest(t4, () => api.deleteReturn(retId));
  const d2 = await withWriteRequest(t5, () => api.deleteReturn(retId));
  console.log('delete results:', d1, d2);
});
await new Promise((r) => setTimeout(r, 400));
const afterCancel = disk();

const rows = {
  '١) نفس التوكن مرتين': { فواتير: sameToken.invoices, مخزون: sameToken.stock, المتوقع: 'فاتورة واحدة · مخزون 45' },
  '٢) توكنين مختلفين': { فواتير: twoTokens.invoices, مخزون: twoTokens.stock, المتوقع: '٣ فواتير · مخزون 35' },
  '٣) حذف المرتجع مرتين': { قبل: { مرتجعات: beforeCancel.returns, مخزون: beforeCancel.stock }, بعد: { مرتجع: afterCancel.returns, مخزون: afterCancel.stock, حركات_إلغاء: afterCancel.cancelMovements, سطور_تدقيق: afterCancel.cancelAudit, ملاحظات: afterCancel.returnNotes }, المتوقع: 'المرتجع باقٍ · صفر حركات إلغاء · صفر سطور حذف' }
};
console.log(JSON.stringify(rows, null, 1));

assert.equal(sameToken.invoices, 1, 'نفس التوكن لازم يكتب فاتورة واحدة');
assert.equal(sameToken.stock, 45, 'المخزون يتحرك مرة واحدة (50−5)');
assert.equal(twoTokens.invoices, 3, 'توكنين مختلفين = كتابتين حقيقيتين');
assert.equal(twoTokens.stock, 35, 'المخزون اتحرك مرتين إضافيتين (45−5−5)');
// قرار المالك ١٣ ديسمبر: المرتجع ما بيتمسحش. الحارس القديم كان بيتوقع الحذف، وكان هيعدّي
// لو المنتج رجع للحذف — يعني بيحرس عكس القرار.
assert.equal(afterCancel.returns, 1, 'المرتجع اتمسح — قرار المالك إنه ما بيتمسحش: ' + afterCancel.returns);
assert.equal(afterCancel.stock, beforeCancel.stock, 'المخزون اتحرك على محاولة حذف مرفوضة: ' + beforeCancel.stock + ' ⇒ ' + afterCancel.stock);
assert.equal(afterCancel.cancelMovements, 0, 'حركة مخزون اتحركت لمحاولة حذف مرفوضة: ' + afterCancel.cancelMovements);
assert.equal(afterCancel.cancelAudit, 0, 'سطر تدقيق حذف اتكتب لمحاولة مرفوضة: ' + afterCancel.cancelAudit);
assert.equal(JSON.stringify(afterCancel.returnNotes), JSON.stringify(beforeCancel.returnNotes), 'ملاحظات المرتجع اتغيّرت');
assert.ok(/ما بيتمسحش/.test(alerts.join(' ')), 'الرفض ما سمّاش قاعدة «ما بيتمسحش»: ' + JSON.stringify(alerts.slice(-2)));
assert.ok(/تعديل المرتجع/.test(alerts.join(' ')), 'الرفض ما وجّهش للبديل المتاح: ' + JSON.stringify(alerts.slice(-2)));
console.log('\nPASS: بوابة الكتابة — نفس التوكن ما بيكتبش مرتين، والتوكنين المختلفين بيكتبوا، وحذف المرتجع مرفوض والصف باقٍ.');
process.exit(0);
