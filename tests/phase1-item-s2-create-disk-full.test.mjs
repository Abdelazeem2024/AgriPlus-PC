/**
 * س2 (الإنشاء): لا نسخة تبدأ على قرص لا يكفيها، ولا نص إنجليزي من محرك SQLite يصل المحل.
 *
 * العيب: النسخة كانت تبدأ، تنمو اللقطة، ثم يصطدم محرك SQLite بالقرص الممتلئ فيرمي
 * «database or disk is full» أو «disk I/O error» — نصاً إنجليزياً يقرأه صاحب المحل في منتصف
 * العملية، بعد أن يكون الملف الناقص قد كُتب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: مساحة القرص في مسار الإنشاء ===\n');

const MB = 1024 * 1024;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-create-disk-'));
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'createdisk', work });

try {
  db.saveAllData(basePayload(), { replaceAll: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'cd' }, userDataDir: userData };

  await test('س2ك.1 قرص لا يكفي: رفض قبل البدء، رسالة عربية بالأرقام، ولا ملف ناقص', async () => {
    const dest = path.join(work, 'nospace.agpbackup');
    process.env.AGRI_DISK_FREE_OVERRIDE = String(1024 * 1024); // 1 م.ب متاحة فقط
    let msg = '';
    try {
      await backupArchive.createBackupArchive(ctx, { destFilePath: dest, password: '', reason: 'manual' });
    } catch (e) { msg = String(e && e.message || e); }
    finally { delete process.env.AGRI_DISK_FREE_OVERRIDE; }
    assert.match(msg, /المساحة الحرة|مساحة القرص/, 'الرسالة لا تقول إن المساحة هي المشكلة: ' + msg);
    assert.doesNotMatch(msg, /disk|full|SQLITE|ENOSPC/i, 'نص إنجليزي أو رمز في رسالة المحل: ' + msg);
    assert.equal(fs.existsSync(dest), false, 'ملف النسخة اتعمل رغم الرفض');
    const leftovers = fs.readdirSync(work).filter((f) => f.includes('nospace'));
    assert.deepEqual(leftovers, [], 'بقايا ملفات من نسخة مرفوضة: ' + leftovers.join(', '));
  });

  await test('س2ك.2 خطأ محرك SQLite الإنجليزي يُترجم: «database or disk is full»', async () => {
    const dest = path.join(work, 'sqlitefull.agpbackup');
    const brokenCtx = {
      ...ctx,
      dbMod: {
        ...db,
        createConsistentSnapshot: async () => { throw new Error('database or disk is full'); }
      }
    };
    let msg = '';
    try {
      await backupArchive.createBackupArchive(brokenCtx, { destFilePath: dest, password: '', reason: 'manual' });
    } catch (e) { msg = String(e && e.message || e); }
    assert.match(msg, /مساحة القرص/, 'الرسالة لا تقول إن المساحة هي المشكلة: ' + msg);
    assert.doesNotMatch(msg, /database or disk is full|disk is full/i, 'النص الإنجليزي وصل المحل كما هو: ' + msg);
    assert.equal(fs.existsSync(dest), false, 'ملف النسخة اتعمل رغم الفشل');
  });

  await test('س2ك.3 خطأ القرص الإنجليزي يُترجم: «disk I/O error»', async () => {
    const dest = path.join(work, 'ioerr.agpbackup');
    const brokenCtx = {
      ...ctx,
      dbMod: {
        ...db,
        createConsistentSnapshot: async () => { throw new Error('disk I/O error'); }
      }
    };
    let msg = '';
    try {
      await backupArchive.createBackupArchive(brokenCtx, { destFilePath: dest, password: '', reason: 'manual' });
    } catch (e) { msg = String(e && e.message || e); }
    assert.match(msg, /القرص/, 'الرسالة لا تذكر القرص: ' + msg);
    assert.doesNotMatch(msg, /disk I\/O error|SQLITE_IOERR/i, 'النص الإنجليزي وصل المحل كما هو: ' + msg);
    assert.equal(fs.existsSync(dest), false, 'ملف النسخة اتعمل رغم الفشل');
  });

  await test('س2ك.4 المساحة الكافية: النسخة تُنشأ كالمعتاد (الحاجز لا يمنع المشروع)', async () => {
    const dest = path.join(work, 'ok.agpbackup');
    const made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, password: '', reason: 'manual' });
    assert.equal(made.success, true, made && made.error);
    assert.ok(fs.statSync(dest).size > 0);
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
