/**
 * س2 (ب): اسم ZIP64 يصل إلى المحل في كل مسار يراه — الفحص والاستعادة معاً.
 *
 * العيب: قارئ الملف كان يعرف ZIP64، وقارئ الذاكرة (الذي يمرّ به الفحص) لم يكن يفحصه أصلاً،
 * ورسالة ZIP64 كانت تُلفّ في «ملف النسخة تالف أو ليس أرشيفاً قياسياً». المحل يقرأ «تالف»
 * فيظن أن نسخته خربت، والحقيقة أن صيغتها لا تُقرأ هنا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const zipUtil = require('../electron/zipUtil.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2 (ب): اسم ZIP64 في كل مسار يراه المحل ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-zip64-msg-'));

/** يحوّل أرشيفاً سليماً إلى أرشيف ZIP64 حقيقي: سجل موضعه قبل EOCD. */
function asZip64(srcPath, destPath) {
  const bytes = fs.readFileSync(srcPath);
  const eocd = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(eocd), 0x06054b50, 'ذيل الأرشيف ليس EOCD');
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  fs.writeFileSync(destPath, Buffer.concat([bytes.subarray(0, eocd), locator, bytes.subarray(eocd)]));
  return destPath;
}

try {
  const { db, backupArchive, userData } = loadArchiveModule({ tag: 'zip64msg', work });
  db.saveAllData(basePayload(), { replaceAll: true });
  const goodPath = path.join(work, 'good.agpbackup');
  const made = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'z64' }, userDataDir: userData },
    { destFilePath: goodPath, password: '', reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + (made && made.error));
  const z64Path = asZip64(goodPath, path.join(work, 'z64.agpbackup'));
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'z64' }, userDataDir: userData };

  await test('س2ب.1 قارئ الذاكرة يعرف ZIP64 كما يعرفه قارئ الملف، والصنف واحد', () => {
    const fromFile = (() => { try { zipUtil.parseZipDirectoryFromFile(z64Path); return null; } catch (e) { return e; } })();
    const fromMem = (() => { try { zipUtil.parseZipDirectory(fs.readFileSync(z64Path)); return null; } catch (e) { return e; } })();
    assert.ok(fromFile, 'قارئ الملف قبل ZIP64');
    assert.ok(fromMem, 'قارئ الذاكرة قرأ ZIP64 كأنه سليم — أرقام مقصوصة بلا كلمة');
    assert.equal(fromMem.code, 'ZIP64', 'الصنف ليس ZIP64: ' + fromMem.code);
    assert.match(String(fromMem.message), /ZIP64/);
    assert.equal(fromMem.message, fromFile.message, 'رسالتان مختلفتان لنفس الحالة');
  });

  await test('س2ب.2 الفحص: جملة ZIP64 تصل كما هي، لا «تالف» ولا «ليس أرشيفاً قياسياً»', async () => {
    const res = await backupArchive.inspectBackupArchive(ctx, z64Path, '');
    assert.equal(res.success, false, 'الفحص قَبِل أرشيف ZIP64');
    const msg = String(res.error || '');
    assert.match(msg, /ZIP64/, 'الرسالة لا تسمّي ZIP64: ' + msg);
    assert.doesNotMatch(msg, /تالف|ليس أرشيفاً/, 'اسم ZIP64 لُفّ في كلمة تلف: ' + msg);
  });

  await test('س2ب.3 الاستعادة: نفس الجملة، والبيانات الحية لا تُمس', async () => {
    const before = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
    const res = await backupArchive.restoreBackupArchive(ctx, { filePath: z64Path, password: '', backupBeforeRestore: true });
    assert.equal(res.success, false, 'الاستعادة مضت بأرشيف ZIP64');
    const msg = String(res.error || '');
    assert.match(msg, /ZIP64/, 'الرسالة لا تسمّي ZIP64: ' + msg);
    assert.doesNotMatch(msg, /تالف|ليس أرشيفاً/, 'اسم ZIP64 لُفّ في كلمة تلف: ' + msg);
    assert.equal(Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n), before, 'البيانات تغيّرت رغم الرفض');
  });

  await test('س2ب.4 التحقق بعد التصدير يسمّي ZIP64 أيضاً', async () => {
    const res = await backupArchive.verifyBackupArchiveFile(ctx, z64Path, '');
    assert.equal(res.ok, false, 'التحقق قَبِل أرشيف ZIP64');
    const msg = String(res.error || '');
    assert.match(msg, /ZIP64/, 'الرسالة لا تسمّي ZIP64: ' + msg);
    assert.doesNotMatch(msg, /تالف|ليس أرشيفاً/, 'اسم ZIP64 لُفّ في كلمة تلف: ' + msg);
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
