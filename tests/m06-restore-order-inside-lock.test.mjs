/**
 * AG-P2-M06 — ترتيب الاستعادة جوا نفس القفل: قفل الكتابة ← لقطة الرجوع ← نسخة الأمان ← الاستبدال.
 *
 * العيب اللي قاسه المراجع: حفظ يقع بين لقطة الرجوع والاستبدال كان يُقبل، ويُقال للمحل «تم»،
 * ثم يُمحى بالاستعادة ولا يوجد في اللقطة ولا في النسخة. الإصلاح (نقل `setWriteLock(true)` قبل
 * اللقطة) موجود في الشجرة — والباقي كان **إثبات الترتيب** لا كوده. الحارس ده بيثبّت الترتيب
 * بالأرقام: رقم أول حدث قفل، ورقم اللقطة، ورقم نسخة الأمان، وهل القفل كان ممسوكًا في كل خطوة.
 *
 * الترتيب الصحيح (المقاس هنا) على نسخة 1.7.22:
 *   setWriteLock(true) < createConsistentSnapshot(rollback) < mkdtemp(agriplus-export- = نسخة الأمان)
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

console.log('\n=== M-06: ترتيب الاستعادة جوا القفل ===\n');

await test('M-06) قفل الكتابة قبل لقطة الرجوع، ونسخة الأمان بعدهما، والقفل ممسوك في الكل', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'm06' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);

  const events = [];
  let locked = false;
  const dbMod = Object.create(db);
  dbMod.setWriteLock = (v) => { locked = !!v; events.push({ ev: v ? 'lock_on' : 'lock_off', locked }); return db.setWriteLock(v); };
  dbMod.createConsistentSnapshot = async (dest) => {
    events.push({ ev: 'snapshot', locked, dest: path.basename(String(dest)) });
    return db.createConsistentSnapshot(dest);
  };

  const ctx = { dbMod, licenseMod: { getMachineId: () => 'machine-order' }, userDataDir: userData };
  const archivePath = path.join(work, 'order-source.agpbackup');
  const made = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'machine-order' }, userDataDir: userData },
    { destFilePath: archivePath, reason: 'manual' }
  );
  assert.equal(made.success, true, 'تعذّر تجهيز نسخة المصدر');

  // الهوك يتثبت بعد تجهيز نسخة المصدر: مجلد agriplus-export- التاني هو نسخة الأمان بتاعتنا.
  const origMkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (prefix, ...rest) => {
    const dir = origMkdtemp(prefix, ...rest);
    const p = String(prefix);
    if (p.includes('agriplus-export-')) events.push({ ev: 'safety_backup', locked });
    else if (p.includes('agriplus-restore-')) events.push({ ev: 'restore_stage', locked });
    return dir;
  };

  let res;
  try {
    res = await backupArchive.restoreBackupArchive(ctx, {
      filePath: archivePath, backupBeforeRestore: true, currentUiPreferences: {}, currentBackupConfig: null
    });
  } finally { fs.mkdtempSync = origMkdtemp; }

  const iLock = events.findIndex((e) => e.ev === 'lock_on');
  const iSnap = events.findIndex((e) => e.ev === 'snapshot');
  const iSafety = events.findIndex((e) => e.ev === 'safety_backup');
  console.log('       القياس: ترتيب الأحداث = lock_on@' + iLock + ' < snapshot@' + iSnap + ' < safety@' + iSafety
    + '  ·  لقطة غير مقفولة = ' + events.filter((e) => e.ev === 'snapshot' && !e.locked).length
    + '  ·  نسخة أمان غير مقفولة = ' + events.filter((e) => e.ev === 'safety_backup' && !e.locked).length);

  assert.equal(res.success, true, 'الاستعادة فشلت: ' + JSON.stringify(res.error));
  assert.notEqual(iLock, -1, 'مفيش قفل كتابة في المسار كله');
  assert.notEqual(iSnap, -1, 'مفيش لقطة رجوع في المسار');
  assert.notEqual(iSafety, -1, 'مفيش نسخة أمان في المسار');
  assert.ok(iLock < iSnap, 'لقطة الرجوع اتعملت قبل قفل الكتابة — حفظ في النافذة دي يُقبل ثم يُمحى');
  assert.ok(iSnap < iSafety, 'نسخة الأمان اتعملت قبل لقطة الرجوع — الترتيب المطلوب: لقطة الرجوع ثم النسخة');
  assert.equal(events.filter((e) => e.ev === 'snapshot' && !e.locked).length, 0, 'لقطة رجوع اتعملت والقفل مفتوح');
  assert.equal(events.filter((e) => e.ev === 'safety_backup' && !e.locked).length, 0, 'نسخة أمان اتعملت والقفل مفتوح');
  const lockOffBeforeSafety = events.slice(0, iSafety).filter((e) => e.ev === 'lock_off').length;
  assert.equal(lockOffBeforeSafety, 0, 'القفل اتفك ' + lockOffBeforeSafety + ' مرة قبل نسخة الأمان');
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
