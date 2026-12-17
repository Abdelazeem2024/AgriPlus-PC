/**
 * تعديل المرتجع — قرار عبدالعظيم (١٤ ديسمبر): «إلغاء المرتجع» اتشال نهائياً، وبديله **تعديل المرتجع**.
 *
 * القياس من ملف القاعدة على القرص:
 *  بيع 10×200 (تكلفة 100) ⇒ مخزون 40 · مرتجع 4 ⇒ مخزون 44 ورصيد 1200 ·
 *  تعديل المرتجع لـ2 ⇒ المخزون 42، طبقة المرتجع 2، رصيد العميل 1600، سطر تدقيق update_return
 *  فيه «قبل/بعد»، وحركات المخزون القديمة بتتشال وتتحل محلها حركات التعديل.
 *  ومفيش مسار إلغاء في الكود ولا في الواجهة.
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
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 50, unitCost: 100, receiptId: 'rcpt1', date: '2026-01-01' }],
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
const confirms = [];
let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-1' }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m)); return confirmAnswer; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `return-edit-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp, getCustomerBalance } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');

const disk = () => {
  const d = db.loadAllData();
  const product = (d.products || []).find((p) => p.id === 'p1') || {};
  const layers = (d.inventoryLayers || []).filter((l) => String(l.productId) === 'p1');
  const retLayerQty = layers.filter((l) => String(l.receiptId || '').startsWith('ret-')).reduce((s, l) => s + Number(l.quantity || 0), 0);
  const returnMovements = (d.stockMovements || []).filter((m) => String(m.reference || '') === String((d.returns || [])[0]?.id || ''));
  const audit = (d.auditLogs || []).filter((a) => a.action === 'update_return');
  return { stock: Number(product.currentStock || 0), returns: (d.returns || []).length, retLayerQty, returnMovements: returnMovements.length, updateAudit: audit.length, auditDetails: audit.map((a) => String(a.details || '')), returnsTotal: (d.returns || []).map((r) => Number(r.total || 0)) };
};

// بيع 10×200 ثم مرتجع 4
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 200, total: 2000 }], subtotal: 2000, discount: 0, total: 2000, notes: '', date: today }, 0); });
await new Promise((r) => setTimeout(r, 200));
const invId = (db.loadAllData().invoices || [])[0].id;
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 4, unitPrice: 200, total: 800 }], total: 800, refundAmount: 0, notes: '', date: today }); });
await new Promise((r) => setTimeout(r, 250));
const afterReturn = disk();
const balanceAfterReturn = getCustomerBalance({ id: 'c1', openingBalance: 0 }, db.loadAllData());
const retId = (db.loadAllData().returns || [])[0].id;

// تعديل المرتجع: 4 ← 2
const ok = await act(async () => await api.updateReturn(retId, { customerId: 'c1', customerName: 'عميل', invoiceId: invId, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 200, total: 400 }], total: 400, refundAmount: 0, notes: 'اتعدّل: العميل رجّع 2 مش 4', date: today }));
await new Promise((r) => setTimeout(r, 300));
const afterEdit = disk();
const balanceAfterEdit = getCustomerBalance({ id: 'c1', openingBalance: 0 }, db.loadAllData());

console.log(JSON.stringify({
  'بعد المرتجع': afterReturn,
  'بعد التعديل': afterEdit,
  'رصيد العميل': { 'قبل التعديل': balanceAfterReturn, 'بعد التعديل': balanceAfterEdit },
  'نتيجة التعديل': ok
}, null, 1));

assert.equal(ok, true, 'التعديل رجع true');
assert.equal(afterReturn.stock, 44, 'المخزون 50 − بيع 10 + مرتجع 4 = 44');
assert.equal(afterEdit.returns, 1, 'نفس صف المرتجع — مفيش صف جديد');
assert.equal(afterEdit.stock, 42, 'بعد التعديل لـ2: 50 − بيع 10 + مرتجع 2 = 42 (أثر القديم اتسحب والجديد اتطبق)');
// PC-065 (قرار ١٤ ديسمبر): المرتجع بيرجع للطبقة الأصلية اللي اتستهلكت منها — مفيش طبقة «ret-»
// جديدة لما الطبقة الأصلية موجودة. الحارس بيقيس **إجمالي الطبقات = المخزون** (مش وجود طبقة المرتجع).
const layersTotal = (d) => (d.inventoryLayers || []).filter((l) => String(l.productId) === 'p1').reduce((s, l) => s + Number(l.quantity || 0), 0);
assert.equal(layersTotal(db.loadAllData()), 42, 'إجمالي الطبقات = 42 بعد تعديل المرتجع لـ2 (الزيادة اتسحبت من الطبقة الأصلية)');
assert.equal(afterReturn.returnsTotal[0], 800, 'قيمة المرتجع قبل التعديل 800');
assert.equal(afterEdit.returnsTotal[0], 400, 'قيمة المرتجع بعد التعديل 400');
assert.equal(balanceAfterReturn, 1200, 'رصيد العميل 2000 − 800 = 1200');
assert.equal(balanceAfterEdit, 1600, 'بعد التعديل 2000 − 400 = 1600');
assert.equal(afterEdit.updateAudit, 1, 'سطر تدقيق واحد للتعديل');
assert.ok(afterEdit.auditDetails[0].includes('قبل:') && afterEdit.auditDetails[0].includes('بعد:'), 'سطر التدقيق فيه قبل/بعد');
assert.ok(afterEdit.auditDetails[0].includes('2') && afterEdit.auditDetails[0].includes('4'), 'القيم القديمة والجديدة مكتوبة');
assert.equal(afterEdit.returnMovements, 1, 'حركة مخزون واحدة للمرتجع بعد التعديل (القديمة اتشالت)');

// مفيش مسار إلغاء في الكود ولا في الواجهة
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const ctx = stripComments(fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8'));
const page = stripComments(fs.readFileSync(path.join(ROOT, 'src/pages/CustomerReturns.tsx'), 'utf8'));
assert.ok(!/cancelReturn/.test(ctx), 'AppContext مفيش فيه cancelReturn');
assert.ok(!/cancelReturn/.test(page), 'صفحة المرتجعات مفيش فيها cancelReturn');
assert.ok(/updateReturn/.test(page) && /تعديل المرتجع/.test(page), 'الصفحة بتعرض تعديل المرتجع');
assert.ok(!/إلغاء المرتجع/.test(page), 'مفيش زر «إلغاء المرتجع» في الصفحة');
console.log('\nPASS: تعديل المرتجع — المخزون والطبقة والرصيد بيتحركوا بالفرق، والتدقيق فيه قبل/بعد، ومسار الإلغاء اتشال.');
process.exit(0);
