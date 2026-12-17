/**
 * المرحلة 1 — البند ص12: تصدير النسخة الاحتياطية بلا حاجز متانة.
 *
 * zipUtil.writeZipFile كان writeFileSync ثم rename مباشرة: الملف يُعلن «نسخة» قبل أن يُسلَّم إلى القرص،
 * وانقطاع الكهرباء بعد الـrename يترك اسماً بلا محتوى. القاعدة: fsync على الملف المؤقت قبل الـrename،
 * وfsync على المجلد بعده. والاختبار يثبت الشكل أيضاً: قتل العملية في منتصف الكتابة لا يترك نصف ملف
 * مكان النسخة القديمة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص12: حاجز متانة على التصدير ===\n');

await test('ص12.1 fsync على الأرشيف المؤقت قبل الـrename، وfsync على المجلد بعده', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 's12a' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-1' }, userDataDir: userData };
  const dest = path.join(work, 'out', 'nightly.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  const events = [];
  const fdPath = new Map();
  const realOpen = fs.openSync, realFsync = fs.fsyncSync, realClose = fs.closeSync,
        realRename = fs.renameSync, realWrite = fs.writeFileSync, realWriteSync = fs.writeSync;
  fs.openSync = function (p, ...rest) { const fd = realOpen.call(fs, p, ...rest); try { fdPath.set(fd, String(p)); } catch { /* ignore */ } return fd; };
  fs.fsyncSync = function (fd) { events.push({ op: 'fsync', p: fdPath.get(fd) || '?' }); return realFsync.call(fs, fd); };
  fs.closeSync = function (fd) { fdPath.delete(fd); return realClose.call(fs, fd); };
  fs.renameSync = function (a, b) { events.push({ op: 'rename', from: String(a), to: String(b) }); return realRename.call(fs, a, b); };
  fs.writeFileSync = function (p, ...rest) { if (String(p).startsWith(dest)) events.push({ op: 'write', p: String(p) }); return realWrite.call(fs, p, ...rest); };
  // AG-P1-س2 (الذاكرة): الكتابة صارت على قطع عبر fs.writeSync على واصف الملف، لا writeFileSync واحدة.
  fs.writeSync = function (fd, ...rest) { const p = fdPath.get(fd); if (p && String(p).startsWith(dest)) events.push({ op: 'write', p: String(p) }); return realWriteSync.call(fs, fd, ...rest); };
  let made;
  try {
    made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, reason: 'manual' });
  } finally {
    fs.openSync = realOpen; fs.fsyncSync = realFsync; fs.closeSync = realClose; fs.renameSync = realRename; fs.writeFileSync = realWrite; fs.writeSync = realWriteSync;
  }
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + JSON.stringify(made));
  const writeIdx = events.findIndex((e) => e.op === 'write' && e.p.startsWith(dest + '.tmp-'));
  const fileSyncIdx = events.findIndex((e) => e.op === 'fsync' && e.p === events[writeIdx < 0 ? 0 : writeIdx].p);
  const renameIdx = events.findIndex((e) => e.op === 'rename' && e.to === dest);
  assert.notEqual(writeIdx, -1, 'لم تُرصد كتابة الأرشيف المؤقت');
  assert.notEqual(renameIdx, -1, 'لم يُرصد الـrename إلى المسار النهائي');
  assert.notEqual(fileSyncIdx, -1, 'لا fsync على ملف الأرشيف المؤقت — الكتابة لم تُسلَّم إلى القرص قبل الـrename');
  assert.ok(fileSyncIdx < renameIdx, 'الـfsync على الملف جاء بعد الـrename');
  const dirSyncIdx = events.findIndex((e, i) => i > renameIdx && e.op === 'fsync' && e.p === path.dirname(dest));
  assert.notEqual(dirSyncIdx, -1, 'لا fsync على المجلد بعد الـrename — الاسم نفسه قد يضيع عند الانقطاع');
});

