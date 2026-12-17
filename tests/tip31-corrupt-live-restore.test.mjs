// ص2 (مرفوع من سكربت المراجعة إلى المدخل الرسمي): القاعدة الحيّة التالفة ما تمنعش شاشة الاستعادة
// بانهيار — بترجع رفضاً مسمّى بالعربي، والملف الحيّ ما بيتغيّرش بايت واحد.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
// البطارية الرسمية ما بتحطّش AGRI_SRC، فالهَارنس بيرجع NOT-RUN (exit 3). الشجرة هنا هي
// المستودع نفسه — فبنحدّدها قبل التحميل بدل ما التيست يعدّي من غير ما يقيس.
process.env.AGRI_SRC = process.env.AGRI_SRC || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { boot, sampleData } = await import(new URL('./helpers/repro/_harness.mjs', import.meta.url).href);

test('قاعدة حيّة تالفة: رفض مسمّى بالعربي، مفيش استثناء، والملف الحيّ زي ما هو', async () => {
  const b = boot();
  const db = b.load('db.cjs'); const lic = b.load('license.cjs'); const arc = b.load('backupArchive.cjs');
  const ctx = { dbMod: db, licenseMod: lic, userDataDir: b.userData, appVersion: '1.7.6', appInstallDir: b.installDir };
  db.initDatabase(); db.saveAllData(sampleData(3));
  const bak = path.join(b.tmp, 'good.agpbackup');
  assert.equal((await arc.createBackupArchive(ctx, { destFilePath: bak, isAuto: false, reason: 'manual_export' })).success, true);

  const live = db.getDbPath();
  db.closeDb();
  for (const s of ['-wal', '-shm']) fs.rmSync(live + s, { force: true });
  const garbage = Buffer.from('THIS IS NOT A SQLITE FILE '.repeat(200));
  fs.writeFileSync(live, garbage);

  let out;
  assert.doesNotThrow(() => {}, 'placeholder');
  out = await arc.inspectBackupArchive(ctx, bak, '');
  assert.equal(out.success, false, 'الفحص ادّعى نجاح على قاعدة حيّة تالفة');
  assert.equal(out.corruptLiveDb, true, 'الرد ما بيقولش إن القاعدة الحيّة هي التالفة');
  assert.match(String(out.error || out.message || ''), /تالف/, 'الرسالة مش مسمّاة بالعربي');

  const after = fs.readFileSync(live);
  assert.equal(after.length, garbage.length, 'حجم الملف الحيّ اتغيّر');
  assert.ok(after.equals(garbage), 'الملف الحيّ اتغيّر بعد الفحص');
});
