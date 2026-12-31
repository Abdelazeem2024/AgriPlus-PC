/**
 * عالي الدمج 1.7.67 — بنود 1,2,5,6,7,8,9,10 فقط (قاعدة اليقين: تشغيل فعلي
 * بأرقام محسوبة بالإيد + تحكم سلبي يعيد العيب في نسخة مؤقتة).
 * 1: 1000−تسوية400=600، حذف الفاتورة ممنوع (كان ⇒ −400 ويتيمة).
 * 9: مسددة 1000 بتحصيل مربوط، الحذف ممنوع (كان ⇒ يتيم ورصيد −1000).
 * 2: ربط تسوية بفاتورة غير موجودة/عميل آخر/500 على متبقي 200 مرفوض متجرًا واستيرادًا.
 * 10: فاتورة 1000 عليها تسوية 400 متبقيها 600؛ تحصيل 1000 يتقسم 600+400 على الحساب.
 * 5: أرشفة كاش مرتجع ملغي 50: 1050 يفضل 1050 (كان 1000).
 * 6: تحصيل باقٍ مربوط بفاتورة مؤرشفة يُفكّ بنفس الحفظ؛ تصدير ثم استيراد ينجح.
 * 7: مستندات عميل غير موجود 700/200 تبقى مسمّاة لا تُحذف بصمت.
 * 8: قفل الكتابة يمنع الأرشفة؛ المراجعة ترتفع وحفظ قديم لا يحيي المؤرشف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadArchiveModule, basePayload, SqliteCompat } from './helpers/db-harness.mjs';

let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, `${m} — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const clone = (v) => JSON.parse(JSON.stringify(v));
const DAY = '2026-12-01';
const balanceOf = (d, cid = 'c1') => {
  const cust = d.customers.find(c => c.id === cid);
  return Math.round(((cust?.openingBalance || 0)
    + d.invoices.filter(i => i.customerId === cid).reduce((s, i) => s + i.total, 0)
    - d.collections.filter(c => c.customerId === cid).reduce((s, c) => s + c.amount, 0)
    - (d.customerSettlements || []).filter(x => x.customerId === cid).reduce((s, x) => s + x.amount, 0)
    - d.returns.filter(r => r.customerId === cid && !r.cancelled).reduce((s, r) => s + r.total - (r.refundAmount || 0), 0)
    + d.returns.filter(r => r.customerId === cid).reduce((s, r) => s + (r.cashNotReturned || 0), 0)) * 100) / 100;
};
const seedStore = (over = {}) => ({
  customers: [
    { id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY },
    { id: 'c2', name: 'محمود', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }
  ],
  representatives: [],
  products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 5, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
  invoices: [
    { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000, costAtSale: 100 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: DAY, createdAt: DAY, updatedAt: DAY },
    { id: 'i2', number: 'INV-2', customerId: 'c2', customerName: 'محمود', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }], subtotal: 200, discount: 0, total: 200, notes: '', date: DAY, createdAt: DAY, updatedAt: DAY }
  ],
  collections: [], customerSettlements: [], returns: [], stockReceipts: [],
  representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [],
  trialStart: DAY, inventoryLayers: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  ...over
});

// ── 1+2+10 متجر ──
{
  const h = await mountAppProvider({ initialData: seedStore() }); await h.settle(80);
  // 2: ثلاث ربطات فاسدة مرفوضة قبل أي حفظ
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد', amount: 100, invoiceId: 'nope', date: DAY, notes: '' }), false, '2 تسوية بفاتورة غير موجودة مرفوضة');
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد', amount: 100, invoiceId: 'i2', date: DAY, notes: '' }), false, '2 تسوية بفاتورة عميل آخر مرفوضة');
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c2', customerName: 'محمود', amount: 500, invoiceId: 'i2', date: DAY, notes: '' }), false, '2 تسوية 500 على متبقي 200 مرفوضة');
  ok(h.alerts.some(m => /غير موجودة/.test(m)) && h.alerts.some(m => /مش للعميل/.test(m))
    && h.alerts.some(m => /أكبر من متبقي الفاتورة INV-2 \(200\)/.test(m)), '2 الرفض مسمّى بالسبب والمبلغين: ' + h.alerts.join(' | '));
  eq((h.ctx().data.customerSettlements || []).length, 0, '2 لا تسوية اتحفظت من الرفض');

  // تسوية مربوطة سليمة 400 على 1000 ⇒ 600
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد', amount: 400, invoiceId: 'i1', date: DAY, notes: '' }), true, 'تسوية مربوطة 400');
  await h.settle(80);
  eq(balanceOf(h.ctx().data), 600, '1 الرصيد 1000−400=600');
  eq(h.ctx().data.customerSettlements[0].invoiceNumber, 'INV-1', 'رقم الفاتورة من الفاتورة نفسها');
  // تراكمي فوق المتبقي وتعديل فوق السقف مرفوضان
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد', amount: 700, invoiceId: 'i1', date: DAY, notes: '' }), false, '2 تسوية ثانية 700 على متبقي 600 مرفوضة');
  const settId = h.ctx().data.customerSettlements[0].id;
  eq(await h.ctx().updateCustomerSettlement(settId, { amount: 1100 }), false, '2 تعديل التسوية فوق متبقي فاتورتها مرفوض');
  await h.settle(50);
  eq(balanceOf(h.ctx().data), 600, '2 الرصيد لم يتغيّر من الرفضين');

  // 1: حذف الفاتورة ممنوع والتسوية والرصيد كما هما
  await h.ctx().deleteInvoice('i1'); await h.settle(80);
  ok(h.ctx().data.invoices.some(i => i.id === 'i1'), '1 الفاتورة لم تُحذف');
  eq(balanceOf(h.ctx().data), 600, '1 الرصيد 600 لا −400');
  ok(h.alerts.some(m => /لا يمكن حذف الفاتورة INV-1/.test(m) && /تسوية عميل مربوطة بمجموع 400/.test(m)), '1 منع الحذف مسمّى بالمبلغ: ' + h.alerts.at(-1));

  // 10: تحصيل 1000 مربوط (الشاشة أكّدت تجاوز الرصيد) يتقسم 600 فاتورة + 400 حساب
  eq(await h.ctx().addCollection({ customerId: 'c1', customerName: 'أحمد', amount: 1000, invoiceId: 'i1', date: DAY, notes: '' }, { overpayConfirmed: true }), true, '10 تحصيل 1000 بعد تأكيد');
  await h.settle(80);
  const cols = h.ctx().data.collections;
  eq(cols.filter(c => c.invoiceId === 'i1').reduce((s, c) => s + c.amount, 0), 600, '10 على الفاتورة متبقيها 600 فقط');
  eq(cols.filter(c => !c.invoiceId).reduce((s, c) => s + c.amount, 0), 400, '10 الزيادة 400 دفعة على الحساب');
  eq(balanceOf(h.ctx().data), -400, '10 الرصيد 600−1000=−400 دائن مقصود مؤكد');
  // شاشة التحصيلات تمرّر التسويات لحساب المتبقي (توصيل الشاشة)
  const screen = fs.readFileSync('src/pages/Collections.tsx', 'utf8');
  ok(screen.includes('invoiceRemaining(i, data.collections || [], data.returns || [], data.customerSettlements || [])'),
    '10 شاشة التحصيلات تحسب المتبقي بعد التسويات');
  ok(screen.includes('بعد التسويات المربوطة بها'), '10 حارس الشاشة يسمّي المتبقي والزيادة');
}

// ── 9 متجر: مسددة بتحصيل مربوط ──
{
  const h = await mountAppProvider({
    initialData: seedStore({
      collections: [
        { id: 'col1', customerId: 'c1', customerName: 'أحمد', amount: 1000, invoiceId: 'i1', date: DAY, notes: '', createdAt: DAY },
        { id: 'col2', customerId: 'c2', customerName: 'محمود', amount: 200, date: DAY, notes: 'تحصيل مع فاتورة البيع INV-2', createdAt: DAY }
      ]
    })
  }); await h.settle(80);
  eq(balanceOf(h.ctx().data), 0, '9 مسددة: الرصيد صفر');
  await h.ctx().deleteInvoice('i1'); await h.settle(80);
  ok(h.ctx().data.invoices.some(i => i.id === 'i1'), '9 الفاتورة المسددة لم تُحذف');
  eq(balanceOf(h.ctx().data), 0, '9 الرصيد صفر لا −1000');
  ok(h.alerts.some(m => /تحصيل مربوط بمجموع 1000/.test(m)), '9 منع الحذف مسمّى بالتحصيل: ' + h.alerts.at(-1));
  // الطريق المسمّى: حذف التحصيل أولًا ثم الفاتورة
  await h.ctx().deleteCollection('col1'); await h.settle(80);
  eq(balanceOf(h.ctx().data), 1000, '9 بعد حذف التحصيل الرصيد 1000');
  await h.ctx().deleteInvoice('i1'); await h.settle(80);
  ok(!h.ctx().data.invoices.some(i => i.id === 'i1'), '9 بعد حذف التحصيل الفاتورة تُحذف');
  eq(balanceOf(h.ctx().data), 0, '9 النهاية صفر بلا يتيم');
  await h.ctx().deleteInvoice('i2'); await h.settle(80);
  ok(h.ctx().data.invoices.some(i => i.id === 'i2'), '9 تحصيل مربوط بالملاحظة بلا invoiceId يمنع الحذف أيضًا');
  eq(balanceOf(h.ctx().data, 'c2'), 0, '9 رصيد العميل الثاني صفر لا −200');
}

// ── قاعدة: استيراد 2 + أرشفة 5,6,7,8 ──
const { db, work } = loadArchiveModule({ tag: 'guard-1767-high' });
const OLD = '2023-05-01';
const inv = (id, total, date = OLD, customerId = 'c1', customerName = 'مزارع تجريبي') => ({
  id, number: 'N-' + id, customerId, customerName,
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: total, total, costAtSale: 100 }],
  subtotal: total, discount: 0, total, notes: '', date, createdAt: OLD + 'T09:00:00.000Z', updatedAt: OLD + 'T09:00:00.000Z'
});
const seedDb = (over) => {
  const p = basePayload({
    invoices: [], collections: [], customerSettlements: [], returns: [], stockMovements: [], ...over
  });
  const res = db.saveAllData(clone(p), { internal: true, replaceAll: true, fullRestore: true });
  ok(res && res.success, 'زرع قاعدة: ' + JSON.stringify(res).slice(0, 300));
  return p;
};

// 2 استيراد: تحقق نصي + ملف متدفق
{
  const bad = (settlement) => basePayload({
    invoices: [inv('i1', 200, '2026-11-02')],
    collections: [], customerSettlements: [settlement], returns: []
  });
  const st = (over) => ({ id: 'st1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 500, invoiceId: 'i1', date: '2026-11-03', notes: '', createdAt: OLD, updatedAt: OLD, ...over });
  eq(db.validateAndSanitizeImportPayload(bad(st({}))).ok, false, '2 استيراد نصي: 500 على متبقي 200 مرفوض');
  eq(db.validateAndSanitizeImportPayload(bad(st({ amount: 100, invoiceId: 'ghost' }))).ok, false, '2 استيراد نصي: فاتورة غير موجودة مرفوضة');
  eq(db.validateAndSanitizeImportPayload(bad(st({ amount: 100, customerId: 'c2' }))).ok, false, '2 استيراد نصي: عميل آخر مرفوض');
  eq(db.validateAndSanitizeImportPayload(bad(st({ amount: 200 }))).ok, true, '2 استيراد نصي: 200 على متبقي 200 مقبول');
  seedDb({});
  const file = path.join(work, 'bad-settlement.json');
  fs.writeFileSync(file, JSON.stringify(bad(st({}))));
  const res = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  eq(res.success, false, '2 استيراد متدفق: 500 على 200 مرفوض');
  ok(/أكبر من متبقي فاتورتها/.test(res.error || ''), '2 رفض المتدفق مسمّى: ' + res.error);
  eq((db.loadAllData().customerSettlements || []).length, 0, '2 لا تسوية دخلت من الرفض');
  // قسم تحصيلات غائب: المحفوظ 900 يبقى، فمتبقي 1000 هو 100 وتسوية 500 مرفوضة
  seedDb({
    invoices: [inv('i1', 1000, '2026-11-02')],
    collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 900, invoiceId: 'i1', date: '2026-11-02', notes: '', createdAt: OLD }]
  });
  const absentFile = path.join(work, 'absent-collections.json');
  const absentPayload = basePayload({
    invoices: [inv('i1', 1000, '2026-11-02')],
    customerSettlements: [st({ amount: 500 })]
  });
  delete absentPayload.collections; delete absentPayload.returns;
  fs.writeFileSync(absentFile, JSON.stringify(absentPayload));
  const absentRes = db.importJsonFromFile(absentFile, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  eq(absentRes.success, false, '2 قسم غائب: تسوية 500 على متبقي نهائي 100 مرفوضة');
  ok(/متبقي فاتورتها/.test(absentRes.error || ''), '2 رفض القسم الغائب مسمّى: ' + absentRes.error);
}

// 5 كاش ملغي
{
  seedDb({
    invoices: [inv('old1', 1000)],
    returns: [{
      id: 'ret1', invoiceId: 'old1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 100, total: 100 }],
      total: 100, totalCost: 50, refundAmount: 50, discount: 0, date: OLD, notes: '[كاش لم يُرَد: 50.00]',
      createdAt: OLD, cancelled: true, cancelledAt: OLD, cancelReason: 'غلط', cashNotReturned: 50
    }]
  });
  eq(balanceOf(db.loadAllData()), 1050, '5 قبل الأرشفة 1000+كاش50=1050');
  const res = db.archiveOldYears(2024, { confirmed: true });
  ok(res.success, '5 أرشفة: ' + JSON.stringify(res).slice(0, 300));
  const loaded = db.loadAllData();
  eq(loaded.invoices.length + loaded.returns.length, 0, '5 القديم اتأرشف');
  eq(balanceOf(loaded), 1050, '5 بعد الأرشفة 1050 لا 1000 (افتتاحي مطوي بالكاش)');
}

// 6 تحصيل باقٍ + تصدير/استيراد + مرتجع باقٍ يمنع
{
  seedDb({
    invoices: [inv('old1', 1000)],
    collections: [{ id: 'col-new', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 1000, invoiceId: 'old1', date: '2026-11-02', notes: '', createdAt: OLD }]
  });
  eq(balanceOf(db.loadAllData()), 0, '6 قبل: 1000−1000=0');
  const res = db.archiveOldYears(2024, { confirmed: true });
  ok(res.success, '6 أرشفة: ' + JSON.stringify(res).slice(0, 300));
  eq(res.unlinkedCollections.count, 1, '6 تحصيل باقٍ واحد فُكّ ربطه');
  eq(res.unlinkedCollections.amount, 1000, '6 مبلغ المفكوك 1000');
  let loaded = db.loadAllData();
  eq(loaded.invoices.length, 0, '6 الفاتورة اتأرشفت');
  eq(loaded.collections.length, 1, '6 التحصيل باقٍ');
  ok(!loaded.collections[0].invoiceId, '6 التحصيل بلا رابط يتيم');
  eq(balanceOf(loaded), 0, '6 بعد: افتتاحي1000−تحصيل1000=0');
  const file = path.join(work, 'after-archive.json');
  ok(db.exportJsonToFile(file, { mode: 'full' }).success, '6 تصدير بعد الأرشفة');
  const imp = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(imp.success, '6 البرنامج يقبل استيراد تصديره: ' + JSON.stringify(imp).slice(0, 300));
  eq(balanceOf(db.loadAllData()), 0, '6 الرصيد بعد دورة تصدير/استيراد صفر');

  seedDb({
    invoices: [inv('old1', 1000)],
    returns: [{
      id: 'ret-new', invoiceId: 'old1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 100, total: 100 }],
      total: 100, refundAmount: 0, discount: 0, date: '2026-11-02', notes: '', createdAt: OLD
    }]
  });
  const blocked = db.archiveOldYears(2024, { confirmed: true });
  eq(blocked.success, false, '6 مرتجع باقٍ مربوط يمنع الأرشفة');
  ok(/مرتجع باقٍ/.test(blocked.error || ''), '6 المنع مسمّى: ' + blocked.error);
  eq(db.loadAllData().invoices.length, 1, '6 لم يُحذف شيء عند المنع');

  // تسوية باقية مربوطة بفاتورة مؤرشفة: تُفكّ وتبقى على الحساب بنفس المبلغ
  seedDb({
    invoices: [inv('old1', 1000)],
    customerSettlements: [{ id: 'st-new', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 400, invoiceId: 'old1', invoiceNumber: 'N-old1', date: '2026-11-02', notes: '', createdAt: OLD, updatedAt: OLD }]
  });
  eq(balanceOf(db.loadAllData()), 600, '6 تسوية باقية قبل: 1000−400=600');
  const stRes = db.archiveOldYears(2024, { confirmed: true });
  ok(stRes.success, '6 أرشفة مع تسوية باقية: ' + JSON.stringify(stRes).slice(0, 300));
  eq(stRes.unlinkedSettlements.count, 1, '6 تسوية باقية فُكّ ربطها');
  const stLoaded = db.loadAllData();
  ok(!stLoaded.customerSettlements[0].invoiceId, '6 التسوية بلا رابط يتيم');
  eq(balanceOf(stLoaded), 600, '6 بعد: افتتاحي1000−تسوية400=600');
}

// 7 يتامى العميل — إصلاح محقق 16: ملف أرشيف باليتيم غير قابل للاستعادة،
// فالأرشفة تُرفض مسمّاة قبل أي حذف (كان الحذف يعتمد على ملف يُرفض استيراده).
{
  seedDb({
    invoices: [inv('old1', 300), inv('ghost-inv', 700, OLD, 'ghost', 'عميل غايب')],
    collections: [{ id: 'ghost-col', customerId: 'ghost', customerName: 'عميل غايب', amount: 200, invoiceId: 'ghost-inv', date: OLD, notes: '', createdAt: OLD }]
  });
  const preview = db.archiveOldYears(2024, {});
  ok(preview.needsArchiveConfirmation && /700/.test(preview.message) && /200/.test(preview.message)
    && /غير قابل للاستعادة/.test(preview.message), '7 المعاينة تسمّي اليتامى ومانعهم: ' + preview.message);
  const res = db.archiveOldYears(2024, { confirmed: true });
  eq(res.success, false, '7 الأرشفة مرفوضة بوجود يتيم');
  ok(/700/.test(res.error) && /200/.test(res.error) && /غير قابل للاستعادة/.test(res.error),
    '7 الرفض مسمّى بالأعداد والمبالغ: ' + res.error);
  const loaded = db.loadAllData();
  ok(loaded.invoices.some(i => i.id === 'ghost-inv') && loaded.collections.some(c => c.id === 'ghost-col'),
    '7 اليتامى باقون في القاعدة');
  ok(loaded.invoices.some(i => i.id === 'old1'), '7 فاتورة العميل الموجود لم تُحذف أيضًا');
  eq(balanceOf(loaded), 300, '7 رصيد العميل الموجود 300 كما هو');
}

// 8 قفل + مراجعة
{
  const p = seedDb({ invoices: [inv('old1', 1000)] });
  const revBefore = db.loadAllData().__loadRevision;
  db.setWriteLock(true);
  const locked = db.archiveOldYears(2024, { confirmed: true });
  db.setWriteLock(false);
  eq(locked.success, false, '8 قفل الكتابة يمنع الأرشفة');
  ok(/استعادة نسخة احتياطية جارية/.test(locked.error || ''), '8 المنع مسمّى: ' + locked.error);
  eq(db.loadAllData().invoices.length, 1, '8 لم يُحذف شيء أثناء القفل');
  const res = db.archiveOldYears(2024, { confirmed: true });
  ok(res.success, '8 أرشفة بعد فك القفل');
  ok(res.writeRevision > revBefore, `8 المراجعة ارتفعت ${revBefore} ← ${res.writeRevision}`);
  eq(db.loadAllData().__loadRevision, res.writeRevision, '8 مراجعة القرص هي مراجعة الأرشفة');
  const stale = clone(p);
  stale.__loadRevision = revBefore;
  stale.__writerId = 'stale-screen';
  const staleRes = db.saveAllData(stale, {});
  eq(staleRes.success, false, '8 حفظ شاشة قديمة مرفوض');
  ok(staleRes.staleRevision === true, '8 الرفض بسبب المراجعة: ' + JSON.stringify(staleRes).slice(0, 200));
  eq(db.loadAllData().invoices.length, 0, '8 المؤرشف لم يُحيَ');
}

// ── تحكم سلبي: إعادة العيب في نسخ مؤقتة يجب أن تُظهر الأرقام الفاسدة ──
{
  // (أ) قاعدة: تعطيل طيّ الكاش + تعطيل بوابة ربط التسوية
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-1767-'));
  fs.cpSync('electron', path.join(tmp, 'electron'), { recursive: true });
  const dbPath = path.join(tmp, 'electron', 'db.cjs');
  let mutated = fs.readFileSync(dbPath, 'utf8');
  assert.ok(mutated.includes('if (cash > 0) nets.set'));
  mutated = mutated.replace('if (cash > 0) nets.set', 'if (false) nets.set');
  assert.ok(mutated.includes('function settlementLinkProblems(data) {'));
  mutated = mutated.replace('function settlementLinkProblems(data) {',
    'function settlementLinkProblems(data) { return []; // NEG-CONTROL');
  fs.writeFileSync(dbPath, mutated);
  const userData = path.join(tmp, 'userData');
  fs.mkdirSync(userData, { recursive: true });
  const electronStub = {
    app: { getPath: () => userData, getName: () => 'agri-plus', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => process.cwd() },
    ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
  };
  const originalLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return electronStub;
    if (request === 'better-sqlite3') return SqliteCompat;
    return originalLoad.apply(this, arguments);
  };
  let negDb;
  try {
    delete require.cache[require.resolve(dbPath)];
    negDb = require(dbPath);
    try { negDb.resignDbSeal(negDb.initDatabase()); } catch { /* ignore */ }
  } finally { Module._load = originalLoad; }
  const badPayload = basePayload({
    invoices: [inv('i1', 200, '2026-11-02')], collections: [], returns: [],
    customerSettlements: [{ id: 'st1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 500, invoiceId: 'i1', date: '2026-11-03', notes: '', createdAt: OLD, updatedAt: OLD }]
  });
  eq(negDb.validateAndSanitizeImportPayload(badPayload).ok, true,
    'تحكم سلبي 2: بلا البوابة 500 على 200 تُقبل (العيب يظهر)');
  const negSeed = basePayload({
    invoices: [inv('old1', 1000)], collections: [], customerSettlements: [], stockMovements: [],
    returns: [{
      id: 'ret1', invoiceId: 'old1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 100, total: 100 }],
      total: 100, totalCost: 50, refundAmount: 50, discount: 0, date: OLD, notes: '[كاش لم يُرَد: 50.00]',
      createdAt: OLD, cancelled: true, cancelledAt: OLD, cancelReason: 'غلط', cashNotReturned: 50
    }]
  });
  ok(negDb.saveAllData(clone(negSeed), { internal: true, replaceAll: true, fullRestore: true }).success, 'تحكم سلبي: زرع');
  ok(negDb.archiveOldYears(2024, { confirmed: true }).success, 'تحكم سلبي: أرشفة معيبة');
  eq(balanceOf(negDb.loadAllData()), 1000, 'تحكم سلبي 5: بلا طيّ الكاش 1050 صار 1000 (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}
{
  // (ب) متجر: تعطيل منع حذف فاتورة عليها تسوية ⇒ −400
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-neg-store-'));
  fs.cpSync('src', path.join(tmp, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'electron'), { recursive: true });
  fs.copyFileSync('electron/licenseTypes.json', path.join(tmp, 'electron', 'licenseTypes.json'));
  fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
  const ctxPath = path.join(tmp, 'src', 'store', 'AppContext.tsx');
  let mutated = fs.readFileSync(ctxPath, 'utf8');
  assert.ok(mutated.includes('if (deleteLinks.total > 0)'));
  mutated = mutated.replace('if (deleteLinks.total > 0)', 'if (false)');
  fs.writeFileSync(ctxPath, mutated);
  const outfile = path.join(tmp, 'appcontext.cjs');
  await esbuild.build({
    entryPoints: [ctxPath], bundle: true, format: 'cjs', platform: 'node', outfile,
    jsx: 'transform', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'react-stub',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: path.join(process.cwd(), 'tests/helpers/react-stub.cjs'), external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: path.join(process.cwd(), 'tests/helpers/react-stub.cjs'), external: true }));
      }
    }]
  });
  const h = await mountAppProvider({
    bundlePath: outfile,
    initialData: seedStore({
      customerSettlements: [{ id: 'st1', customerId: 'c1', customerName: 'أحمد', amount: 400, invoiceId: 'i1', invoiceNumber: 'INV-1', date: DAY, notes: '', createdAt: DAY, updatedAt: DAY }]
    })
  }); await h.settle(80);
  eq(balanceOf(h.ctx().data), 600, 'تحكم سلبي 1: قبل الحذف 600');
  await h.ctx().deleteInvoice('i1'); await h.settle(80);
  ok(!h.ctx().data.invoices.some(i => i.id === 'i1'), 'تحكم سلبي 1: بلا المنع الفاتورة تُحذف');
  eq(balanceOf(h.ctx().data), -400, 'تحكم سلبي 1: الرصيد −400 والتسوية يتيمة (العيب يظهر)');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`guard-1767-merged-high-1-2-5-10: ${checks} فحص ناجح`);
process.exit(0);
