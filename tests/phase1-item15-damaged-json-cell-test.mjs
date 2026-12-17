/**
 * المرحلة 1 — البند 15: «خلية JSON واحدة تالفة تمنع فتح البرنامج»
 *
 * خلية واحدة مقطوعة (انقطاع كهرباء أثناء الكتابة) كانت ترمي استثناءً داخل loadAllData
 * فيمتنع فتح البرنامج كله. المطلوب: يفتح البرنامج، تُحمَّل بقية الفواتير سليمة،
 * والصف التالف يُبلَّغ عنه (الجدول والمعرّف) بدل أن يختفي أو يمنع البدء.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 15: خلية JSON تالفة لا تمنع فتح البرنامج ===\n');

const { db, userData } = loadDbModule({ tag: 'item15' });
const seed = basePayload();
seed.invoices.push({ ...seed.invoices[0], id: 'i2', number: 'INV-261102-0002' });
seed.invoices.push({ ...seed.invoices[0], id: 'i3', number: 'INV-261102-0003' });
db.saveAllData(seed, { replaceAll: true });
db.closeDb();

const dbPath = path.join(userData, 'data', 'agri-plus.db');
const raw = new DatabaseSync(dbPath);
raw.prepare("UPDATE invoices SET items_json = ? WHERE id = 'i1'").run('[{"productId":"p1","quantity":2,');
raw.close();
// فتح القاعدة بيكتب صفوف التشغيل، فإعادة الختم بعد الفتح: الحالة المراد قياسها هي «خلية تالفة
// في قاعدة سليمة»، مش «ملف اتعدّل من برّه».
db.loadAllData();
db.resignDbSeal(undefined, { force: true });
console.log('  (حُقنت خلية items_json مقطوعة في الفاتورة i1 من أصل 3)');

test('15.1 خلية تالفة لا تمنع البدء: بقية الفواتير تُحمَّل', () => {
  let loaded;
  assert.doesNotThrow(() => { loaded = db.loadAllData(); }, 'loadAllData رمى استثناءً بسبب خلية واحدة تالفة');
  assert.equal(loaded.invoices.length, 3, 'عدد الفواتير المحمّلة ليس 3');
  const good = loaded.invoices.filter((i) => i.id !== 'i1');
  for (const inv of good) assert.ok(Array.isArray(inv.items) && inv.items.length === 1, 'فاتورة سليمة فقدت بنودها: ' + inv.id);
});

test('15.2 الصف التالف يُبلَّغ عنه بالجدول والمعرّف', () => {
  const loaded = db.loadAllData();
  const report = loaded.damagedJsonCells || loaded.damagedRows || loaded.dataRepairLog;
  assert.ok(Array.isArray(report), 'لا يوجد تقرير عن الخلايا التالفة في نتيجة التحميل');
  const hit = report.find((d) => d.id === 'i1' && /invoice/i.test(String(d.table)));
  assert.ok(hit, 'الصف التالف لم يُذكر في التقرير: ' + JSON.stringify(report));
});

test('15.3 الفاتورة التالفة تبقى ظاهرة برأسها (الرقم والإجمالي) وببنود فارغة', () => {
  const loaded = db.loadAllData();
  const inv = loaded.invoices.find((i) => i.id === 'i1');
  assert.ok(inv, 'الفاتورة التالفة اختفت كلياً بدل أن تُعرض ببنود فارغة');
  assert.equal(inv.number, 'INV-261102-0001', 'رقم الفاتورة التالفة لم يُقرأ');
  assert.equal(inv.total, 300, 'إجمالي الفاتورة التالفة لم يُقرأ');
  assert.ok(Array.isArray(inv.items) && inv.items.length === 0, 'بنود الفاتورة التالفة ليست مصفوفة فارغة');
});

test('15.4 الحفظ بعد التحميل لا يمسح التقرير ولا يُسقط الحفظ', () => {
  const loaded = db.loadAllData();
  db.resignDbSeal(undefined, { force: true });
  const res = db.saveAllData(loaded);
  assert.equal(res.success, true, 'الحفظ بعد وجود خلية تالفة فشل: ' + (res.error || ''));
  const again = db.loadAllData();
  assert.equal(again.invoices.length, 3, 'عدد الفواتير تغيّر بعد حفظ الحالة المحمّلة');
});


test('15.5 مرتجع على الفاتورة التالفة مرفوض برسالة تسمّي رقمها', () => {
  const loaded = db.loadAllData();
  const payload = JSON.parse(JSON.stringify(loaded));
  delete payload.damagedJsonCells; delete payload.damagedInvoiceIds;
  db.resignDbSeal(undefined, { force: true });
  payload.returns.push({
    id: 'ret-1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }],
    total: 150, totalCost: 100, refundAmount: 150, date: '2026-11-03', notes: ''
  });
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'مرتجع على فاتورة تالفة مرّ بدون رفض');
  const hit = (res.refusals || []).find((r) => r.table === 'returns');
  assert.ok(hit, 'الرفض لم يذكر جدول المرتجعات: ' + JSON.stringify(res.refusals));
  assert.match(String(res.error || ''), /INV-261102-0001/, 'الرسالة لا تذكر رقم الفاتورة التالفة');
  assert.equal(db.loadAllData().returns.length, 0, 'المرتجع كُتب رغم الرفض');
});

test('15.6 شاشة الأرباح تحسب من القائمة الموحّدة وتسمّي التالف بعدده ومبلغه', () => {
  const profits = fs.readFileSync('src/pages/Profits.tsx', 'utf8');
  const layout = fs.readFileSync('src/components/Layout.tsx', 'utf8');
  assert.match(profits, /dataDamaged === true/, 'شاشة الأرباح لا تفحص العلامة على الفاتورة');
  // تعديل مقصود ١٢/١٢ (قرار المالك، عنقود الفلوس 0003/0005): التالف **إيراده داخل** المبيعات
  // (البيع حصل ومبلغه مخزَّن ومقروء)، وتكلفته هي المجهولة. الحارس كان بيثبّت الحكم القديم
  // (استثناء التالف من الإيراد) وده بقى مخالف للقرار. اللي بيتأكد منه دلوقتي: قائمة واحدة
  // لكل الفواتير + التالف مسمّى بعدده ومبلغه (`damagedSales`/`damagedCount`).
  assert.match(profits, /getProfitSummary\(\s*filteredInvoices/, 'الأرباح مش بتحسب من قائمة الفواتير الموحّدة');
  assert.match(profits, /damagedSales/, 'مبلغ التالف مش مسمّى على الشاشة');
  assert.match(profits, /damagedCount/, 'عدد التالف مش مسمّى على الشاشة');
  assert.match(profits, /damagedInvoicesNotice\(damagedInvoices\.length\)/, 'لا يوجد عدّ ظاهر للفواتير المستثناة');
  assert.match(layout, /damagedInvoiceIds/, 'لا شريط تنبيه بالفواتير التالفة');
});


test('15.7 الإصلاح: بنود غير فارغة من شاشة التعديل تكتب فوق الخلية وتزيل العلامة', () => {
  const loaded = db.loadAllData();
  const payload = JSON.parse(JSON.stringify(loaded));
  delete payload.damagedJsonCells; delete payload.damagedInvoiceIds;
  db.resignDbSeal(undefined, { force: true });
  const inv = payload.invoices.find((i) => i.id === 'i1');
  inv.items = [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }];
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'إصلاح الفاتورة رُفض: ' + JSON.stringify(res.refusals || res.error));
  const after = db.loadAllData();
  assert.equal(after.invoices.find((i) => i.id === 'i1').items.length, 1, 'البنود المُصلحة لم تُكتب');
  assert.ok(!(after.damagedInvoiceIds || []).includes('i1'), 'العلامة لم تُزل بعد الإصلاح');
  assert.equal(after.invoices.find((i) => i.id === 'i1').dataDamaged, undefined, 'الفاتورة ما زالت معلَّمة تالفة');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
