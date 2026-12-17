// ص1 (مسار JSON): الكتابة على القاعدة الحيّة في مكانها — لو فشلت في نصّها، الملف القديم يرجع كامل.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
// البطارية الرسمية ما بتحطّش AGRI_SRC ⇒ الهَارنس بيرجع NOT-RUN (exit 3) والتيست ما بيقيسش.
process.env.AGRI_SRC = process.env.AGRI_SRC || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { boot, sampleData } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);

test('JSON restore that fails mid-write rolls the live DB back to its pre-restore rows', async () => {
  const b = boot();
  const db = b.load('db.cjs');
  const lic = b.load('license.cjs');
  const arc = b.load('backupArchive.cjs');
  const ctx = { dbMod: db, licenseMod: lic, userDataDir: b.userData, appVersion: '1.7.6', appInstallDir: b.installDir };

  db.initDatabase();
  const before = sampleData(5);
  db.saveAllData(before);
  const live = db.getDbPath();

  // ملف JSON قديم (3 فواتير) — أقل من اللي على الجهاز
  const jsonPath = path.join(b.tmp, 'old.json');
  fs.writeFileSync(jsonPath, JSON.stringify(sampleData(3)), 'utf8');

  // القرص بيمتلئ في نصّ الكتابة: الحفظ بيرمي
  const realSave = db.saveAllData;
  db.saveAllData = () => { throw new Error('disk full (simulated)'); };

  let res;
  try {
    res = await arc.restoreBackupArchive(ctx, { filePath: jsonPath, backupBeforeRestore: false });
  } finally {
    db.saveAllData = realSave;
  }

  assert.equal(res.success, false, 'restore must report failure, not success');
  assert.equal(res.rolledBack, true, 'restore must say the live DB was rolled back');
  assert.match(String(res.error), /رجّعنا قاعدة البيانات/, 'the message names the rollback');

  const after = db.loadAllData();
  assert.equal(after.invoices.length, 5, 'the 5 pre-restore invoices are still there (nothing lost)');
  assert.ok(fs.existsSync(live), 'live DB file still exists');
});
