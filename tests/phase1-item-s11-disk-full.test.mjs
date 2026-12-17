/**
 * المرحلة 1 — البند ص11: القرص ممتلئ.
 *
 * كان الحفظ يبدأ الكتابة ثم تصطدم SQLite بـSQLITE_FULL في منتصف المعاملة، فينمو الـWAL ويفشل الحفظ
 * برسالة إنجليزية. القاعدة: لا كتابة حين لا مساحة، ورسالة عربية يقولها المحل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص11: لا كتابة على قرص ممتلئ ===\n');

test('ص11.1 قرص ممتلئ: الحفظ يُرفض قبل أي كتابة، والرسالة عربية، والبيانات كما هي', () => {
  const { db } = loadDbModule({ tag: 's11' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true, 'الحفظ الأول فشل');
  const walBefore = (() => { try { return fs.statSync(db.getDbPath() + '-wal').size; } catch { return 0; } })();
  const before = db.loadAllData().invoices.length;

  const realStatfs = fs.statfsSync;
  fs.statfsSync = () => ({ bavail: 8, bsize: 4096, bfree: 8, blocks: 8 });
  let thrown = null;
  try {
    db.saveAllData(basePayload({ invoices: [{ ...basePayload().invoices[0], notes: 'تعديل' }] }), { replaceAll: true });
  } catch (e) { thrown = e; }
  finally { fs.statfsSync = realStatfs; }

  assert.ok(thrown, 'الحفظ مرّ على قرص ممتلئ');
  assert.equal(thrown.code, 'DISK_FULL', 'لا رمز واضح: ' + (thrown.code || thrown.message));
  assert.match(String(thrown.message), /القرص ممتلئ/, 'الرسالة ليست عربية صريحة: ' + thrown.message);
  assert.equal(/[A-Za-z]{4,}/.test(String(thrown.message)), false, 'الرسالة تحمل نصاً إنجليزياً: ' + thrown.message);
  const walAfter = (() => { try { return fs.statSync(db.getDbPath() + '-wal').size; } catch { return 0; } })();
  assert.equal(walAfter, walBefore, 'الـWAL نما: الكتابة بدأت قبل اكتشاف امتلاء القرص');
  assert.equal(db.loadAllData().invoices.length, before, 'البيانات تغيّرت رغم رفض الحفظ');
});

test('ص11.2 مساحة كافية: الحفظ يعمل كما هو', () => {
  const { db } = loadDbModule({ tag: 's11b' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true, 'الحفظ فشل بمساحة كافية');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
