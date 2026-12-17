/** س2: حفظ أثناء استعادة — رفض صريح برسالة، لا success=null ولا فاتورة ضائعة. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log('\n=== س2: الحفظ أثناء الاستعادة ===\n');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-save-lock-'));
const { db } = loadDbModule({ tag: 'savelock', work });
const count = () => Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
try {
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  await test('س2ك.1 قفل الاستعادة: الحفظ يرفض برسالة عربية والصفوف لا تتغير', () => {
    const before = count();
    db.setWriteLock(true);
    let res;
    try { res = db.saveAllData(basePayload(), { replaceAll: true }); }
    finally { db.setWriteLock(false); }
    assert.ok(res, 'الحفظ رمى بدل ما يرجّع رفضاً — الشاشة هتستقبل null');
    assert.equal(res.success, false, 'الحفظ نجح أثناء الاستعادة');
    assert.equal(res.restoreInProgress, true, 'الرفض لم يُصنَّف استعادة جارية');
    assert.match(String(res.error), /استعادة/, 'الرسالة: ' + res.error);
    assert.equal(count(), before, 'الصفوف تغيّرت أثناء القفل');
  });
  await test('س2ك.2 بعد رفع القفل الحفظ يعمل عادي', () => {
    assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
