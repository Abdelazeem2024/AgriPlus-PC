/**
 * PC-064ب (١٥ ديسمبر، قياس المشرف على زيب 916fd638): تصحيح تكلفة استلام **مستهلك** لازم يوصل
 * للمرتجع كمان، مش لسطر البيع بس.
 *
 * السيناريو المقاس: استلام ٥×١٠٠ ← بيع ١×٢٠٠ ← مرتجع عميل ١ ← تصحيح تكلفة الاستلام لـ١٢٠.
 * قبل الإصلاح: تكلفة الفاتورة ١٢٠ · تكلفة المرتجع **١٠٠** · طبقات ٤×١٢٠+١×١٠٠ · تقييم ٥٨٠ · ربح **−٢٠**.
 * بعد الإصلاح: المرتجع ١٢٠ · الطبقات ٥×١٢٠ · تقييم ٦٠٠ · ربح ٠.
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
  representatives: [{ id: 'r1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 5, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: now }],
  inventoryLayers: [{ id: 'rc1::2026-12-10::100', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'rc1', date: '2026-12-10' }],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }), dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }), dbSave: async (p) => db.saveAllData(p),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-C-1' }),
  showMessageSync: () => {}, showConfirmSync: () => true
};
const out = path.join(ROOT, 'node_modules', '.tmp', `pc064b-${process.pid}.mjs`);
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

// ١) بيع ١ (الاستلام ١٠-١٢ قبله)
await act(async () => { await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-12' }, 0); });
await new Promise((r) => setTimeout(r, 350));
const inv = (db.loadAllData().invoices || [])[0];
assert.ok(inv, 'الفاتورة ما اتحفظتش');
// ٢أ) تحصيل الفاتورة بالكامل — سقف المسترد (PC-046/PC-013) بيرفض مسترد أكبر من المحصَّل،
// فالتست ده بيمشي على مسار الاسترداد المشروع عشان يقيس تصحيح التكلفة مش السقف.
await act(async () => { await api.addCollection({ customerId: 'c1', customerName: 'عميل', amount: 200, invoiceId: inv.id, date: '2026-12-12', notes: 'تحصيل' }); });
await new Promise((r) => setTimeout(r, 350));
const coll = (db.loadAllData().collections || []).find((c) => c.invoiceId === inv.id);
assert.ok(coll, 'التحصيل ما اتحفظش — التست مش هيقيس تصحيح التكلفة');
// ٢) مرتجع عميل ١ على نفس الفاتورة
await act(async () => { await api.addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 200, total: 200 }], total: 200, refundAmount: 200, notes: '', date: '2026-12-13' }); });
await new Promise((r) => setTimeout(r, 350));
const retBefore = (db.loadAllData().returns || []).find((r) => r.invoiceId === inv.id);
assert.ok(retBefore, 'المرتجع ما اتحفظش');
eq('٠) قبل التصحيح: تكلفة المرتجع ١٠٠', Number(retBefore.items[0].costAtSale || 0), 100);

// ٣) تصحيح تكلفة الاستلام ١٠٠ → ١٢٠
await act(async () => { await api.updateStockReceipt('rc1', { representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 120 }], totalValue: 600, paidAmount: 0, notes: '' }, { confirmNegativeStock: true }); });
await new Promise((r) => setTimeout(r, 500));

const after = db.loadAllData();
const inv2 = (after.invoices || [])[0];
const ret2 = (after.returns || [])[0];
const layers = (after.inventoryLayers || []).filter((l) => l.productId === 'p1');
const layerText = layers.map((l) => `${Number(l.quantity)}×${Number(l.unitCost)}`).sort().join(' + ');
const valuation = layers.reduce((s, l) => s + Number(l.quantity) * Number(l.unitCost), 0);
const saleCost = Number(inv2.items[0].costAtSale || 0);
const returnCost = Number(ret2.items[0].costAtSale || 0);
const qty = Number(inv2.items[0].quantity) || 0;
const retQty = Number(ret2.items[0].quantity) || 0;
const profit = (Number(inv2.total) - saleCost * qty) - (Number(ret2.total || 0) - returnCost * retQty);

console.log(`  المقاس: تكلفة الفاتورة ${saleCost} · تكلفة المرتجع ${returnCost} · طبقات ${layerText} · تقييم ${valuation} · ربح ${profit}`);
eq('١) عالي٤: تكلفة سطر البيع المختومة ١٠٠ ثابتة', saleCost, 100);
eq('٢) عالي٤: تكلفة المرتجع المختومة ١٠٠ ثابتة', returnCost, 100);
eq('٣) الطبقات كلها بالتكلفة الجديدة', layerText, '1×120 + 4×120');
eq('٤) التقييم ٦٠٠', valuation, 600);
eq('٥) الربح ٠ (مفيش ربح مخترَع من فرق التكلفة)', profit, 0);

// ٤) تصحيح تاني ورا الأول (١٢٠ → ١٣٠): المرتجع يتبع آخر تصحيح، والربح يفضل ٠
await act(async () => { await api.updateStockReceipt('rc1', { representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 130 }], totalValue: 650, paidAmount: 0, notes: '' }, { confirmNegativeStock: true }); });
await new Promise((r) => setTimeout(r, 500));
const after2 = db.loadAllData();
const inv3 = (after2.invoices || [])[0];
const ret3 = (after2.returns || [])[0];
const layers3 = (after2.inventoryLayers || []).filter((l) => l.productId === 'p1');
const val3 = layers3.reduce((s, l) => s + Number(l.quantity) * Number(l.unitCost), 0);
const saleCost3 = Number(inv3.items[0].costAtSale || 0);
const returnCost3 = Number(ret3.items[0].costAtSale || 0);
const profit3 = (Number(inv3.total) - saleCost3 * Number(inv3.items[0].quantity)) - (Number(ret3.total || 0) - returnCost3 * Number(ret3.items[0].quantity));
console.log(`  التصحيح التاني: فاتورة ${saleCost3} · مرتجع ${returnCost3} · تقييم ${val3} · ربح ${profit3}`);
eq('٦) عالي٤: تصحيح تاني والمرتجع المختوم ١٠٠ ثابت', returnCost3, 100);
eq('٧) تصحيح تاني: التقييم ٦٥٠', val3, 650);
eq('٨) تصحيح تاني: الربح ٠', profit3, 0);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