await test('ص12.2 قتل العملية في منتصف الكتابة لا يترك نصف ملف مكان النسخة القديمة', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 's12b' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-1' }, userDataDir: userData };
  const dest = path.join(work, 'crash', 'nightly.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const oldBytes = Buffer.from('PK\u0003\u0004old-archive-bytes');
  fs.writeFileSync(dest, oldBytes);

  const script = path.join(work, 'crash-export.mjs');
  fs.writeFileSync(script, `
    import fs from 'node:fs';
    import path from 'node:path';
    import { loadArchiveModule, basePayload } from ${JSON.stringify(new URL('./helpers/db-harness.mjs', import.meta.url).href)};
    const { db, backupArchive, userData } = loadArchiveModule({ tag: 's12crash' });
    db.saveAllData(basePayload(), { replaceAll: true });
    const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-1' }, userDataDir: userData };
    const realWrite = fs.writeFileSync;
    fs.writeFileSync = function (p, data, ...rest) {
      if (String(p).startsWith(${JSON.stringify(dest)})) {
        realWrite.call(fs, p, Buffer.from(data).subarray(0, Math.floor(Buffer.from(data).length / 2)));
        process.kill(process.pid, 'SIGKILL');
      }
      return realWrite.call(fs, p, data, ...rest);
    };
    // AG-P1-س2 (الذاكرة): الأرشيف يُكتب الآن على قطع عبر fs.writeSync على واصف الملف، فالقتل يقع
    // في أول قطعة تُكتب على ملف الأرشيف المؤقت — نفس اللحظة المقصودة: نصف ملف، لا rename.
    const realOpenSync = fs.openSync;
    const realWriteSync = fs.writeSync;
    const fdPaths = new Map();
    fs.openSync = function (p, ...rest) { const fd = realOpenSync.call(fs, p, ...rest); try { fdPaths.set(fd, String(p)); } catch { /* ignore */ } return fd; };
    fs.writeSync = function (fd, ...rest) {
      const p = fdPaths.get(fd) || '';
      if (String(p).startsWith(${JSON.stringify(dest)}) && String(p).includes('.tmp-')) process.kill(process.pid, 'SIGKILL');
      return realWriteSync.call(fs, fd, ...rest);
    };
    await backupArchive.createBackupArchive(ctx, { destFilePath: ${JSON.stringify(dest)}, reason: 'manual' });
    process.exit(0);
  `);
  const res = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(res.signal, 'SIGKILL', 'الطفل لم يُقتل كما هو مقصود: ' + (res.signal || res.status) + ' ' + (res.stderr || '').slice(0, 200));
  assert.deepEqual(fs.readFileSync(dest), oldBytes, 'النسخة القديمة تغيّرت رغم انقطاع العملية');
  const tmpLeft = fs.readdirSync(path.dirname(dest)).filter((f) => f.includes('.tmp-'));
  assert.equal(fs.readFileSync(dest).length, oldBytes.length, 'طول الملف النهائي تغيّر');
  assert.ok(tmpLeft.length <= 1, 'بقايا مؤقتة أكثر من المتوقع: ' + tmpLeft.join(','));
});


await test('ص12.3 تعذّر التثبيت لا يُفشل التصدير لكنه يترك أثراً في السجل', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 's12c' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-1' }, userDataDir: userData };
  const dest = path.join(work, 'nosync', 'nightly.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const logged = [];
  const realError = console.error, realOpen = fs.openSync;
  console.error = (...a) => { logged.push(a.map(String).join(' ')); };
  fs.openSync = function (p, ...rest) {
    // 'r+' هو نداء التثبيت وحده؛ لا نلمس 'w' الذي يستعمله writeFileSync داخلياً
    if (String(p).startsWith(dest) && String(p).includes('.tmp-') && rest[0] === 'r+') {
      throw new Error('EACCES: simulated sync failure');
    }
    return realOpen.call(fs, p, ...rest);
  };
  let made;
  try { made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, reason: 'manual' }); }
  finally { console.error = realError; fs.openSync = realOpen; }
  assert.equal(made.success, true, 'التصدير فشل بسبب نداء التثبيت: ' + JSON.stringify(made));
  assert.equal(fs.existsSync(dest), true, 'الأرشيف غير موجود بعد تصدير ناجح');
  const trace = logged.join('\n');
  assert.match(trace, /تعذّر تثبيت الأرشيف/, 'فشل التثبيت مرّ صامتاً — لا أثر في السجل');
  assert.ok(trace.includes(dest), 'الأثر لا يذكر مسار الأرشيف: ' + trace.slice(0, 200));
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
