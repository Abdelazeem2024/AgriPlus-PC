/**
 * AGP-168 (قرار المالك ١٦ ديسمبر): **المستند المُرحَّل ما يتعدّلش.**
 * ==============================================================
 * العيب المقاس: إنشاء مرتجع كان بيعدّل `consumedLayers` بتاع سطر الفاتورة الأصلية في القاعدة
 * (٣ لـ٢)، لأن الكود كان بيشتغل على مرجع مباشر لأجزاء طبقات الفاتورة وينقّص منه.
 * الأثر: مستند البيع بيتغيّر بمستند تاني، وتكلفة الفاتورة المحسوبة من سطورها بتقل وربحها بيزيد.
 *
 * القاعدة دلوقتي:
 *  ١) سطر الفاتورة للقراءة بس بعد الترحيل — مفيش كتابة عليه من أي مسار مرتجع.
 *  ٢) «المُرتد فعلاً» بيتجمّع من صفوف المرتجعات، والمجموع ما يتجاوزش المستهلك لكل طبقة.
 *  ٣) الطبقات والمخزون بيتحدّثوا زي ما هما (الرقم على مستوى المحل لازم يفضل صح).
 *
 * الحارس بيمشي مسار المنتج الحقيقي: `addInvoice` ثم `addReturn` من الستور، ويقارن القاعدة قبل/بعد.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [{ id: 'rc1::2026-12-01::100', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'rc1', date: '2026-12-01' }],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `agp168-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const invoiceRow = () => (db.loadAllData().invoices || [])[0];
const snapshot = (inv) => JSON.stringify({ items: inv.items, total: inv.total, subtotal: inv.subtotal, discount: inv.discount });
const layerView = () => (db.loadAllData().inventoryLayers || []).filter((l) => l.productId === 'p1')
  .map((l) => ({ cost: Number(l.unitCost), qty: Number(l.quantity) })).sort((x, y) => x.cost - y.cost);
const mkReturn = (qty) => api.addReturn({
  customerId: 'c1', customerName: 'عميل', invoiceId: invoiceRow().id,
  items: [{ productId: 'p1', productName: 'صنف', quantity: qty, unitPrice: 200, total: qty * 200 }],
  total: qty * 200, refundAmount: 0, notes: '', date: '2026-12-06'
});

await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 3, unitPrice: 200, total: 600 }], subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-05' }, 0); });
await new Promise((r) => setTimeout(r, 350));
const before = snapshot(invoiceRow());
const beforeParts = JSON.stringify(invoiceRow().items[0].consumedLayers || null);
console.log('      الفاتورة قبل: ' + beforeParts);

// ١) مرتجع ١ ⇒ سطر الفاتورة زي ما هو بالحرف
let ok1 = null;
await act(async () => { ok1 = await mkReturn(1); });
await new Promise((r) => setTimeout(r, 400));
eq('١) مرتجع ١ اتحفظ', ok1, true);
eq('٢) سطر الفاتورة ما اتغيّرش بالحرف', snapshot(invoiceRow()) === before, true);
eq('٣) consumedLayers زي ما هو (٣ وحدات)', JSON.stringify(invoiceRow().items[0].consumedLayers || null), beforeParts);
const ret1 = (db.loadAllData().returns || [])[0];
eq('٤) ربح/تكلفة المرتجع متسجلين في صف المرتجع', Number(ret1.items[0].costAtSale || 0), 100);

// ٢) مرتجع تاني ١ ⇒ يتقبل، والمجموع ٢ ≤ ٣
let ok2 = null;
await act(async () => { ok2 = await mkReturn(1); });
await new Promise((r) => setTimeout(r, 400));
eq('٥) مرتجع تاني ١ اتحفظ', ok2, true);
eq('٦) المجموع المُرتد ٢', (db.loadAllData().returns || []).reduce((s, r) => s + Number(r.items[0].quantity || 0), 0), 2);
eq('٧) سطر الفاتورة لسه ما اتغيّرش بعد المرتجع التاني', snapshot(invoiceRow()) === before, true);

// ٣) مرتجع تالت ٢ ⇒ المجموع ٤ > ٣ ⇒ مرفوض
alerts.length = 0;
let ok3 = null;
await act(async () => { ok3 = await mkReturn(2); });
await new Promise((r) => setTimeout(r, 350));
eq('٨) مرتجع يخلّي المجموع ٤ مرفوض', ok3, false);
eq('٩) لسه مرتجعين بس', (db.loadAllData().returns || []).length, 2);
assert.ok(/المتاح للإرجاع/.test(alerts.join(' ')), 'الرفض مش مسمّى: ' + alerts.join(' | '));

// ٤) الطبقات والمخزون صح: ١٠ − ٣ + ٢ = ٩
const lv = layerView();
console.log('      الطبقات: ' + JSON.stringify(lv) + ' · المخزون: ' + (db.loadAllData().products || [])[0].currentStock);
eq('١٠) إجمالي الطبقات ٩', lv.reduce((s, l) => s + l.qty, 0), 9);
eq('١١) كلها على تكلفة ١٠٠ (الطبقة الأصلية)', lv.every((l) => l.cost === 100), true);
eq('١٢) المخزون ٩', Number((db.loadAllData().products || [])[0].currentStock), 9);

console.log(`\nالنتيجة: ${pass}/${pass + fail} ناجحة`);
process.exit(fail ? 1 : 0);
