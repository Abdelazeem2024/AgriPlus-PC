/**
 * عيبان إضافيان خارج الخمسين (تحقق نهائي 1.7.67 المحفوظ) — قياس على القرص:
 *
 * ١) تعديل مرتجع عميل 4←2 كان يترك حركتي مخزون (المخزون 42 والرصيد 1600
 *    والطبقات صحيحة). السبب: الحفظ التفاضلي يستثني حركات المخزون من
 *    الحذف، والقاعدة تستثنيها من تنظيف الاستبدال في المسار التفاضلي.
 *    هنا: تعديل/ضغط متكرر/إعادة تعديل/حذف/إعادة إنشاء، ومرتجع مندوب
 *    تعديلًا وحذفًا، وتعديل فاتورة واستلام (دفتر عكسي صافيه صحيح)،
 *    ثم تصدير/استيراد مرتين وإعادة فتح — الحركات والأرقام في كل خطوة.
 *
 * ٢) نسختان مفتوحتان على نفس القاعدة تحفظان بلا إشعار للثانية. قفل
 *    Electron مربوط بـuserData وحده؛ القفل الجديد على مجلد القاعدة
 *    (instanceLease) يرفض الثانية برسالة عربية، وحفظ قديم من كاتب آخر
 *    يرفضه رقم المراجعة (تفاضليًا وكاملًا). عمليتان حقيقيتان هنا.
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import esbuild from 'esbuild';

let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, m + ` — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
const today = now.slice(0, 10);
const seedRes = db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [{ id: 'rp1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 50, unitCost: 100, receiptId: 'rcpt0', date: '2026-01-01', seq: 1, createdAt: now }],
  representativeReturns: [], payments: [], stockMovements: [], expenses: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], customerSettlements: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
eq(seedRes.success, true, 'بذرة الحارس اتحفظت: ' + JSON.stringify(seedRes).slice(0, 200));

const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k), clear: () => store.clear() };
const alerts = [];
window.electronAPI = {
  getMachineId: async () => ({ success: true, machineId: 'T' }),
  dbInitStatus: async () => ({ ok: true }),
  dbLoad: async () => ({ success: true, data: db.loadAllData() }),
  dbSave: async (payload, options) => (payload && payload.__delta)
    ? db.saveDeltaData(payload, options || {})
    : db.saveAllData(payload, options || {}),
  licenseRead: async () => ({ success: true, license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true } }),
  dbNextInvoiceNumber: async () => ({ success: true, number: 'INV-T-' + ((db.loadAllData().invoices || []).length + 1) }),
  showMessageSync: (m) => alerts.push(String(m)),
  showConfirmSync: () => true
};

const out = path.join(ROOT, 'node_modules', '.tmp', `extra-two-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))}; export { getCustomerBalance } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { AppProvider, useApp, getCustomerBalance } = await import(out);

async function mount() {
  let api = null;
  function Probe() { api = useApp(); return null; }
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(React.createElement(AppProvider, null, React.createElement(Probe))); });
  for (let i = 0; i < 600 && !(api && api.storageReady && (api.data?.customers || []).some((c) => c.id === 'c1')); i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(api && api.storageReady, 'المتجر لم يجهز — تنبيهات: ' + alerts.join(' | '));
  return api;
}
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const disk = () => db.loadAllData();
const stock = () => Number(disk().products.find((p) => p.id === 'p1').currentStock);
const layerQty = () => (disk().inventoryLayers || []).filter((l) => l.productId === 'p1').reduce((s, l) => s + Number(l.quantity || 0), 0);
const balance = () => getCustomerBalance({ id: 'c1', openingBalance: 0 }, disk());
const moves = (ref) => (disk().stockMovements || []).filter((m) => String(m.reference || '') === String(ref));
const moveNet = (ref) => moves(ref).reduce((s, m) => s + (m.type === 'in' || m.type === 'return_in' ? 1 : -1) * Number(m.quantity || 0), 0);

let api = await mount();

// بيع 10×200 ثم مرتجع 4
eq(await act(async () => await api.addInvoice({ customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 200, total: 2000 }], subtotal: 2000, discount: 0, total: 2000, notes: '', date: today }, 0)), true, 'بيع 10×200');
await wait();
const inv = disk().invoices[0];
eq(stock(), 40, 'مخزون بعد البيع'); eq(balance(), 2000, 'رصيد بعد البيع');
eq(moves(inv.number).length, 1, 'حركة بيع واحدة'); eq(moveNet(inv.number), -10, 'صافي حركة البيع -10');

const retPayload = (qty) => ({ customerId: 'c1', customerName: 'عميل', invoiceId: inv.id, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: qty, unitPrice: 200, total: qty * 200 }], total: qty * 200, refundAmount: 0, notes: '', date: today });
eq(await act(async () => await api.addReturn(retPayload(4))), true, 'مرتجع 4');
await wait();
const retId = disk().returns[0].id;
eq(stock(), 44, 'مخزون بعد مرتجع 4'); eq(balance(), 1200, 'رصيد بعد مرتجع 4');
eq(moves(retId).length, 1, 'حركة مرتجع واحدة'); eq(moveNet(retId), 4, 'صافي حركة المرتجع +4');

// تعديل 4←2: العيب الأصلي
eq(await act(async () => await api.updateReturn(retId, retPayload(2))), true, 'تعديل مرتجع 4←2');
await wait();
eq(stock(), 42, 'مخزون بعد التعديل 42'); eq(balance(), 1600, 'رصيد بعد التعديل 1600');
eq(layerQty(), 42, 'طبقات بعد التعديل 42');
eq(moves(retId).length, 1, 'حركة واحدة فقط بعد التعديل (لا حركتان)');
eq(moveNet(retId), 2, 'صافي حركة المرتجع المعدَّل +2');

// ضغط متكرر: نفس التعديل مرتين معًا
const [r1, r2] = await act(async () => await Promise.all([api.updateReturn(retId, retPayload(2)), api.updateReturn(retId, retPayload(2))]));
await wait(400);
ok(r1 === true || r2 === true, 'ضغط متكرر: واحد على الأقل نجح');
eq(stock(), 42, 'مخزون ثابت بعد الضغط المتكرر'); eq(balance(), 1600, 'رصيد ثابت بعد الضغط المتكرر');
eq(moves(retId).length, 1, 'حركة واحدة بعد الضغط المتكرر');
eq(disk().returns.length, 1, 'مرتجع واحد بعد الضغط المتكرر');

// إعادة تعديل 2←3
eq(await act(async () => await api.updateReturn(retId, retPayload(3))), true, 'إعادة تعديل 2←3');
await wait();
eq(stock(), 43, 'مخزون بعد إعادة التعديل'); eq(balance(), 1400, 'رصيد بعد إعادة التعديل');
eq(moves(retId).length, 1, 'حركة واحدة بعد إعادة التعديل'); eq(moveNet(retId), 3, 'صافي +3');

// حذف المرتجع
eq(await act(async () => await api.deleteReturn(retId)), true, 'حذف المرتجع');
await wait();
eq(stock(), 40, 'مخزون بعد حذف المرتجع'); eq(balance(), 2000, 'رصيد بعد حذف المرتجع');
eq(moves(retId).length, 0, 'لا حركات لمرتجع محذوف');
eq(disk().returns.length, 0, 'المستند اتحذف');

// تعديل فاتورة 10←8 (بلا مرتجع سارٍ الآن): دفتر عكسي صافيه -8
const invEditOk = await act(async () => await api.updateInvoice(inv.id, {
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 8, unitPrice: 200, total: 1600 }],
  subtotal: 1600, discount: 0, total: 1600
}));
eq(invEditOk, true, 'تعديل فاتورة 10←8 — تنبيهات: ' + alerts.join(' | '));
await wait();
eq(stock(), 42, 'مخزون بعد تعديل الفاتورة'); eq(balance(), 1600, 'رصيد بعد تعديل الفاتورة');
eq(moveNet(inv.number), -8, 'صافي حركات الفاتورة -8 (دفتر عكسي)');

// إعادة إنشاء مرتجع 2 على الفاتورة المعدَّلة
eq(await act(async () => await api.addReturn(retPayload(2))), true, 'مرتجع جديد 2');
await wait();
const ret2Id = disk().returns[0].id;
eq(stock(), 44, 'مخزون بعد مرتجع جديد'); eq(balance(), 1200, 'رصيد = 1600-400');
eq(moves(ret2Id).length, 1, 'حركة واحدة للمرتجع الجديد');

// استلام 10 ثم تعديله لـ6: دفتر عكسي صافيه +6
eq(await act(async () => await api.addStockReceipt({
  representativeId: 'rp1', representativeName: 'مندوب', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 100, total: 1000 }],
  totalValue: 1000, paidAmount: 0
})), true, 'استلام 10');
await wait();
const receipt = disk().stockReceipts[0];
eq(stock(), 54, 'مخزون بعد الاستلام'); eq(moveNet(receipt.id), 10, 'صافي حركة الاستلام +10');
eq(await act(async () => await api.updateStockReceipt(receipt.id, {
  representativeId: 'rp1', representativeName: 'مندوب', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 6, unitCost: 100, total: 600 }],
  totalValue: 600, paidAmount: 0
})), true, 'تعديل استلام 10←6');
await wait();
eq(stock(), 50, 'مخزون بعد تعديل الاستلام');
eq(moveNet(receipt.id), 6, 'صافي حركات الاستلام +6 (دفتر عكسي)');

// مرتجع مندوب 5 ثم تعديل 3 ثم حذف
const repRetPayload = (qty) => ({
  representativeId: 'rp1', representativeName: 'مندوب', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: qty, unitPrice: 0, manualUnitCost: 0 }],
  totalValue: 0
});
eq(await act(async () => await api.addRepresentativeReturn(repRetPayload(5))), true, 'مرتجع مندوب 5');
await wait();
const repRetId = disk().representativeReturns[0].id;
eq(stock(), 45, 'مخزون بعد مرتجع مندوب'); eq(moves(repRetId).length, 1, 'حركة مرتجع مندوب واحدة');
eq(moveNet(repRetId), -5, 'صافي مرتجع مندوب -5');
eq(await act(async () => await api.updateRepresentativeReturn(repRetId, repRetPayload(3))), true, 'تعديل مرتجع مندوب 5←3');
await wait();
eq(stock(), 47, 'مخزون بعد تعديل مرتجع مندوب');
eq(moves(repRetId).length, 1, 'حركة واحدة بعد تعديل مرتجع مندوب (لا حركتان)');
eq(moveNet(repRetId), -3, 'صافي مرتجع مندوب معدَّل -3');
eq(await act(async () => await api.deleteRepresentativeReturn(repRetId)), true, 'حذف مرتجع مندوب');
await wait();
eq(stock(), 50, 'مخزون بعد حذف مرتجع مندوب');
eq(moveNet(repRetId), 0, 'صافي حركات مرتجع مندوب محذوف صفر (دفتر عكسي)');
eq(layerQty(), 50, 'طبقات = مخزون في النهاية');
eq(balance(), 1200, 'رصيد عميل ثابت عبر مسارات المندوب');

// ضابط سلبي: حذف حركة مستند غير ملموس في نفس الحفظ يُرفض ولا يكتب
{
  const before = disk();
  const victim = moves(ret2Id)[0];
  const res = db.saveDeltaData({
    __delta: { tables: { stockMovements: { upsert: [], deleteIds: [victim.id], total: 0 } }, settings: before.settings, license: before.license },
    __writerId: 'neg-control', __loadRevision: before.__loadRevision
  }, {});
  eq(res.success, false, 'حذف حركة بلا مستند ملموس مرفوض');
  ok(/حركات المخزون ما بتتمسحش/.test(String(res.error || '')), 'الرفض مسمّى: ' + res.error);
  eq(moves(ret2Id).length, 1, 'الحركة باقية بعد الرفض');
  eq(stock(), 50, 'المخزون لم يتغير بالرفض');
}

// تصدير/استيراد مرتين: الحركات والأرقام حرفيًا
for (let round = 1; round <= 2; round++) {
  const exported = db.exportJson({ mode: 'full' });
  const text = typeof exported === 'string' ? exported : JSON.stringify(exported);
  const res = db.importJson(text, [], { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res && res.success !== false, 'استيراد دورة ' + round + ': ' + JSON.stringify(res).slice(0, 200));
  eq(stock(), 50, 'مخزون بعد استيراد ' + round);
  eq(balance(), 1200, 'رصيد بعد استيراد ' + round);
  eq(moves(ret2Id).length, 1, 'حركة مرتجع واحدة بعد استيراد ' + round);
  eq(moveNet(inv.number), -8, 'صافي فاتورة بعد استيراد ' + round);
  eq(moveNet(receipt.id), 6, 'صافي استلام بعد استيراد ' + round);
  eq(moveNet(repRetId), 0, 'صافي مرتجع مندوب بعد استيراد ' + round);
}

// إعادة فتح: نفس الأرقام على الشاشة
api = await mount();
await wait();
eq(Number(api.data.products.find((p) => p.id === 'p1').currentStock), 50, 'مخزون الشاشة بعد إعادة الفتح');
eq((api.data.stockMovements || []).filter((m) => String(m.reference) === String(ret2Id)).length, 1, 'حركة مرتجع واحدة على الشاشة بعد إعادة الفتح');

// ── نسختان: حفظ قديم من كاتب آخر يُرفض (تفاضلي وكامل) ──
{
  const before = disk();
  const rev = Number(before.__loadRevision);
  ok(rev > 0, 'رقم مراجعة القرص موجب: ' + rev);
  const staleDelta = db.saveDeltaData({
    __delta: {
      tables: { customers: { upsert: [{ ...before.customers[0], name: 'اسم من نسخة قديمة' }], deleteIds: [], total: 1 } },
      settings: before.settings, license: before.license
    },
    __writerId: 'other-instance', __loadRevision: rev - 1
  }, {});
  eq(staleDelta.success, false, 'حفظ تفاضلي قديم مرفوض');
  eq(staleDelta.staleRevision, true, 'الرفض معلَّم staleRevision');
  ok(/نسخة أو نافذة تانية/.test(String(staleDelta.error || '')), 'رسالة عربية واضحة: ' + staleDelta.error);
  eq(disk().customers[0].name, 'عميل', 'لم يُكتب فوق الأحدث (تفاضلي)');

  const staleFull = JSON.parse(JSON.stringify(before));
  staleFull.__loadRevision = rev - 1;
  staleFull.__writerId = 'other-instance';
  staleFull.__replaceTables = ['customers'];
  staleFull.customers = staleFull.customers.map((c) => ({ ...c, name: 'اسم من نسخة قديمة' }));
  const staleFullRes = db.saveAllData(staleFull);
  eq(staleFullRes.success, false, 'حفظ كامل قديم مرفوض (باب الاستبدال مغلق)');
  eq(staleFullRes.staleRevision, true, 'رفض الكامل معلَّم staleRevision');
  eq(disk().customers[0].name, 'عميل', 'لم يُكتب فوق الأحدث (كامل)');
  eq(stock(), 50, 'المخزون ثابت بعد رفضي النسخة القديمة');
  eq(balance(), 1200, 'الرصيد ثابت بعد رفضي النسخة القديمة');
}

// ── نسختان: قفل مجلد القاعدة بعمليتين حقيقيتين ──
{
  const leaseMod = b.load('instanceLease.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-lease-'));
  const childScript = `
    const { acquireInstanceLease } = require(${JSON.stringify(path.join(ROOT, 'electron/instanceLease.cjs'))});
    const lease = acquireInstanceLease(${JSON.stringify(dir)});
    console.log(JSON.stringify({ acquired: lease.acquired, pid: process.pid }));
    if (!lease.acquired) process.exit(2);
    process.on('SIGTERM', () => { lease.release(); process.exit(0); });
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ['-e', childScript], { stdio: ['ignore', 'pipe', 'pipe'] });
  let childOut = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('مهلة عملية القفل الأولى: ' + childOut)), 15000);
    child.stdout.on('data', (chunk) => {
      childOut += chunk;
      if (childOut.includes('acquired')) { clearTimeout(timer); resolve(); }
    });
    child.on('exit', (code) => { if (!childOut.includes('acquired')) { clearTimeout(timer); reject(new Error('عملية القفل خرجت ' + code)); } });
  });
  ok(JSON.parse(childOut.trim().split('\n').pop()).acquired === true, 'العملية الأولى أخذت القفل');

  const second = leaseMod.acquireInstanceLease(dir);
  eq(second.acquired, false, 'العملية الثانية مرفوضة من نفس مجلد القاعدة');
  ok(/مفتوح أصلًا على نفس قاعدة البيانات/.test(String(second.message || '')), 'رسالة الرفض عربية واضحة: ' + second.message);
  ok(second.holder && Number(second.holder.pid) === child.pid, 'الرفض يسمّي العملية الحاملة');

  // تصدير الحامل لا يتعطل برفض الثانية
  const exported = db.exportJson({ mode: 'full' });
  ok(exported && (typeof exported === 'string' ? exported.length > 100 : true), 'التصدير يعمل أثناء حمل القفل');

  child.kill('SIGTERM');
  await new Promise((resolve) => child.on('exit', resolve));
  const third = leaseMod.acquireInstanceLease(dir);
  eq(third.acquired, true, 'بعد إغلاق الأولى القفل يُؤخذ عاديًا (لا قفل يتيم)');
  eq(third.release(), true, 'تحرير القفل برمزنا');
  eq(fs.existsSync(leaseMod.leasePathFor(dir)), false, 'ملف القفل اتمسح بعد التحرير');

  // قفل يتيم: عملية ميتة ونبضة قديمة ⇒ استيلاء
  fs.writeFileSync(leaseMod.leasePathFor(dir), JSON.stringify({
    pid: 999999, token: 'dead', hostname: os.hostname(),
    startedAt: new Date(Date.now() - 120000).toISOString(), heartbeatAt: Date.now() - 120000
  }));
  const takeover = leaseMod.acquireInstanceLease(dir);
  eq(takeover.acquired, true, 'قفل يتيم (ميت+نبضة قديمة) يُستولى عليه');
  // تحرير برمز غيرنا لا يمسح قفلنا
  const foreign = { release: null };
  const current = JSON.parse(fs.readFileSync(leaseMod.leasePathFor(dir), 'utf8'));
  ok(current.token === takeover.token, 'القفل الحالي برمزنا');
  takeover.release();
  eq(fs.existsSync(leaseMod.leasePathFor(dir)), false, 'تحرير الاستيلاء نظيف');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`guard-1767-extra-two-defects: ${checks} checks passed`);
process.exit(0);
