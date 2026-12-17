// قرار المالك (١١/١٢): بيع ١٠ ومخزون ٣ ⇒ الفاتورة تتحفظ، والمخزون **على القرص** يبقى -٧.
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot, finalAssert } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

let JSDOM;
try { ({ JSDOM } = await import('jsdom')); } catch (e) { finalAssert('OVS-jsdom', 'الحارس اشتغّل (jsdom متاحة) — من غيره ما فيش قياس', false); console.error('✗ jsdom مش مثبّتة: شغّل npm install (devDependencies).'); process.exit(1); }

const b = boot();
const db = b.load('db.cjs');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
db.initDatabase();

const now = new Date().toISOString();
const data = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 10, salePrice: 20, minStock: 0, currentStock: 3, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
};
db.saveAllData(data);
assert.equal(db.loadAllData().products[0].currentStock, 3, 'الإعداد الأولي غلط');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
// ١٣ ديسمبر (١.٧.٣٨): باتش ١٢ ضاف سؤال قبل تعديل فاتورة بيرفع دين العميل،
// و jsdom ما بتنفّذش `confirm` (بترجع undefined = رفض)، فالتعديل كان بيترفض هنا.
// السؤال سلوك مطلوب، فبنسجّله وبنوافق عليه بدل ما نتخطّاه — والتأكيد تحت بيتأكد إنه اتسأل فعلاً.
const confirmCalls = [];
window.confirm = (msg) => { confirmCalls.push(String(msg)); return true; };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: data.license }),
  dbNextInvoiceNumber: async () => ({ success: true, number: '900' })
};
const out = path.join(ROOT, 'node_modules', '.tmp', `oversell-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

let api = null;
function Probe() { api = useApp(); return null; }
async function mount() {
  api = null;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe, null))); });
  for (let i = 0; i < 40 && !api; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  assert.ok(api, 'المزوّد ما اتركّبش');
  return root;
}
await mount();

const ok = await act(async () => api.addInvoice({
  customerId: 'c1', customerName: 'عميل', date: now.slice(0, 10),
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 20, total: 200, unitCost: 10 }],
  subtotal: 200, discount: 0, total: 200, paidAmount: 200, notes: ''
}));
assert.equal(ok, true, 'الفاتورة اترفضت — البيع الزيادة المفروض مسموح');

// القياس من **القرص نفسه**: ملف agri-plus.db يُقرأ بـ node:sqlite مباشرة، مش عبر loadAllData.
const { DatabaseSync } = await import('node:sqlite');
const DB_FILE = path.join(b.userData, 'data', 'agri-plus.db');
assert.ok(fs.existsSync(DB_FILE), 'ملف القاعدة مش موجود: ' + DB_FILE);
const diskStock = (pid) => {
  const d = new DatabaseSync(DB_FILE);
  try {
    const r = d.prepare('SELECT current_stock FROM products WHERE id = ?').get(pid);
    return r ? Number(r.current_stock) : null;
  } finally { d.close(); }
};
const diskCount = (table) => {
  const d = new DatabaseSync(DB_FILE);
  try { return Number(d.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n); } finally { d.close(); }
};
const stockOnDisk = diskStock('p1');
assert.equal(stockOnDisk, -7, 'المخزون في agri-plus.db مش -٧: ' + stockOnDisk);
assert.equal(diskCount('invoices'), 1, 'الفاتورة ما اتكتبتش في agri-plus.db');

// الحالة النضيفة: بيع ٣ من ١٠ ⇒ ٧ (السياسة ما غيّرتش السلوك الطبيعي).
// تركيب جديد على قاعدة نضيفة (١٠ في المخزون) — عشان الحالة القديمة ما تتسرّبش.
const data2 = db.loadAllData();
data2.products[0].currentStock = 10;
data2.invoices = [];
db.saveAllData(data2);
await mount();
const ok2 = await act(async () => api.addInvoice({
  customerId: 'c1', customerName: 'عميل', date: now.slice(0, 10),
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 3, unitPrice: 20, total: 60, unitCost: 10 }],
  subtotal: 60, discount: 0, total: 60, paidAmount: 60, notes: ''
}));
assert.equal(ok2, true, 'البيع العادي اترفض');
assert.equal(diskStock('p1'), 7, 'المخزون في agri-plus.db مش ٧ بعد بيع ٣ من ١٠');

// التحذير بيسمّي المتاح/المطلوب/الفرق.
const gateOut = path.join(ROOT, 'node_modules', '.tmp', `short-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/stockShortage.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: gateOut, logLevel: 'silent' });
const { stockShortages, stockShortageWarning } = await import(gateOut);
try { fs.unlinkSync(gateOut); } catch { /* ignore */ }
const shortages = stockShortages([{ productId: 'p1', quantity: 10 }], [{ id: 'p1', name: 'مانكوزيب', currentStock: 3 }]);
const warn = stockShortageWarning(shortages);
assert.match(String(warn), /المتاح 3/, 'التحذير مش بيسمّي المتاح');
assert.match(String(warn), /المطلوب 10/, 'التحذير مش بيسمّي المطلوب');
assert.match(String(warn), /الفرق 7/, 'التحذير مش بيسمّي الفرق');
assert.equal(stockShortageWarning(stockShortages([{ productId: 'p1', quantity: 2 }], [{ id: 'p1', name: 'x', currentStock: 3 }])), null, 'تحذير على بيع عادي');

