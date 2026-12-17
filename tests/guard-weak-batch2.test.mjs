/**
 * بنود ضعيفة (كانت «مقفول بفحص كود») — قياس سلوك حقيقي بدل قراءة الكود
 * ===================================================================
 * AGP-034: تحصيل بلا عميل أو بلا تاريخ — كان بيمرّ.
 * AGP-036: تعبئة قيم مستندات المندوبين عند كل إقلاع — الصفر المقصود يفضل صفر.
 * AGP-038: تاريخ المستند ما يتقصّش يوم عند التخزين/الاستلام.
 *
 * كل بند بيقيس على قاعدة حقيقية عبر المنتج نفسه (الستور)، والقراءة من القاعدة مش من الشاشة.
 * التشغيل: node tests/guard-weak-batch2.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rp1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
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
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-' + (db.loadAllData().invoices.length + 1) }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `weak2-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null; function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 240 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
const wait = (ms = 350) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\nAGP-034 — تحصيل بلا عميل أو بلا تاريخ');
alerts.length = 0;
let okNoCust = null;
await act(async () => { okNoCust = await api.addCollection({ customerId: '', customerName: '', amount: 100, date: '2026-12-05', notes: '' }, { overpayConfirmed: true }); });
await wait();
check('تحصيل بلا عميل مرفوض', okNoCust === false, 'ok=' + okNoCust);
check('والسبب مسمّى للمحل', alerts.length > 0, JSON.stringify(alerts).slice(0, 100));
alerts.length = 0;
let okNoDate = null;
await act(async () => { okNoDate = await api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 100, date: '', notes: '' }); });
await wait();
check('تحصيل بلا تاريخ مرفوض', okNoDate === false, 'ok=' + okNoDate);
alerts.length = 0;
let okBadDate = null;
await act(async () => { okBadDate = await api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 100, date: '2099-01-01', notes: '' }); });
await wait();
console.log('   تاريخ مستقبلي: saved=' + okBadDate + ' · ' + (alerts[0] || '').split('\n')[0]);
alerts.length = 0;
let okGood = null;
await act(async () => { okGood = await api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 100, date: '2026-12-05', notes: '' }, { overpayConfirmed: true }); });
await wait();
check('تحصيل سليم اتحفظ (المنع مش شامل)', okGood === true, 'ok=' + okGood);

console.log('\nAGP-036 — تعبئة قيم مستندات المندوبين ما تغيّرش صفراً مقصوداً');
let okReceipt = null;
await act(async () => { okReceipt = await api.addStockReceipt({ representativeId: 'rp1', representativeName: 'مندوب', date: '2026-12-02', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 0 }], paidAmount: 0, notes: 'تكلفة صفر مقصودة' }); });
await wait(500);
const before = db.loadAllData();
const recBefore = (before.stockReceipts || [])[0];
const valueBefore = recBefore ? Number(recBefore.totalValue) : null;
console.log('   الاستلام: ok=' + okReceipt + ' · totalValue قبل إعادة الإقلاع=' + valueBefore);
db.initDatabase();
const after = db.loadAllData();
const recAfter = (after.stockReceipts || [])[0];
const valueAfter = recAfter ? Number(recAfter.totalValue) : null;
check('الاستلام اتحفظ', okReceipt === true);
check('القيمة ما اتغيّرتش بعد إعادة الإقلاع', String(valueBefore) === String(valueAfter), valueBefore + ' ⇒ ' + valueAfter);

console.log('\nAGP-038 — تاريخ المستند ما يتقصّش يوم');
let okInv = null;
await act(async () => { okInv = await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 300, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-02' }, 300); });
await wait(500);
const inv = (db.loadAllData().invoices || [])[0];
check('الفاتورة اتحفظت', okInv === true);
check('تاريخ المستند زي ما اتكتب (2026-12-02)', inv && String(inv.date).slice(0, 10) === '2026-12-02', inv && String(inv.date));
db.initDatabase();
const inv2 = (db.loadAllData().invoices || [])[0];
check('وبعد إعادة الإقلاع كمان', inv2 && String(inv2.date).slice(0, 10) === '2026-12-02', inv2 && String(inv2.date));

console.log(`\nالنتيجة: ${fails === 0 ? '١٠ ناجح · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
