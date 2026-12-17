/**
 * AG-P2-M11 + M-12 — نسخ الأمان بتاعة البرنامج نفسه.
 *
 * M-11: كل استعادة بتكتب `pre-restore-*.agpbackup` في `userData/safety-backups`، وكل ترقية هيكل
 *       بتكتب `pre-migrate-*.db`، ومفيش كود بيمسح القديم. المجلد بيكبر لحد ما القرص يمتلي والحفظ
 *       يقف. المطلوب: الإبقاء على آخر 10 والحذف بعد نجاح النسخة الجديدة.
 * M-12: النسخة اللي بتتكتب قبل الاستعادة كانت بلا تشفير — قاعدة المحل كاملة مقروءة لأي حد يوصل
 *       للمجلد. المطلوب: تشفيرها بمفتاح محلي محمي (0600) يتغذّى تلقائيًا وقت الاستعادة.
 *
 * الأرقام: ملفات pre-restore الباقية بعد استعادة على مجلد فيه 13 نسخة قديمة (المطلوب ≤ 10).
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

console.log('\n=== M-11/M-12: نسخ الأمان — سقف العدد وتشفير ===\n');

function seedOldSafetyCopies(dir, count) {
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const p = path.join(dir, 'pre-restore-2026-01-' + String(i + 1).padStart(2, '0') + 'T00-00-00-000Z.agpbackup');
    fs.writeFileSync(p, 'old-safety-' + i);
    const t = (now - (count - i) * 60000) / 1000;
    fs.utimesSync(p, t, t);
  }
}

async function makeSourceArchive(db, backupArchive, work, tag) {
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-safety' }, userDataDir: path.join(work, 'ud-' + tag) };
  fs.mkdirSync(ctx.userDataDir, { recursive: true });
  const archivePath = path.join(work, 'src-' + tag + '.agpbackup');
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: archivePath, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر تجهيز نسخة المصدر: ' + JSON.stringify(made && made.error));
  return archivePath;
}

await test('M-11) نسخ الاستعادة القديمة تتمسح والجديدة محمية (سقف 10)', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'm11' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const safetyDir = path.join(userData, 'safety-backups');
  seedOldSafetyCopies(safetyDir, 13);
  const archivePath = await makeSourceArchive(db, backupArchive, work, 'm11');
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-safety' }, userDataDir: userData };
  const res = await backupArchive.restoreBackupArchive(ctx, {
    filePath: archivePath, backupBeforeRestore: true, currentUiPreferences: {}, currentBackupConfig: null
  });
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + JSON.stringify(res.error));
  const left = fs.readdirSync(safetyDir).filter((n) => n.startsWith('pre-restore-') && n.endsWith('.agpbackup'));
  console.log('       القياس: ملفات pre-restore الباقية = ' + left.length + '  (المطلوب ≤ 10، قبل الإصلاح 14)');
  assert.ok(left.length <= 10, 'المجلد كبر لـ' + left.length + ' ملف — مفيش سقف');
  assert.ok(res.safetyBackupPath && fs.existsSync(res.safetyBackupPath), 'نسخة الأمان الجديدة نفسها اتمسحت');
});

await test('M-11ب) نسخ الترقية (pre-migrate) لها نفس السقف', async () => {
  const { backupArchive, work } = loadArchiveModule({ tag: 'm11b' });
  assert.equal(typeof backupArchive.pruneSafetyBackups, 'function', 'مفيش دالة تقليم لنسخ الأمان');
  const dir = path.join(work, 'safety-backups');
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  for (let i = 0; i < 12; i++) {
    const p = path.join(dir, 'pre-migrate-v1-to-v2-2026-01-' + String(i + 1).padStart(2, '0') + '.db');
    fs.writeFileSync(p, 'x');
    const t = (now - (12 - i) * 60000) / 1000;
    fs.utimesSync(p, t, t);
  }
  const removed = backupArchive.pruneSafetyBackups(dir, { keep: 10 });
  const left = fs.readdirSync(dir).filter((n) => n.startsWith('pre-migrate-'));
  console.log('       القياس: pre-migrate الباقية = ' + left.length + '  ·  المحذوف = ' + removed + '  (المطلوب 10 و2)');
  assert.equal(left.length, 10, 'عدد نسخ الترقية الباقية غلط');
  assert.equal(removed, 2, 'عدد المحذوف غلط');
});

await test('M-12) النسخة اللي بتتكتب قبل الاستعادة مشفّرة بمفتاح محلي 0600', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'm12' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const archivePath = await makeSourceArchive(db, backupArchive, work, 'm12');
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-safety' }, userDataDir: userData };
  const res = await backupArchive.restoreBackupArchive(ctx, {
    filePath: archivePath, backupBeforeRestore: true, currentUiPreferences: {}, currentBackupConfig: null
  });
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + JSON.stringify(res.error));
  const safetyPath = res.safetyBackupPath;
  assert.ok(safetyPath && fs.existsSync(safetyPath), 'مفيش مسار نسخة أمان في النتيجة');

  const plain = await backupArchive.verifyBackupArchiveFile(ctx, safetyPath, '');
  // ١٥ ديسمبر: PC-031 نقل المفتاح **بره** مجلد نسخ الأمان إلى `userData/safety-key.bin`
  // (عشان مفيش مفتاح خام جنب النسخة). التست كان بيدوّر في المكان القديم فبيقول «مفيش مفتاح».
  const keyFile = path.join(userData, 'safety-key.bin');
  const keyExists = fs.existsSync(keyFile);
  const keyMode = keyExists ? (fs.statSync(keyFile).mode & 0o777) : 0;
  let withKey = { ok: false };
  if (keyExists && typeof backupArchive.readSafetyKey === 'function') {
    withKey = await backupArchive.verifyBackupArchiveFile(ctx, safetyPath, backupArchive.readSafetyKey(userData));
  }
  console.log('       القياس: فتح النسخة بلا كلمة مرور = ' + (plain.ok ? 'نجح (مكشوفة)' : 'مرفوض')
    + '  ·  مفتاح محلي = ' + (keyExists ? 'موجود' : 'مفيش') + ' بصلاحية ' + keyMode.toString(8)
    + '  ·  فتحها بالمفتاح = ' + (withKey.ok ? 'نجح' : 'فشل'));

  assert.equal(plain.ok, false, 'نسخة الأمان تُفتح بلا كلمة مرور — قاعدة المحل مكشوفة');
  assert.equal(plain.needsPassword === true || plain.wrongPassword === true, true, 'الرفض مش بيقول إن الملف مشفّر');
  assert.equal(keyExists, true, 'مفيش مفتاح محلي — النسخة مشفّرة بمفتاح مش موجود');
  assert.equal(keyMode, 0o600, 'صلاحية ملف المفتاح مش 0600');
  assert.equal(withKey.ok, true, 'البرنامج نفسه مش قادر يفتح نسخته بمفتاحه');
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
