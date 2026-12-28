/**
 * تدقيق مستقل — بند ١٧: تعديل فاتورة مدفوعة بالكامل ما يحوّلش العميل لمدين بصمت.
 *
 * العيب المقيس قبل الإصلاح: فاتورة 1000 مدفوعة 1000 (دين 0)، تعديل الإجمالي لـ1400 ⇒
 * المدفوع فضل 1000 والدين بقى 400، **بلا أي تنبيه**، وشاشة التعديل مافيهاش خانة مدفوع.
 *
 * بعد الإصلاح، ثلاث حالات مقيسة من القرص:
 *  ١) زيادة الدين بلا تسديد ⇒ سؤال مسمّى بالأرقام؛ الرفض ما بيحفظش حاجة.
 *  ٢) زيادة الدين مع «مسدد الآن» = الفرق ⇒ تحصيل جديد والدين 0.
 *  ٣) تخفيض الإجمالي ⇒ ما فيش سؤال (الدين بيقل، مش بيزيد).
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
// النهارده محلياً زي ما المنتج بيقارن (`futureDateWarning`): قصّ UTC بيبقى بكره غرب UTC بالليل،
// فيطلع سؤال «تاريخ في المستقبل» يلوّث عدّ الأسئلة أو يوقف الحفظ حسب المنطقة الزمنية.
const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
const seed = () => db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 1000, minStock: 0, currentStock: 500, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
const seedRes = seed();
assert.equal(seedRes && seedRes.success, true, 'seed failed: ' + JSON.stringify(seedRes));

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

const confirms = [];
const saves = [];
const alerts = [];
let confirmAnswer = true;
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload) => { const invRows = payload.__delta ? (payload.__delta.tables.invoices?.upsert || []) : (payload.invoices || []); const colRows = payload.__delta ? (payload.__delta.tables.collections?.upsert || []) : (payload.collections || []); saves.push(JSON.parse(JSON.stringify({ invoices: invRows.map((i) => ({ id: i.id, total: i.total })), collections: colRows.length, collectionAmounts: colRows.map((c) => c.amount), delta: !!payload.__delta }))); return db.saveAllData(payload); },
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + Math.floor(Math.random() * 1e9) }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: (m) => { confirms.push(String(m && m.message ? m.message : m)); return confirmAnswer; }
};

const out = path.join(ROOT, 'node_modules', '.tmp', `editpaid-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react-dom/test-utils');
const { AppProvider, useApp } = await import(out);
let api = null;
function Probe() { api = useApp(); return null; }
const root = createRoot(document.createElement('div'));
await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
for (let i = 0; i < 200 && !api; i++) await new Promise((r) => setTimeout(r, 25));
assert.ok(api, 'store did not mount');
// التركيب مش التحميل: `api` بيظهر من أول رندر قبل ما `dbLoad` يرجع، والنداء قبل اكتماله
// بيشتغل على حالة فاضية (مفيش عميل/صنف) فيقع إنشاء الفاتورة — تحت حمل CI التحميل بيبطأ
// فبيقع تأكيد واحد والملف يبان أحمر وهو سليم. نستنى الجاهزية والبذرة فعلاً، بمهلة سخية.
const waitFor = async (cond, label) => {
  for (let i = 0; i < 600; i++) { if (cond()) return true; await new Promise((r) => setTimeout(r, 25)); }
  assert.ok(cond(), 'انتهت مهلة الانتظار: ' + label);
};
await waitFor(() => api.storageReady && (api.data?.customers || []).some((c) => c.id === 'c1') && (api.data?.products || []).some((x) => x.id === 'p1'), 'تحميل القاعدة الأولي');

const line = (price) => [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: price, total: price }];
const disk = (invId) => {
  const d = db.loadAllData();
  const inv = (d.invoices || []).find((i) => i.id === invId) || {};
  const cols = (d.collections || []).filter((c) => c.invoiceId === invId);
  const paid = cols.reduce((s, c) => s + Number(c.amount || 0), 0);
  return { total: Number(inv.total || 0), paid, debt: Number(inv.total || 0) - paid, collections: cols.length };
};
const freshInvoice = async (price, paid) => {
  const before = new Set((db.loadAllData().invoices || []).map((i) => i.id));
  let createdOk = null;
  await act(async () => { createdOk = await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: line(price), subtotal: price, discount: 0, total: price, notes: '', date: today }, paid, { paidAmount: String(paid) }); });
  assert.equal(createdOk, true, 'addInvoice رجّع فشل لحالة تبدأ بـ' + price + ' — التنبيهات: ' + alerts.join(' | '));
  await waitFor(() => (db.loadAllData().invoices || []).some((i) => !before.has(i.id)), 'ظهور الفاتورة على القرص');
  const created = (db.loadAllData().invoices || []).find((i) => !before.has(i.id));
  assert.ok(created, 'invoice was not created for case starting at ' + price);
  return created.id;
};

const rows = [];

// ١) زيادة الدين بلا تسديد — الرفض ما بيحفظش
let invId = await freshInvoice(1000, 1000);
const before1 = disk(invId);
confirms.length = 0; confirmAnswer = false;
let ok = null;
await act(async () => { ok = await api.updateInvoice(invId, { items: line(1400), subtotal: 1400, discount: 0, total: 1400 }); });
await waitFor(() => confirms.length >= 1, 'سؤال زيادة الدين');
const confirm1 = confirms[0] || '';
rows.push({ case: 'زيادة بلا تسديد + رفض', confirm: confirm1.replace(/\n+/g, ' | '), saved: ok, before: before1, after: disk(invId) });

// ١ب) نفس الحالة مع موافقة ⇒ الدين يزيد والسؤال اسمه الأرقام
confirmAnswer = true;
await act(async () => { ok = await api.updateInvoice(invId, { items: line(1400), subtotal: 1400, discount: 0, total: 1400 }); });
await waitFor(() => disk(invId).total === 1400 && disk(invId).debt === 400, 'حفظ الزيادة بعد الموافقة');
rows.push({ case: 'زيادة بلا تسديد + موافقة', confirm: confirms[1] ? confirms[1].split('\n')[0] : '(مافيش)', saved: ok, after: disk(invId) });

// ٢) زيادة مع «مسدد الآن» = الفرق ⇒ تحصيل جديد والدين 0
invId = await freshInvoice(1000, 1000);
confirms.length = 0; saves.length = 0;
await act(async () => { ok = await api.updateInvoice(invId, { items: line(1400), subtotal: 1400, discount: 0, total: 1400 }, { items: [], paidAmount: '400' }); });
await waitFor(() => disk(invId).total === 1400 && disk(invId).debt === 0 && disk(invId).collections === 2, 'حفظ التعديل وتحصيل الفرق');

const savesForCase2 = saves.slice();
rows.push({ case: 'زيادة مع تسديد الفرق 400', confirm: confirms.length, saved: ok, after: disk(invId), saves: savesForCase2.length, lastSave: savesForCase2[savesForCase2.length - 1] });

// ٣) تخفيض الإجمالي ⇒ ما فيش سؤال
invId = await freshInvoice(1400, 1400);
confirms.length = 0;
await act(async () => { ok = await api.updateInvoice(invId, { items: line(600), subtotal: 600, discount: 0, total: 600 }); });
await waitFor(() => disk(invId).total === 600, 'حفظ التخفيض');
rows.push({ case: 'تخفيض 1400 ← 600', confirm: confirms.length, saved: ok, after: disk(invId) });

console.log(JSON.stringify(rows, null, 1));

assert.ok(confirm1.includes('هيزيد') && confirm1.includes('400.00'), 'لازم سؤال يسمّي الزيادة 400.00');
assert.equal(rows[0].saved, false, 'الرفض ما بيحفظش');
assert.equal(rows[0].after.total, 1000, 'الإجمالي زي ما هو بعد الرفض');
assert.equal(rows[1].after.debt, 400, 'الموافقة بتحفظ الدين 400');
assert.equal(rows[2].confirm, 0, 'تسديد الفرق بلا سؤال');
assert.equal(rows[2].after.debt, 0, 'الدين صفر بعد تسديد الفرق');
assert.equal(rows[2].after.collections, 2, 'تحصيلان: الفاتورة + فرق التعديل');
assert.equal(rows[2].saves, 1, 'التعديل والتحصيل في حفظة واحدة — مش نداءين');
assert.ok(rows[2].lastSave.collections >= 1 && rows[2].lastSave.invoices.some((i) => i.total === 1400), 'الحفظة نفسها شايلة الفاتورة المعدّلة وتحصيل الفرق (مش حفظة تانية)');
assert.ok(rows[2].lastSave.collectionAmounts.includes(400), 'مبلغ الفرق 400 جوه نفس الحفظة');
assert.equal(rows[3].confirm, 0, 'التخفيض ما بيسألش');
assert.equal(rows[3].after.debt, -800, 'تخفيض الإجمالي بيسيب رصيد دائن للعميل (-800)');
console.log('\nPASS: بند ١٧ — زيادة الدين بتتقال بأرقامها، تسديد الفرق بيتسجّل تحصيل، والتخفيض بلا سؤال.');
process.exit(0);
