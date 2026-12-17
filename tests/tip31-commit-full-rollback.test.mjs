/**
 * حارس فشل **الالتزام/الطَّرح على القرص** (SQLITE_FULL) — مش فشل داخل المعاملة.
 *
 * الفرق عن `tip31-opening-atomicity`: هناك الفشل بيجي من `RAISE(ABORT)` جوه المعاملة (خطأ منطقي
 * في النص)، وهنا الفشل بيجي من **القرص نفسه** وقت الكتابة: `PRAGMA max_page_count` بيتقفل على
 * عدد صفحات القاعدة الحالي، فأي حمولة أكبر بتفشل بـ`database or disk is full` — وده أقرب حاجة
 * لقرص مليان/فلاش بيفشل، ومفيش trigger ولا منطق مزيّف فيه.
 *
 * نوع الحارس: **بيشغّل المنتج** — `electron/db.cjs` الحقيقي على قاعدة SQLite حقيقية.
 * المقاس: (١) الحفظ بيرجع فشل أو يرمي، مش نجاح صامت · (٢) **صفر صف من الحمولة اتكتب** (مفيش
 * نص-كتابة) · (٣) بعد رفع الحد نفس الحمولة بتتحفظ — يعني الرفض كان من القرص مش من الحمولة.
 *
 * إثبات الأحمر (مقاس، ١١ ديسمبر على `6cdd9fac`): المتحوّل: `saveAllData` بقت تبلع الخطأ وترجّع
 * نجاح ⇒ النتيجة: الاختبار الأول والضابط بيسقطوا.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'tip31full' });
db.initDatabase();
const seed = db.saveAllData(basePayload());
// لو التجهيز نفسه فشل، ده مش فشل الذرّية — والرسالة لازم تقول كده، وإلا أي أحمر هنا
// هيتقرا «الحارس حساس» وهو بيسقط في مكان تاني (اتصلح ١١ ديسمبر بعد كسر ظهر كده).
assert.equal(seed.success, true,
  'تجهيز الحالة فشل — مش ده فشل الذرّية: ' + (seed.error || 'بلا رسالة من القاعدة'));
db.closeDb();

const raw = db.initDatabase();
const before = JSON.parse(JSON.stringify(db.loadAllData()));
const pages = raw.pragma('page_count', { simple: true });
raw.pragma(`max_page_count = ${pages}`);

// حمولة أكبر بكتير من المتاح: ٤٠٠ سطر جديد
const big = JSON.parse(JSON.stringify(before));
for (let i = 0; i < 400; i++) {
  big.collections.push({ ...big.collections[0], id: 'cc' + i, amount: 10 + i, notes: 'x'.repeat(200) });
}
let threw = null, res = null;
try { res = db.saveAllData(big); } catch (e) { threw = e; }

test('١) القرص اتملى في نص الكتابة ⇒ فشل صريح أو رمي، مش نجاح صامت', () => {
  const failedClearly = !!threw || !!(res && res.success === false);
  assert.equal(failedClearly, true, 'الحفظ قال نجاح رغم إن القرص رفض: ' + JSON.stringify(res).slice(0, 200));
  console.log('      (السلوك: ' + (threw ? 'رمي: ' + String(threw.message).slice(0, 50) : 'success=false') + ')');
});

test('٢) صفر نص-كتابة: التحصيلات زي ما كانت', () => {
  const after = db.loadAllData();
  assert.equal((after.collections || []).length, (before.collections || []).length,
    `التحصيلات بقت ${(after.collections || []).length} بدل ${(before.collections || []).length} ⇒ نص كتابة`);
  assert.equal(after.customers[0].name, before.customers[0].name, 'اسم العميل اتغيّر رغم فشل القرص');
});

raw.pragma('max_page_count = 1073741823');
const afterRaise = db.saveAllData(big);
db.closeDb();

test('٣) بعد رفع حد القرص نفس الحمولة بتتحفظ (الرفض كان من القرص)', () => {
  assert.equal(afterRaise.success, true, 'الحفظ فشل بعد رفع الحد: ' + (afterRaise.error || ''));
  const after = db.loadAllData();
  assert.equal((after.collections || []).length, (big.collections || []).length, 'الحمولة ما اتكتبتش كاملة بعد رفع الحد');
});

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
