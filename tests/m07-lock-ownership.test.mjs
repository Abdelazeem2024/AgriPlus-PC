/**
 * AG-P2-M07 — قفل النسخ الاحتياطي له مالك واحد، والفك برمز المالك فقط.
 *
 * كان `releaseLock()` بيفك أي قفل ممسوك من أي استدعاء بلا سؤال عن صاحبه. مع نقل أخذ القفل جوا
 * بلوك المحاولة (M-08) بقى أي مسار فاشل يمرّ على `finally` — فبلا رمز مالك كانت محاولة فاشلة
 * واحدة بتفك قفل العملية الشغالة، وتقدر عملية تانية تقرا القاعدة وهي بتتكتب.
 *
 * الأرقام: نسخة «والقفل ممسوك» بلا قفل (المطلوب: مرفوضة)، وقفل الاستعادة بعد محاولة فاشلة
 * أثناءها (المطلوب: 1 = لسه مع الاستعادة).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const treeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(treeRoot);
const { loadArchiveModule, basePayload } = await import('./helpers/db-harness.mjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== M-07: قفل له مالك ===\n');

await test('M-07أ) نسخة «والقفل ممسوك» بلا قفل ممسوك تُرفض', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'm07a' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-lock' }, userDataDir: userData };
  const dest = path.join(work, 'm07a.agpbackup');
  assert.equal(backupArchive.isOperationInProgress(), false, 'قفل ممسوك قبل الاختبار — الاختبار مش بيقيس اللي بيدّعي');

  let refused = false, produced = false;
  try {
    const res = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, keepLock: true });
    produced = !!(res && res.success);
  } catch { refused = true; }
  console.log('       القياس: نسخة keepLock بلا قفل = ' + (refused ? 'مرفوضة' : (produced ? 'اتعملت' : 'مرفوضة')));
  assert.equal(refused, true, 'نسخة keepLock اتعملت من غير أي قفل ممسوك — عملية بلا صاحب');
  assert.equal(fs.existsSync(dest), false, 'الملف اتعمل رغم الرفض');
});

await test('M-07ب) محاولة فاشلة أثناء الاستعادة ما تفكش قفلها', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'm07b' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const plainCtx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-lock' }, userDataDir: userData };

  const archivePath = path.join(work, 'source.agpbackup');
  const made = await backupArchive.createBackupArchive(plainCtx, { destFilePath: archivePath, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر تجهيز نسخة المصدر');

  let openGate, reached;
  const gate = new Promise((r) => { openGate = r; });
  const reachedGate = new Promise((r) => { reached = r; });
  const dbMod = Object.create(db);
  dbMod.createConsistentSnapshot = async (p) => { reached(); await gate; return db.createConsistentSnapshot(p); };
  const ctx = { dbMod, licenseMod: { getMachineId: () => 'machine-lock' }, userDataDir: userData };

  const restorePromise = backupArchive.restoreBackupArchive(ctx, {
    filePath: archivePath, backupBeforeRestore: true, currentUiPreferences: {}, currentBackupConfig: null
  });
  await reachedGate;
  const heldDuringSnapshot = backupArchive.isOperationInProgress();

  let competitorRefused = false;
  try { await backupArchive.createBackupArchive(plainCtx, { destFilePath: path.join(work, 'competitor.agpbackup') }); }
  catch { competitorRefused = true; }
  const heldAfterCompetitor = backupArchive.isOperationInProgress();
  openGate();
  const restoreRes = await restorePromise;
  const freeAfter = backupArchive.isOperationInProgress();

  console.log('       القياس: قفل أثناء اللقطة = ' + (heldDuringSnapshot ? 1 : 0)
    + '  ·  محاولة منافسة مرفوضة = ' + (competitorRefused ? 1 : 0)
    + '  ·  القفل لسه مع الاستعادة بعد المحاولة = ' + (heldAfterCompetitor ? 1 : 0) + '  (المطلوب 1)'
    + '  ·  قفل بعد النهاية = ' + (freeAfter ? 1 : 0) + '  (المطلوب 0)');

  assert.equal(heldDuringSnapshot, true, 'الاستعادة بتحفظ لقطة ومفيش قفل — القفل مش قبل اللقطة');
  assert.equal(competitorRefused, true, 'نسخة تانية اشتغلت في نص الاستعادة');
  assert.equal(heldAfterCompetitor, true, 'محاولة النسخة الفاشلة فكت قفل الاستعادة');
  assert.equal(restoreRes.success, true, 'الاستعادة نفسها فشلت: ' + JSON.stringify(restoreRes.error));
  assert.equal(freeAfter, false, 'القفل فضل مقفول بعد نجاح الاستعادة');
});

await test('M-07ج) نسختين من الموديول: التانية بتشوف القفل وترفض بالاسم', async () => {
  // القياس اللي بيقيس العيب نفسه: القفل ماينفعش يبقى متغيّراً جوه الموديول، وإلا نسختين
  // (asar + مجلد مفكوك، أو تحميل مزدوج) كل واحدة بتاخد قفلها الفاضي وبيشتغلوا مع بعض.
  const { db, backupArchive: A, userData, work } = loadArchiveModule({ tag: 'm07c' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);

  let openGate, reached;
  const gate = new Promise((r) => { openGate = r; });
  const reachedP = new Promise((r) => { reached = r; });
  const slowDb = Object.create(db);
  slowDb.createConsistentSnapshot = async (p) => { reached(); await gate; return db.createConsistentSnapshot(p); };

  const firstRun = A.createBackupArchive({ dbMod: slowDb, licenseMod: { getMachineId: () => 'machine-copy' }, userDataDir: userData },
    { destFilePath: path.join(work, 'copy-a.agpbackup') });
  await reachedP;
  assert.equal(A.isOperationInProgress(), true, 'النسخة الأولى مش ماسكة القفل — القياس مش بيقيس اللي بيدّعي');

  const modPath = require.resolve(path.join(treeRoot, 'electron', 'backupArchive.cjs'));
  const cached = require.cache[modPath];
  delete require.cache[modPath];
  const B = require(modPath);
  const isSeparateCopy = B !== A;
  const secondSawLock = B.isOperationInProgress();

  let secondRefused = null, secondSucceeded = false;
  try {
    const res = await B.createBackupArchive({ dbMod: db, licenseMod: { getMachineId: () => 'machine-copy' }, userDataDir: userData },
      { destFilePath: path.join(work, 'copy-b.agpbackup') });
    secondSucceeded = !!(res && res.success);
  } catch (e) { secondRefused = e.message; }

  openGate();
  const firstRes = await firstRun;
  if (cached) require.cache[modPath] = cached;

  const secondFiles = fs.existsSync(work) ? fs.readdirSync(work).filter((f) => f.startsWith('copy-b')) : [];
  console.log('       القياس: نسختين منفصلتين = ' + (isSeparateCopy ? 1 : 0)
    + '  ·  التانية شافت القفل = ' + (secondSawLock ? 1 : 0)
    + '  ·  نسخة تانية اتعملت = ' + (secondSucceeded ? 1 : 0) + ' (المطلوب 0)'
    + '  ·  ملفات النسخة التانية = ' + secondFiles.length + ' (المطلوب 0)');

  assert.equal(isSeparateCopy, true, 'الموديول رجع نفس النسخة — القياس مش بيقيس تعدد النسخ');
  assert.equal(secondSawLock, true, 'النسخة التانية ما شافتش القفل — القفل لسه جوه الموديول');
  assert.equal(secondSucceeded, false, 'نسختين من الموديول عملوا نسختين في نفس الوقت على نفس القاعدة');
  assert.equal(secondFiles.length, 0, 'ملف نسخة تانية اتكتب رغم إن الأولى شغالة');
  assert.ok(secondRefused && secondRefused.includes('توجد عملية نسخ/استعادة جارية بالفعل'), 'الرفض مش مسمّى: ' + secondRefused);
  assert.equal(firstRes && firstRes.success, true, 'النسخة الأولى نفسها فشلت: ' + JSON.stringify(firstRes && firstRes.error));
  assert.equal(A.isOperationInProgress(), false, 'القفل فضل مقفول بعد ما الأولى خلصت');
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
