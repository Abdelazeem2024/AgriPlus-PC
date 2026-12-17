/**
 * AGP-134 (١٧ ديسمبر): حالة إلغاء المرتجع والكاش غير المردود ما تتقرأش من نص الملاحظات الحر.
 *
 * العيب المقاس على الشيت: أي حد كان يكتب «[ملغي» أو «[كاش لم يُرَد» في ملاحظات المرتجع، فيغيّر
 * حالة المستند وفلوس العميل بنص حر. القرار: الحالة أعمدة صريحة، وكتابة الوسم في النص بترفض
 * الحفظ برسالة مسمّاة.
 *
 * الحارس بيمشي مسار المنتج الحقيقي (`addReturn` من الستور) ويقيس القاعدة + الرسالة.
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
const out = path.join(ROOT, 'node_modules', '.tmp', `agp131-${process.pid}.mjs`);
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

await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 3, unitPrice: 200, total: 600 }], subtotal: 600, discount: 0, total: 600, notes: '', date: '2026-12-05' }, 0); });
await new Promise((r) => setTimeout(r, 350));
const inv = (db.loadAllData().invoices || [])[0];
assert.ok(inv, 'الفاتورة ما اتحفظتش');

for (const [label, notes] of [['[ملغي]', '[ملغي — العميل رجّع نص الكمية]'], ['[كاش لم يُرَد', 'العميل خد الكاش [كاش لم يُرَد: 100]']]) {
  alerts.length = 0;
  let okFlag = null;
  await act(async () => {
    okFlag = await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes, date: '2026-12-06' });
  });
  await new Promise((r) => setTimeout(r, 300));
  eq(`١) وسم ${label} في الملاحظات ⇒ مرفوض`, okFlag, false);
  eq(`٢) مفيش مرتجع اتكتب (${label})`, (db.loadAllData().returns || []).length, 0);
  assert.ok(/وسم محجوز/.test(alerts.join(' ')), 'الرفض مش مسمّى: ' + alerts.join(' | '));
}

alerts.length = 0;
let okPlain = null;
await act(async () => {
  okPlain = await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 0, notes: 'العميل رجّع عبوة تالفة', date: '2026-12-06' });
});
await new Promise((r) => setTimeout(r, 350));
eq('٣) ملاحظة عادية ⇒ المرتجع اتحفظ', okPlain, true);
const saved = (db.loadAllData().returns || [])[0] || {};
console.log('      المحفوظ: notes="' + String(saved.notes || '') + '" · cancelledAt=' + JSON.stringify(saved.cancelledAt || null));
eq('٤) المرتجع مش ملغي من غير عمود إلغاء', !!saved.cancelledAt, false);
eq('٥) النص المحفوظ مش فيه وسم محجوز', /\[ملغي|\[كاش لم يُرَد/.test(String(saved.notes || '')), false);

console.log(`\nالنتيجة: ${pass}/${pass + fail} ناجحة`);
process.exit(fail ? 1 : 0);
