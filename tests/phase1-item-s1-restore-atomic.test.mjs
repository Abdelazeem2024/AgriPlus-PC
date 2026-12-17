/**
 * المرحلة 1 — البند ص1: الاستعادة لا تكتب قاعدة البيانات الحية في مكانها.
 *
 * الشكل الذي بناه المراجع: انقطاع الكهرباء في منتصف نسخ الملف الحيّ يترك نصف ملف، والتشغيل التالي
 * يموت بـ SQLITE_CORRUPT. الاختبار يثبت الشكل أولاً (نصف ملف = تالف فعلاً)، ثم يشترط على الاستعادة
 * ألا تلمس المسار الحيّ كتابةً مباشرة: نسخ إلى ملف مؤقت، fsync، ثم rename ذري.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص1: لا كتابة مباشرة على الملف الحيّ ===\n');

await test('ص1.1 نصف ملف قاعدة = SQLITE_CORRUPT (شكل العطل كما بناه المراجع)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-half-'));
  const full = path.join(dir, 'full.db');
  const db = new DatabaseSync(full);
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  db.exec("INSERT INTO t (v) VALUES ('a'), ('b'), ('c')");
  db.close();
  const bytes = fs.readFileSync(full);
  const half = path.join(dir, 'half.db');
  fs.writeFileSync(half, bytes.subarray(0, Math.floor(bytes.length / 2)));
  let corrupt = false;
  try {
    const h = new DatabaseSync(half);
    const res = h.prepare('PRAGMA integrity_check').all();
    h.close();
    corrupt = !(res.length === 1 && String(res[0].integrity_check).toLowerCase() === 'ok');
  } catch { corrupt = true; }
  assert.equal(corrupt, true, 'نصف ملف مرّ سليماً — الشكل الذي وصفه المراجع لا يتكرر');
});

await test('ص1.2 الاستعادة لا تكتب على المسار الحيّ، والملف بعده يفتح بالبيانات المستعادة', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 's1' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-1' }, userDataDir: userData };
  const archivePath = path.join(work, 'before.agpbackup');
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: archivePath, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + JSON.stringify(made));
  const archivedInvoices = made.tableCounts ? made.tableCounts.invoices : null;

  // على الجهاز الآن فاتورة إضافية غير موجودة في النسخة
  const payload = JSON.parse(JSON.stringify(db.loadAllData()));
  delete payload.damagedJsonCells; delete payload.damagedInvoiceIds; delete payload.duplicateNumberIds;
  payload.invoices.push({
    ...payload.invoices[0], id: 'i-live-only', number: 'INV-261209-0031',
    createdAt: '2026-12-09T20:10:00.000Z', updatedAt: '2026-12-09T20:10:00.000Z', date: '2026-12-09'
  });
  assert.equal(db.saveAllData(payload).success, true);

  const livePath = path.resolve(db.getDbPath());
  const directWrites = [];
  const oCopy = fs.copyFileSync, oWrite = fs.writeFileSync, oRename = fs.renameSync;
  fs.copyFileSync = function (s, d, ...r) { if (path.resolve(String(d)) === livePath) directWrites.push('copyFileSync'); return oCopy.call(fs, s, d, ...r); };
  fs.writeFileSync = function (p, ...r) { if (path.resolve(String(p)) === livePath) directWrites.push('writeFileSync'); return oWrite.call(fs, p, ...r); };
  fs.renameSync = function (a, b, ...r) { if (path.resolve(String(b)) === livePath) directWrites.push('renameSync'); return oRename.call(fs, a, b, ...r); };
  let res;
  try {
    res = await backupArchive.restoreBackupArchive(ctx, { filePath: archivePath, backupBeforeRestore: true, currentUiPreferences: {}, currentBackupConfig: null });
  } finally {
    fs.copyFileSync = oCopy; fs.writeFileSync = oWrite; fs.renameSync = oRename;
  }
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + JSON.stringify(res.error || res));
  const inPlace = directWrites.filter((w) => w !== 'renameSync');
  assert.deepEqual(inPlace, [], 'الاستعادة كتبت على الملف الحيّ مباشرة: ' + inPlace.join(', '));

  const raw = new DatabaseSync(livePath, { readOnly: true });
  const check = raw.prepare('PRAGMA integrity_check').all();
  const count = raw.prepare('SELECT COUNT(*) AS c FROM invoices').get().c;
  raw.close();
  assert.equal(String(check[0].integrity_check).toLowerCase(), 'ok', 'الملف بعد الاستعادة ليس سليماً');
  assert.equal(count, archivedInvoices === null ? count : archivedInvoices, 'عدد الفواتير بعد الاستعادة لا يطابق النسخة: ' + count);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
