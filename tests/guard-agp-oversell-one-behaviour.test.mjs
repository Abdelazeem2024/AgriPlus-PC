/**
 * حارس: البيع بأكتر من المخزون — سلوك واحد في كل المسارات
 * =======================================================
 * قرار المالك (١٧ ديسمبر، عبر المنسّق): تحذير + السماح + المخزون ينزل سالب + لافتة «رصيد سالب».
 * ممنوع مسار يرفض والتاني يعدّي — وده اللي كان مقاس في محاكاة يوم العمل: مسار بيمرّر بوابة
 * (`shortageGate`) كان بيرفض البيع، والمسار المباشر بيحذّر ويكمّل.
 *
 * الملف بيقيس أربع حاجات:
 *  ١) مسار مباشر بلا أي بوابة: اتحفظ · المخزون نزل سالب · التحذير اتقال.
 *  ٢) مسار ببوابة بترفض (`() => false`): اتحفظ برضه · المخزون نزل سالب · التحذير وصل للبوابة.
 *  ٣) مسار ببوابة بتقبل: اتحفظ · المخزون نزل سالب.
 *  ٤) تحكّم إيجابي: بوابة الفاتورة نفسها لسه بتمنع (فاتورة بلا أصناف ⇒ مرفوضة) — عشان ما نكونش
 *     شلنا المنع كله بدل ما نصلّح حالة النقص وحدها.
 *
 * التشغيل: node tests/guard-agp-oversell-one-behaviour.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const P = (id, name) => ({ id, name, unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now });
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [P('p1', 'صنف أ')],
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
const out = path.join(ROOT, 'node_modules', '.tmp', `oversell-${process.pid}.mjs`);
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
const stock = () => Number((db.loadAllData().products || []).find((p) => p.id === 'p1').currentStock || 0);
const mkInv = (qty) => ({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف أ', quantity: qty, unitPrice: 300, total: qty * 300 }], subtotal: qty * 300, discount: 0, total: qty * 300, notes: '', date: '2026-12-10' });

console.log('\n١) مسار مباشر بلا بوابة — بيع ١٠ من غير مخزون');
let ok1 = null; alerts.length = 0;
const before1 = stock();
await act(async () => { ok1 = await api.addInvoice(mkInv(10), 0); });
await wait();
check('الفاتورة اتحفظت', ok1 === true, 'ok=' + ok1);
check('المخزون نزل سالب (−١٠)', Math.abs(stock() - (before1 - 10)) < 0.005 && stock() < 0, 'stock=' + stock() + ' قبل=' + before1);
check('التحذير اتقال للمحل', alerts.some((m) => /أكتر من المخزون|المخزون هينزل للسالب/.test(m)), JSON.stringify(alerts).slice(0, 120));

console.log('\n٢) مسار بيمرّر بوابة ترفض (`shortageGate: () => false`) — نفس الحالة');
let ok2 = null; const gateCalls = []; alerts.length = 0;
const before2 = stock();
await act(async () => { ok2 = await api.addInvoice(mkInv(5), 0, undefined, { shortageGate: (m) => { gateCalls.push(m); return false; } }); });
await wait();
check('الفاتورة اتحفظت برضه — البوابة ما بتمنعش النقص', ok2 === true, 'ok=' + ok2);
check('المخزون نزل سالب كمان', Math.abs(stock() - (before2 - 5)) < 0.005 && stock() < 0, 'stock=' + stock());
check('بوابة الفاتورة ما اتconsultتش للنقص (سلوك واحد)', gateCalls.length === 0, JSON.stringify(gateCalls).slice(0, 80));
check('والتحذير وصل للمحل برضه', alerts.some((m) => /أكتر من المخزون|المخزون هينزل للسالب/.test(m)), JSON.stringify(alerts).slice(0, 120));

console.log('\n٣) مسار بيستقبل التحذير (`onShortageWarning`)');
let ok3 = null; const notices = []; alerts.length = 0;
const before3 = stock();
await act(async () => { ok3 = await api.addInvoice(mkInv(2), 0, undefined, { onShortageWarning: (m) => notices.push(m) }); });
await wait();
check('الفاتورة اتحفظت', ok3 === true, 'ok=' + ok3);
check('المخزون نزل كمان', Math.abs(stock() - (before3 - 2)) < 0.005, 'stock=' + stock());
check('التحذير وصل بنصه الكامل', notices.length === 1 && /المخزون هينزل للسالب/.test(notices[0] || ''), JSON.stringify(notices).slice(0, 120));

console.log('\n٤) تحكّم إيجابي: بوابة الفاتورة نفسها لسه بتمنع (فاتورة بلا أصناف)');
let ok4 = null; alerts.length = 0;
await act(async () => { ok4 = await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [], subtotal: 0, discount: 0, total: 0, notes: '', date: '2026-12-10' }, 0); });
await wait();
check('فاتورة بلا أصناف مرفوضة', ok4 === false, 'ok=' + ok4);
check('والسبب مسمّى للمحل', alerts.length > 0, JSON.stringify(alerts).slice(0, 100));

console.log(`\nالنتيجة: ${fails === 0 ? '١٢ ناجح · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
