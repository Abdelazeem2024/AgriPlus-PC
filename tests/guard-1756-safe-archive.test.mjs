/**
 * 1.7.56 جدار 500 ألف: تحذير قبل الجدار يسمّيه، قراءة/تصدير في الوضع
 * الآمن، وأرشفة سنوات قديمة تحفظ أرصدة العملاء بالقرش ثم يكمل البيع.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const { db, work } = loadArchiveModule({ tag: 'guard-1756-archive' });
let checks = 0;
const eq = (got, want, label) => { checks++; assert.equal(got, want, `${label}: متوقع ${want} مقاس ${got}`); };
const ok = (cond, label) => { checks++; assert.ok(cond, label); };
const clone = (v) => JSON.parse(JSON.stringify(v));

// تحذير قبل الجدار يسمّي الجدار والمتبقي
const cap = db.assessOpenCapacity(900, 2 * 1024 ** 3, 512 * 1024 ** 2);
ok(cap.wall > 0 && cap.limit < cap.wall, 'جدار وحد تحذير قبله: ' + JSON.stringify(cap));
const dbSrc = fs.readFileSync(path.join(process.cwd(), 'electron/db.cjs'), 'utf8');
ok(dbSrc.includes('تنبيه قبل الجدار') && dbSrc.includes('أرشف السنوات القديمة'), 'رسالة التحذير تسمّي الجدار والأرشفة');
ok(dbSrc.includes('القراءة والتصدير ونسخة احتياطية شغالة'), 'رسالة الوضع الآمن تسمّي القراءة/التصدير');

// زرع: فاتورة قديمة 1000 تحصيل 400 مرتجع 100 مسترد 50 ⇒ صافي عميل 550
// + فاتورة جديدة 300 ⇒ رصيد قبل الأرشفة 850، وبعدها 850 (550 افتتاحي + 300)
const p = basePayload();
p.customers[0].openingBalance = 0;
p.invoices = [
  { id: 'old1', number: '1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 1000, total: 1000, costAtSale: 100 }],
    subtotal: 1000, discount: 0, total: 1000, notes: '', date: '2023-05-01', createdAt: p.invoices[0].createdAt, updatedAt: p.invoices[0].createdAt },
  { id: 'new1', number: '2', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }],
    subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-02', createdAt: p.invoices[0].createdAt, updatedAt: p.invoices[0].createdAt }
];
p.collections = [{ id: 'col-old', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 400, invoiceId: 'old1', date: '2023-05-02', notes: '', createdAt: p.invoices[0].createdAt }];
p.returns = [{ id: 'ret-old', invoiceId: 'old1', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 100, total: 100 }],
  total: 100, refundAmount: 50, discount: 0, date: '2023-05-03', notes: '', createdAt: p.invoices[0].createdAt }];
let res = db.saveAllData(clone(p), { internal: true, replaceAll: true, fullRestore: true });
ok(res && res.success, 'زرع الأرشفة: ' + JSON.stringify(res));

// وضع آمن مجبَر: قراءة فارغة مسمّاة + تصدير كامل من القاعدة ينجح
process.env.AGRI_OPEN_GUARD_FORCE = 'safe';
const safeLoad = db.loadAllData();
ok(safeLoad.safeMode && /جدار/.test(safeLoad.safeMode.message), 'وضع آمن يسمّي الجدار');
ok(safeLoad.safeMode.message.includes('القراءة والتصدير ونسخة احتياطية شغالة'), 'رسالة الوضع الآمن الفعلية وقت التشغيل تسمّي القراءة/التصدير/النسخ');
eq(safeLoad.invoices.length, 0, 'وضع آمن لا يعرض بيانات ناقصة');
const safeExport = path.join(work, 'safe-export.json');
res = db.exportJsonToFile(safeExport, { mode: 'full' });
ok(res && res.success && res.safeMode === true, 'تصدير في الوضع الآمن: ' + JSON.stringify(res));
eq(JSON.parse(fs.readFileSync(safeExport, 'utf8')).invoices.length, 2, 'تصدير الوضع الآمن كامل من القاعدة');
delete process.env.AGRI_OPEN_GUARD_FORCE;

// أرشفة بلا تأكيد لا تحذف، وبالتأكيد تحفظ الرصيد
res = db.archiveOldYears(2024, {});
ok(res.needsArchiveConfirmation && /550|أرصدة|رصيد/.test(res.message), 'معاينة أرشفة بتأكيد مسمّى');
eq(db.loadAllData().invoices.length, 2, 'بلا تأكيد لا حذف');
res = db.archiveOldYears(2024, { confirmed: true });
ok(res && res.success, 'أرشفة مؤكدة: ' + JSON.stringify(res));
ok(res.archivePath && fs.existsSync(res.archivePath), 'ملف أرشيف محفوظ');
eq(JSON.parse(fs.readFileSync(res.archivePath, 'utf8')).invoices.length, 2, 'ملف الأرشيف فيه القديم والجديد وقت التصدير');
const loaded = db.loadAllData();
eq(loaded.invoices.length, 1, 'بقيت الفاتورة الجديدة فقط');
eq(loaded.invoices[0].id, 'new1', 'الجديدة هي الباقية');
eq(Number(loaded.customers[0].openingBalance), 550, 'صافي القديم اتطوى افتتاحي 550');
const balance = Number(loaded.customers[0].openingBalance)
  + loaded.invoices.reduce((s, i) => s + Number(i.total), 0)
  - loaded.collections.reduce((s, c) => s + Number(c.amount), 0)
  - loaded.returns.reduce((s, r) => s + Number(r.total) - Number(r.refundAmount), 0);
eq(balance, 850, 'رصيد العميل بعد الأرشفة 850 كما قبلها');

console.log(`guard-1756-safe-archive: ${checks} فحص ناجح`);
