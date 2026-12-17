/**
 * AG-P2-M08 — فشل مبكر في إنشاء النسخة ما يسيبش قفل النسخ الاحتياطي مقفول.
 *
 * كان `acquireLock` و`createStageDir` قبل بلوك المحاولة في `createBackupArchive`. فشل إنشاء مجلد
 * العمل (مساحة، صلاحية، tmp مفصول) كان يرمي والقفل مقفول، و`finally` ما بيشتغلش — فكل نسخة أو
 * استعادة بعدها تُرفض بـ«توجد عملية جارية» لحد إعادة تشغيل البرنامج، والمحل مش عارف ليه.
 *
 * الأرقام: عدد الأقفال الباقية بعد الفشل (المطلوب 0)، ونجاح النسخة اللي بعده (المطلوب 1).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const treeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(treeRoot);
const { loadArchiveModule, basePayload } = await import('./helpers/db-harness.mjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== M-08: فشل مبكر لا يسيب القفل مقفول ===\n');

await test('M-08) فشل إنشاء مجلد العمل: القفل يتفك والنسخة اللي بعده تشتغل', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'm08' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-lock' }, userDataDir: userData };
  const dest = path.join(work, 'm08.agpbackup');

  const origMkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = () => { const e = new Error('ENOSPC: no space left on device'); e.code = 'ENOSPC'; throw e; };
  let threw = false;
  try { await backupArchive.createBackupArchive(ctx, { destFilePath: dest }); }
  catch { threw = true; }
  finally { fs.mkdtempSync = origMkdtemp; }
  assert.equal(threw, true, 'النسخة نجحت ومجلد العمل كان بيفشل — السيناريو مش بيحصل');

  const stillLocked = backupArchive.isOperationInProgress();
  let afterOk = false;
  try { const after = await backupArchive.createBackupArchive(ctx, { destFilePath: dest }); afterOk = !!(after && after.success); }
  catch { afterOk = false; }
  console.log('       القياس: قفل باقٍ بعد فشل مجلد العمل = ' + (stillLocked ? 1 : 0) + '  (المطلوب 0)'
    + '  ·  نسخة بعد الفشل نجحت = ' + (afterOk ? 1 : 0) + '  (المطلوب 1)');
  assert.equal(stillLocked, false, 'القفل فضل مقفول بعد فشل إنشاء مجلد العمل — كل نسخة جاية هتُرفض لحد إعادة التشغيل');
  assert.equal(afterOk, true, 'النسخة اللي بعد الفشل اترفضت — القفل عالق');
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