// الانحراف: النقص المسجَّل يفسّر الرصيد السالب ⇒ صفر انحراف. وبدون تسجيل ⇒ انحراف ظاهر.
const accOut = path.join(ROOT, 'node_modules', '.tmp', `drift-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: accOut, logLevel: 'silent' });
const acc = await import(accOut);
try { fs.unlinkSync(accOut); } catch { /* ignore */ }

const afterOversell = db.loadAllData();
const savedInvoice = (afterOversell.invoices || []).find((i) => (i.items || []).some((it) => Number(it.quantity) === 10));
assert.ok(savedInvoice, 'فاتورة العشرة مش موجودة على القرص');
const recorded = (savedInvoice.items || []).reduce((sum, it) => sum + (Number(it.stockShortfall) || 0), 0);
// مفيش طبقات في التجهيز، فالنقص = الكمية المطلوبة كلها (١٠).
assert.equal(recorded, 10, 'النقص المسجَّل مش ١٠: ' + recorded);

const negativeProduct = { id: 'p1', name: 'مانكوزيب', currentStock: -7 };
const explainedMap = new Map([['p1', recorded]]);
const explainedDrift = acc.getStockLayerDrift([negativeProduct], [], { explainedShortfallByProduct: explainedMap });
assert.equal(explainedDrift.rows.length, 0, 'رصيد سالب مفسَّر طلع انحرافاً: ' + JSON.stringify(explainedDrift.rows));

const unexplainedDrift = acc.getStockLayerDrift([negativeProduct], [], {});
assert.equal(unexplainedDrift.rows.length, 1, 'رصيد سالب بلا تفسير ما طلعش انحرافاً');
assert.equal(unexplainedDrift.rows[0].difference, -7, 'الانحراف غير المفسَّر مش -٧');

// تفسير جزئي: نقص ٣ على رصيد -٧ ⇒ الباقي -٤ انحراف.
const partial = acc.getStockLayerDrift([negativeProduct], [], { explainedShortfallByProduct: new Map([['p1', 3]]) });
assert.equal(partial.rows.length, 1, 'التفسير الجزئي خبّى الانحراف كله');
assert.equal(partial.rows[0].difference, -4, 'الانحراف الجزئي مش -٤: ' + partial.rows[0].difference);

// ===== updateInvoice: نفس سياسة البيع الزيادة (رفض سابقاً) =====
// تجهيز نضيف: مخزون ٣، فاتورة واحدة ١٠ ⇒ القرص -٧، ثم تعديلها لـ ٢٠ ⇒ مسموح والقرص -٢٠.
const data3 = db.loadAllData();
data3.products[0].currentStock = 3;
data3.invoices = [];
data3.stockMovements = [];
db.saveAllData(data3);
assert.equal(diskStock('p1'), 3, 'التجهيز النضيف مش ٣ في agri-plus.db');
await mount();
const okAdd = await act(async () => api.addInvoice({
  customerId: 'c1', customerName: 'عميل', date: now.slice(0, 10),
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 20, total: 200, unitCost: 10 }],
  subtotal: 200, discount: 0, total: 200, paidAmount: 0, notes: ''
}));
assert.equal(okAdd, true, 'فاتورة الـ١٠ على ٣ اترفضت');
assert.equal(diskStock('p1'), -7, 'قبل التعديل: القرص مش -٧');
const invId = db.loadAllData().invoices[0].id;

await mount();
const okUpd = await act(async () => api.updateInvoice(invId, {
  customerId: 'c1', customerName: 'عميل', date: now.slice(0, 10),
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 20, unitPrice: 20, total: 400, unitCost: 10 }],
  subtotal: 400, discount: 0, total: 400, notes: ''
}));
assert.equal(okUpd, true, 'updateInvoice رفض تعديلاً لـ٢٠ على ٣ (رجع ' + okUpd + ') — المفروض مسموح');
assert.ok(confirmCalls.some(m => /هيزيد/.test(m)), 'تعديل بيرفع دين العميل ما سألش قبل الحفظ — السؤال ضاع');
// معيار القبول (المالك، ١١/١٢): **-١٧**.
// الحساب: القرص كان -٧ (١٠ مباعين من ٣). التعديل لـ٢٠ بيرجّع الـ١٠ القديمة (٣) ويخصم ٢٠ ⇒ ٣-٢٠ = -١٧.
// (-٢٠ غلط: معناها إن الكمية القديمة ما اترجعتش، والبيع هيتسجّل مرتين.)
assert.equal(diskStock('p1'), -17, 'بعد التعديل: المخزون في agri-plus.db مش -١٧: ' + diskStock('p1'));
const savedQty = Number(((db.loadAllData().invoices[0].items || [])[0] || {}).quantity);
assert.equal(savedQty, 20, 'كمية الفاتورة في القرص مش ٢٠: ' + savedQty);

// التحذير اللي شاشة التعديل بتعرضه: المتاح = ٣ + ١٠ (الكمية القديمة بترجع للرف) = ١٣، المطلوب ٢٠، الفرق ٧.
const editShort = stockShortages([{ productId: 'p1', quantity: 20 }], [{ id: 'p1', name: 'مانكوزيب', currentStock: 13 }]);
const editWarn = stockShortageWarning(editShort);
assert.match(String(editWarn), /المتاح 13/, 'تحذير شاشة التعديل مش بيسمّي المتاح ١٣');
assert.match(String(editWarn), /الفرق 7/, 'تحذير شاشة التعديل مش بيسمّي الفرق ٧');

console.log('\nالنتيجة: نجح (25 فحص)');
process.exit(0);
