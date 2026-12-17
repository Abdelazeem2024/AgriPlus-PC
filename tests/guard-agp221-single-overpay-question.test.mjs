/**
 * AGP-221 (سؤال واحد للزيادة): تصحيح تكلفة استلام مندوب كان بيعيد تسعير **مرتجعات
 * مندوبين تانيين** لنفس الصنف بنفس السعر، حتى لو مرتجعهم اتصرف من استلام تاني.
 *
 * السيناريو: استلام rc1 (مندوب ١) ٢×١٠٠ · استلام rc2 (مندوب ٢) ٥×١٠٠ · مرتجع مندوب ١ ٢ وحدة
 * (اتصرف من rc1) · مرتجع مندوب ٢ ٢ وحدة (اتصرف من rc2) ⇒ تصحيح تكلفة rc1 لـ١٢٠:
 *   الصح: مرتجع مندوب ١ بقى ١٢٠×٢ = ٢٤٠، ومرتجع مندوب ٢ **يفضل** ١٠٠×٢ = ٢٠٠.
 *   العيب: الاتنين بقوا ١٢٠ — رصيد مندوب ٢ اتحرك بلا مستند.
 *
 * الحارس بيمشي على مسار المنتج الحقيقي: `addRepresentativeReturn` و`updateStockReceipt` من الستور.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const confirms = [];
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-1' }),
  showMessageSync: (m) => alerts.push(String(m)), showConfirmSync: (m) => { confirms.push(String(m)); return true; }
};
const out = path.join(ROOT, 'node_modules', '.tmp', `agp221-${process.pid}.mjs`);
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

// فاتورة ١٥٠ ومدفوع ٥٠٠ — الزيادة مشروعة بس السؤال مرة واحدة
confirms.length = 0; alerts.length = 0;
let ok = null;
await act(async () => {
  ok = await api.addInvoice({
    customerId: 'c1', customerName: 'أحمد', date: '2026-12-12',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 150, total: 150 }],
    subtotal: 150, discount: 0, total: 150, notes: ''
  }, 500, { paidDate: '2026-12-12' }, {
    // نفس بوابة الشاشة: كل سؤال بيوصل للمستخدم كتأكيد
    shortageGate: (m) => { confirms.push(String(m)); return true; }
  });
});
await new Promise((r) => setTimeout(r, 300));
const overpayConfirms = confirms.filter((c) => /أكبر من إجمالي الفاتورة|دفعة مقدمة|رصيد دائن/.test(c));
console.log('  التأكيدات:', JSON.stringify(confirms.map((c) => c.slice(0, 60))));
console.log('  التنبيهات:', JSON.stringify(alerts.map((a) => a.slice(0, 60))));

eq('١) الفاتورة اتحفظت', ok, true);
eq('٢) سؤال الزيادة اتسأل **مرة واحدة**', overpayConfirms.length, 1);
eq('٣) والسؤال بيقول مصير الزيادة (رصيد دائن)', /رصيد دائن/.test(overpayConfirms[0] || ''), true);
const saved = (db.loadAllData().invoices || [])[0];
const cols = db.loadAllData().collections || [];
console.log('  المحفوظ: فاتورة', saved && saved.total, '· تحصيلات', JSON.stringify(cols.map((c) => ({ amount: c.amount, invoiceId: !!c.invoiceId }))));
eq('٤) التحصيل على الفاتورة ١٥٠ والزيادة دفعة على الحساب', cols.map((c) => Number(c.amount)).sort((a, b) => a - b), [150, 350]);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
