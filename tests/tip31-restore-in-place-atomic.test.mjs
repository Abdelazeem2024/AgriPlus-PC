// ص1 (مرفوع من سكربت المراجعة إلى المدخل الرسمي): الاستعادة ما تكتبش بايتات على القاعدة الحيّة
// في مكانها — التبديل بـrename لملف مرحلي متحقَّق منه، وأي عملية على الحيّ لازم تكون قراءة.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
// البطارية الرسمية ما بتحطّش AGRI_SRC، فالهَارنس بيرجع NOT-RUN (exit 3). الشجرة هنا هي
// المستودع نفسه — فبنحدّدها قبل التحميل بدل ما التيست يعدّي من غير ما يقيس.
process.env.AGRI_SRC = process.env.AGRI_SRC || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { boot, sampleData } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);

test('الاستعادة بتستبدل القاعدة الحيّة بـrename، مش بنسخ/كتابة عليها', async () => {
  const b = boot();
  const db = b.load('db.cjs'); const lic = b.load('license.cjs'); const arc = b.load('backupArchive.cjs');
  const ctx = { dbMod: db, licenseMod: lic, userDataDir: b.userData, appVersion: '1.7.6', appInstallDir: b.installDir };
  db.initDatabase(); db.saveAllData(sampleData(3));
  const bak = path.join(b.tmp, 'good.agpbackup');
  assert.equal((await arc.createBackupArchive(ctx, { destFilePath: bak, isAuto: false, reason: 'manual_export' })).success, true);
  db.saveAllData(sampleData(5));

  const live = path.resolve(db.getDbPath());
  const isLive = (x) => typeof x === 'string' && path.resolve(x) === live;
  const destWrites = [];
  const oc = fs.copyFileSync;
  fs.copyFileSync = function (src, dst, ...r) { if (isLive(dst)) destWrites.push('copyFileSync'); return oc.call(this, src, dst, ...r); };
  const ow = fs.writeFileSync;
  fs.writeFileSync = function (p, ...r) { if (isLive(p)) destWrites.push('writeFileSync'); return ow.call(this, p, ...r); };
  const orn = fs.renameSync;
  fs.renameSync = function (src, dst, ...r) { if (isLive(dst)) destWrites.push('renameSync'); return orn.call(this, src, dst, ...r); };
  let res;
  try {
    res = await arc.restoreBackupArchive(ctx, { filePath: bak, backupBeforeRestore: true });
  } finally {
    fs.copyFileSync = oc; fs.writeFileSync = ow; fs.renameSync = orn;
  }
  assert.equal(res.success, true, 'الاستعادة نفسها فشلت: ' + (res.error || ''));
  assert.deepEqual(destWrites, ['renameSync'], 'فيه كتابة على الملف الحيّ غير الـrename: ' + JSON.stringify(destWrites));
  assert.equal(db.loadAllData().invoices.length, 3, 'البيانات بعد الاستعادة مش هي اللي في النسخة');
});
