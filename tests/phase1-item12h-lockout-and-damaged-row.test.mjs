/**
 * المرحلة 1 — البند 12 (ح) + حماية البند 15: صف قديم تالف لا يُقفل المحل عن الحفظ
 *
 * قاعدة الحكم: التحقق يحكم على الصفوف الجديدة أو المعدَّلة فقط. صف مخزَّن سابقاً لم يغيّره
 * الحفظ ليس سبباً لرفض الحفظ كله — وإلا صار الإصلاح أسوأ من العيب: محل لا يستطيع الحفظ
 * أبداً بسبب صف واحد خزّنه الإصدار السابق بحقل فارغ.
 * الآلية واحدة لسببين للتلف: created_at فارغ، أو بنود لا تُقرأ. كلاهما يُحمَّل، يُعلَّم
 * dataDamaged، يظهر في damagedInvoiceIds، وتبقى بايتاته كما هي في الحفظ العادي.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 12 (ح): صف قديم تالف لا يمنع الحفظ ===\n');

const { db, userData } = loadDbModule({ tag: 'h12' });
const seed = basePayload();
seed.invoices.push({ ...seed.invoices[0], id: 'i2', number: 'INV-261102-0002' });
try { db.resignDbSeal(db.initDatabase(), { force: true }); } catch { /* ignore */ }
const seedRes = db.saveAllData(seed, { replaceAll: true });
if (!seedRes || seedRes.success !== true) throw new Error('بذر القاعدة فشل: ' + JSON.stringify(seedRes && (seedRes.error || seedRes)).slice(0, 160));
if ((db.loadAllData().invoices || []).length !== 2) throw new Error('البذر ما كتبش فاتورتين');
db.closeDb();

const dbPath = path.join(userData, 'data', 'agri-plus.db');
const raw = new DatabaseSync(dbPath);
// صف قديم خزّنه الإصدار السابق بحقل created_at فارغ، وثانٍ بخلية بنود مقطوعة.
raw.prepare("UPDATE invoices SET created_at = '' WHERE id = 'i1'").run();
raw.prepare("UPDATE invoices SET items_json = ? WHERE id = 'i2'").run('[{"productId":"p1","quantity":3,');
raw.close();
// ١٥ ديسمبر (إصلاح تجهيزة): الختم بيتجدّد بعد إغلاق المقبض — الإغلاق بيكتب checkpoint بعد آخر ختم.
try { db.resignDbSeal(db.initDatabase(), { force: true }); } catch { /* ignore */ }
const damagedCellBefore = (() => {
  const r = new DatabaseSync(dbPath);
  const v = r.prepare("SELECT items_json FROM invoices WHERE id = 'i2'").get().items_json;
  r.close();
  return v;
})();
console.log('  (حُقن created_at فارغ في i1 وخلية بنود مقطوعة في i2)');

let loaded;
test('ح.1 التحميل يمرّ: الفاتورتان موجودتان', () => {
  assert.doesNotThrow(() => { loaded = db.loadAllData(); });
  assert.equal(loaded.invoices.length, 2);
});

test('ح.2 العلامة على الصف نفسه: dataDamaged على الفاتورة التالفة', () => {
  const inv = loaded.invoices.find((i) => i.id === 'i2');
  assert.equal(inv.dataDamaged, true, 'الفاتورة ذات البنود التالفة لم تُعلَّم dataDamaged');
});

test('ح.3 قائمة التحميل تحمل معرّفات الفواتير التالفة', () => {
  assert.ok(Array.isArray(loaded.damagedInvoiceIds), 'لا توجد damagedInvoiceIds في نتيجة التحميل');
  assert.ok(loaded.damagedInvoiceIds.includes('i2'), 'i2 ليست في damagedInvoiceIds: ' + JSON.stringify(loaded.damagedInvoiceIds));
});

test('ح.4 الحفظ العادي ينجح رغم الصف القديم بحقل فارغ (لا إقفال للمحل)', () => {
  const payload = JSON.parse(JSON.stringify(loaded));
  delete payload.damagedJsonCells; delete payload.damagedInvoiceIds;
  payload.invoices.push({
    ...payload.invoices[0], id: 'i-new', number: 'INV-261102-0003',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }],
    subtotal: 150, total: 150
  });
  // الختم بيتجدّد عند نقطة الحفظ نفسها: القراءات المباشرة فوق بتفتح مقابض وتقفلها، والإغلاق بيكتب
  // checkpoint في الملف — فالتجديد لازم يكون آخر حاجة قبل الحفظ.
  try { db.resignDbSeal(db.initDatabase(), { force: true }); } catch { /* ignore */ }
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ رُفض بسبب صف قديم: ' + JSON.stringify(res.refusals || res.error || res));
  const after = db.loadAllData();
  assert.ok(after.invoices.find((i) => i.id === 'i-new'), 'الفاتورة الجديدة في نفس الحفظ لم تُكتب');
  assert.equal(after.invoices.length, 3, 'عدد الفواتير بعد الحفظ ليس 3');
});

test('ح.5 الصف القديم يبقى كما هو: نفس الحقل الفارغ، لا حذف ولا ترقيم جديد', () => {
  const after = db.loadAllData();
  const inv = after.invoices.find((i) => i.id === 'i1');
  assert.ok(inv, 'الصف القديم اختفى بعد الحفظ');
  assert.equal(inv.createdAt, '', 'الحقل الفارغ تغيّر من تلقاء نفسه');
  assert.equal(inv.number, 'INV-261102-0001', 'رقم الفاتورة القديمة تغيّر');
});

test('ح.6 خلية البنود التالفة لا تُكتب فوقها مصفوفة فارغة في الحفظ العادي', () => {
  const r = new DatabaseSync(dbPath);
  const v = r.prepare("SELECT items_json FROM invoices WHERE id = 'i2'").get().items_json;
  r.close();
  assert.equal(v, damagedCellBefore, 'الحفظ العادي مسح الخلية التالفة');
});

test('ح.7 التحكم السلبي: صف جديد فعلاً بحقل فارغ ما زال يُرفض ويُسمّى', () => {
  const payload = JSON.parse(JSON.stringify(db.loadAllData()));
  delete payload.damagedJsonCells; delete payload.damagedInvoiceIds;
  payload.invoices.push({ ...payload.invoices[0], id: 'i-bad', number: 'INV-261102-0009', createdAt: '' });
  try { db.resignDbSeal(db.initDatabase(), { force: true }); } catch { /* ignore */ }
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'صف جديد بحقل إلزامي فارغ مرّ بدون رفض');
  const hit = (res.refusals || []).find((x) => x.id === 'i-bad');
  assert.ok(hit, 'الرفض لم يسمِّ الصف الجديد: ' + JSON.stringify(res.refusals));
  assert.equal(db.loadAllData().invoices.some((i) => i.id === 'i-bad'), false, 'الصف المرفوض كُتب مع ذلك');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
