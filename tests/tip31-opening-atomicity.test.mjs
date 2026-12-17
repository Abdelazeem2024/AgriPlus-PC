/**
 * tip31 — ذرّية الحفظ والرجوع عند فشل الكتابة (بند أول المدة).
 *
 * اللي كان: التست رقم ١٢ في `opening-inventory-test.mjs` عنوانه «SQLite atomic transaction &
 * AppContext rollback guard verified»، ومجسمه **سطرين قراءة ملف و٢ grep** (`includes('database.transaction')`
 * و`includes('setData(prevSnapshot)')`). مفيش معاملة اتعملت، ومفيش رجوع اتنفّذ، ومفيش فشل اتحقن —
 * فأي حد بيقرا اسم التست بيحسب الذرّية متغطية.
 *
 * نوع التيست: **بيشغّل المنتج** — بيحمّل `electron/db.cjs` الحقيقي على SQLite حقيقي، **بيحقن فشلاً
 * جوّه المعاملة نفسها** (trigger بيرفض الكتابة على جدول بييجي بعد جدول العملاء)، وبيقيس القرص.
 *
 * حدّ القياس: الحقن بـtrigger على مستوى SQLite، مش فشل قرص حقيقي (مفيش ENOSPC). المقيس هو
 * **الرجوع** (rollback) لما الكتابة تفشل في النص — وده اللي بيحصل في أي فشل قرص برضه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'tip31atom' });
db.initDatabase();
const first = db.saveAllData(basePayload());
assert.equal(first.success, true, 'تجهيز القاعدة فشل: ' + (first.error || ''));
db.closeDb();
const baseline = JSON.parse(JSON.stringify(db.loadAllData()));

// (١) فشل في نص الكتابة: trigger بيرفض أي صف في جدول بيتكتب بعد العملاء
const raw = db.initDatabase();
raw.exec("CREATE TRIGGER tip31_block BEFORE INSERT ON collections BEGIN SELECT RAISE(ABORT, 'tip31 injected'); END;");
// exec مباشر بيغيّر الختم — إعادة ختم من باب المنتج بعد الكتابة المباشرة
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }

const broken = JSON.parse(JSON.stringify(baseline));
broken.customers[0].name = 'اسم اتحوّل';
broken.collections[0].amount = 999;
let failedRes;
let threw = null;
try { failedRes = db.saveAllData(broken); } catch (e) { threw = e; }

test('١) فشل في نص الكتابة بيرجع فشل (أو يرمي)، مش نجاح صامت', () => {
  // الاتنين مقبولين: رمي (المعاملة بتترجع) أو نتيجة success:false. المرفوض هو نجاح صامت.
  const ok = !!threw || !!(failedRes && failedRes.success === false);
  assert.equal(ok, true, 'الحفظ قال نجاح رغم إن الكتابة فشلت في النص: ' + JSON.stringify(failedRes));
  console.log('      (السلوك: ' + (threw ? 'رمي: ' + String(threw.message).slice(0, 60) : 'success=false') + ')');
});

test('٢) ولا صف من الحفظ الفاشل اتكتب — العملاء والتحصيلات زي ما كانوا', () => {
  const after = db.loadAllData();
  assert.equal(after.customers[0].name, baseline.customers[0].name, 'اسم العميل اتغيّر رغم فشل الحفظ ⇒ نص كتابة');
  assert.equal(after.collections[0].amount, baseline.collections[0].amount, 'مبلغ التحصيل اتغيّر رغم فشل الحفظ');
  assert.equal(after.invoices.length, baseline.invoices.length, 'عدد الفواتير اتغيّر');
});

raw.exec('DROP TRIGGER tip31_block;');
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }

// (٣) فشل الـflush: قفل الكتابة (زي استعادة جارية) ⇒ رفض صريح وبلا كتابة
db.setWriteLock(true);
const locked = db.saveAllData(broken);
db.setWriteLock(false);

test('٣) قفل الكتابة بيرفض صراحةً (restoreInProgress) وبلا أي كتابة', () => {
  assert.equal(locked.success, false, 'الحفظ عدّى رغم قفل الكتابة');
  assert.equal(locked.restoreInProgress, true, 'الرفض مش مسمّى بأن استعادة جارية');
  const after = db.loadAllData();
  assert.equal(after.customers[0].name, baseline.customers[0].name, 'العميل اتغيّر رغم القفل');
});

// (٤) وبعد ما القفل يتشال، نفس الحفظ بينجح — يعني الرفض كان السبب مش الحمولة
const afterUnlock = db.saveAllData(broken);
db.closeDb();

test('٤) بعد رفع القفل نفس الحمولة بتتحفظ (الرفض كان من القفل)', () => {
  assert.equal(afterUnlock.success, true, 'الحفظ فشل بعد رفع القفل: ' + (afterUnlock.error || ''));
  const after = db.loadAllData();
  assert.equal(after.customers[0].name, 'اسم اتحوّل', 'الحفظ الناجح ما كتبش التغيير');
  assert.equal(after.collections[0].amount, 999, 'التحصيل ما اتكتبش');
});

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
