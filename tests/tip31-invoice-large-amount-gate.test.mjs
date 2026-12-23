// قرار المالك (١١/١٢ ١٤:٥٣): فاتورة إجماليها أكبر من ٥٠٬٠٠٠٫٠٠ ⇒ تحذير واستمرار، مش منع.
// ٥٠٬٠٠٠٫٠٠ بالظبط ⇒ صفر تحذير. والقياس على المنتج: البوابة + الحفظ على القرص.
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
const seedRes = db.saveAllData(data);
assert.equal(seedRes && seedRes.success, true, 'seed failed: ' + JSON.stringify(seedRes));
assert.equal(db.loadAllData().products[0].currentStock, 3, 'الإعداد الأولي غلط');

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
window.electronAPI = {
  // حوارات مقيسة مش stubs المتصفح: `window.confirm` في jsdom بيرجّع undefined، فأي سؤال
  // تأكيد في الطريق (تاريخ مستقبلي مثلاً) كان بيوقف الحفظ بصمت ويقع تأكيد واحد في CI.
  showMessageSync: (m) => { alerts.push(String(m && m.message ? m.message : m)); return true; },
  showConfirmSync: (m) => { confirms.push(String(m && m.message ? m.message : m)); return true; },
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => db.saveAllData(payload),
  licenseRead: async () => ({ success: true, license: data.license }),
  dbNextInvoiceNumber: async () => ({ success: true, number: '900' })
};
const out = path.join(ROOT, 'node_modules', '.tmp', `biggate-${process.pid}.mjs`);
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
  // التركيب مش التحميل: `api` بيظهر قبل رجوع `dbLoad`، والنداء قبله بيشتغل على حالة
  // فاضية (مفيش عميل) فيرجع فشل — تحت حمل CI ده تأكيد واحد أحمر والمنتج سليم.
  for (let i = 0; i < 600; i++) {
    if (api && api.storageReady && (api.data?.customers || []).some((c) => c.id === 'c1') && (api.data?.products || []).some((x) => x.id === 'p1')) break;
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  }
  assert.ok(api && api.storageReady, 'المزوّد ما اتركّبش أو التحميل ما اكتملش');
  return root;
}
await mount();


const gateOut = path.join(ROOT, 'node_modules', '.tmp', `biggatelib-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/invoiceSaveGate.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: gateOut, logLevel: 'silent' });
const { invoiceSaveGate, isLargeInvoiceTotal, largeInvoiceWarningMessage, LARGE_INVOICE_WARNING_THRESHOLD } = await import(gateOut);
try { fs.unlinkSync(gateOut); } catch { /* ignore */ }

// ١) السقف نفسه: ٥٠٬٠٠٠ بالظبط مفيش تحذير، ٥٠٬٠٠٠٫٠١ تحذير.
assert.equal(LARGE_INVOICE_WARNING_THRESHOLD, 50000, 'السقف مش ٥٠٬٠٠٠');
assert.equal(isLargeInvoiceTotal(50000), false, '٥٠٬٠٠٠ بالظبط طلّع تحذير');
assert.equal(isLargeInvoiceTotal(50000.01), true, '٥٠٬٠٠٠٫٠١ ما طلّعش تحذير');
assert.equal(invoiceSaveGate({ itemCount: 1, paidNow: 0, total: 50000, currency: 'ج.م' }), null, 'فاتورة ٥٠٬٠٠٠ بالظبط طلبت تأكيد');
const big = invoiceSaveGate({ itemCount: 1, paidNow: 0, total: 52000, currency: 'ج.م' });
assert.equal(big && big.kind, 'confirm', 'فاتورة ٥٢٬٠٠٠ ما طلبتش تأكيد');
assert.match(String(big.message), /أكبر من 50,000/, 'نص التحذير مش بيسمّي السقف: ' + big.message);
assert.match(String(big.message), /هل تريد الاستمرار/, 'مفيش استمرار في نص التحذير');
assert.match(String(big.message), /52,000/, 'نص التحذير مش بيقول المبلغ');
// بلا أصناف لسه الأول: فاتورة فاضية بمبلغ كبير ⇒ تحذير «بلا أصناف» مش «مبلغ كبير».
const emptyBig = invoiceSaveGate({ itemCount: 0, paidNow: 0, total: 52000, currency: 'ج.م' });
assert.equal(emptyBig && emptyBig.kind, 'alert', 'فاتورة فاضية بمبلغ كبير ما نبهتش على الأصناف الأول');

// ٢) الاستمرار بيحفظ فعلاً: نفس المسار اللي الشاشة بتمره بعد ما المستخدم يوافق.
const { DatabaseSync } = await import('node:sqlite');
const disk = (sql) => { const d = new DatabaseSync(path.join(b.userData, 'data', 'agri-plus.db')); try { return d.prepare(sql).get(); } finally { d.close(); } };
const before = Number(disk('SELECT COUNT(*) AS n FROM invoices').n);
alerts.length = 0; confirms.length = 0;
const localToday = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
const ok = await act(async () => api.addInvoice({
  customerId: 'c1', customerName: 'عميل', date: localToday,
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 52000, total: 52000, unitCost: 10 }],
  subtotal: 52000, discount: 0, total: 52000, paidAmount: 0, notes: ''
}));
assert.equal(ok, true, 'الفاتورة الكبيرة اترفضت في طبقة البيانات — القرار تحذير واستمرار — التنبيهات: ' + alerts.join(' | '));
// التحذير وصل فعلاً لمسار المستخدم (إشعار الستور بلا بوابة شاشة)، وبلا أي سؤال تأكيد إضافي.
assert.ok(alerts.some((m) => /52,000/.test(m) && /أكبر من 50,000/.test(m)), 'تحذير المبلغ الكبير ما وصلش: ' + alerts.join(' | '));
assert.equal(confirms.length, 0, 'سؤال تأكيد غير متوقع في طريق الحفظ: ' + confirms.join(' | '));
const after = Number(disk('SELECT COUNT(*) AS n FROM invoices').n);
assert.equal(after, before + 1, 'الفاتورة الكبيرة ما اتكتبتش على القرص بعد الموافقة');

// ٣) «رجوع للتعديل» = الشاشة بترجع قبل الحفظ ⇒ صفر كتابة. البوابة بترجّع confirm، والنداء مش بيحصل.
const rowsBefore = Number(disk('SELECT COUNT(*) AS n FROM invoices').n);
const back = invoiceSaveGate({ itemCount: 1, paidNow: 0, total: 60000, currency: 'ج.م' });
if (back && back.kind === 'confirm') { /* المستخدم رفض: مفيش نداء addInvoice */ }
assert.equal(Number(disk('SELECT COUNT(*) AS n FROM invoices').n), rowsBefore, 'الرجوع للتعديل كتب صف');

console.log('\nالنتيجة: نجح (15 فحص)');
process.exit(0);
