/**
 * س2-الحجم — نسخة المحل نفسه بترجع «حجم أكبر من المعلن» فمش قابلة للاستعادة.
 *
 * العيب: رأس المدخل في الأرشيف بيسجّل الحجم من `stat` قبل قراءة الملف. لو الملف المصدر اتغيّر في
 * النافذة دي (لقطة قاعدة بتتكمل، عملية تانية بتكتب، أو كتابة أثناء بناء الأرشيف)، الأرشيف بيطلع
 * سليم المحتوى وبحجم معلن أصغر — والقارئ كان بيرفضه بجملة «ملف النسخة غير سليم — أحد ملفاته يحمل
 * حجماً أكبر من الحجم المعلن له»، على مسار المحل نفسه (inspectBackupArchive مع تأكيد «دي نسختي»).
 * يعني نسخة احتياطية مش قابلة للاستعادة = بيانات ضايعة.
 *
 * الحارس بيعيد إنتاج الحالة بالظبط (حجم معلن أصغر من الفعلي في نفس الأرشيف) ويقيس:
 *   - الفحص بتأكيد المحل: نجح؟ (المطلوب 1)
 *   - جداول مطابقة بعد دورة كاملة: (المطلوب 14/14)
 *   - صفوف ضايعة: (المطلوب 0)
 *   - ومدخل مزوّر فعلاً (بايت متغيّر): لازم يفضل مرفوض (المطلوب 0 = مقبول)
 * + دورة كاملة على نسخة 10 ميجابايت من مسار المحل الحقيقي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const treeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(treeRoot);
const { loadArchiveModule, basePayload } = await import('./helpers/db-harness.mjs');
const require = createRequire(path.join(treeRoot, 'electron', 'backupArchive.cjs'));
const zipUtil = require('./zipUtil.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2-الحجم: الحجم المعلن مقابل الفعلي في نسخة المحل ===\n');

const TABLES = ['customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'stockMovements', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'auditLogs'];

function countsOf(db) {
  const data = db.loadAllData();
  const out = {};
  for (const t of TABLES) out[t] = Array.isArray(data[t]) ? data[t].length : 0;
  return out;
}

/** يقلّل الحجم المعلن لمدخل باسم معيّن في الرأس المحلي وفي الدليل المركزي (نفس ما يفعله كاتب متعجّل). */
function shrinkDeclaredSize(buf, entryName, newSize) {
  const name = Buffer.from(entryName, 'utf8');
  let i = 0, hits = 0;
  while ((i = buf.indexOf(name, i)) !== -1) {
    const lh = i - 30;
    const cd = i - 46;
    if (lh >= 0 && buf.readUInt32LE(lh) === 0x04034b50) { buf.writeUInt32LE(newSize, lh + 22); hits++; }
    if (cd >= 0 && buf.readUInt32LE(cd) === 0x02014b50) { buf.writeUInt32LE(newSize, cd + 24); hits++; }
    i += name.length;
  }
  return hits;
}

async function makeArchive(db, backupArchive, userData, work, tag) {
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-size' }, userDataDir: userData };
  const archivePath = path.join(work, tag + '.agpbackup');
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: archivePath, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + JSON.stringify(made && made.error));
  return { ctx, archivePath };
}

await test('س2-الحجم.1) حجم معلن أصغر من الفعلي: الفحص بتأكيد المحل ينجح والاستعادة كاملة', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'sizefield' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const { ctx, archivePath } = await makeArchive(db, backupArchive, userData, work, 'shrunk');
  const expected = countsOf(db);

  // الأرشيف السليم: الحجم المعلن = الفعلي
  const buf = fs.readFileSync(archivePath);
  const dir = zipUtil.parseZipDirectory(buf);
  const dbEntry = dir.entries.find((e) => e.safeName === 'database/agri-plus.db');
  assert.ok(dbEntry, 'قاعدة البيانات مش في الأرشيف');
  const realSize = dbEntry.uncompSize;
  const shrunk = Math.max(1024, Math.floor(realSize / 3));
  const hits = shrinkDeclaredSize(buf, 'database/agri-plus.db', shrunk);
  assert.ok(hits >= 2, 'مقدرتش أعدّل الحجم المعلن (hits=' + hits + ')');
  fs.writeFileSync(archivePath, buf);

  const insp = await backupArchive.inspectBackupArchive(ctx, archivePath, '', true);
  console.log('       القياس: المعلن ' + shrunk + ' / الفعلي ' + realSize + ' بايت'
    + ' · الفحص بتأكيد المحل = ' + (insp.success ? 'نجح' : 'مرفوض')
    + ' · الجملة: ' + String(insp.error || '-').slice(0, 70));
  assert.equal(insp.success, true, 'نسخة المحل مرفوضة بعد تأكيده إنها نسخته: ' + String(insp.error || ''));

  const restored = await backupArchive.restoreBackupArchive(ctx, {
    filePath: archivePath, ownArchiveConfirmed: true, backupBeforeRestore: true,
    currentUiPreferences: {}, currentBackupConfig: null
  });
  const after = countsOf(db);
  const mismatched = TABLES.filter((t) => after[t] !== expected[t]);
  const lost = TABLES.reduce((s, t) => s + Math.max(0, expected[t] - after[t]), 0);
  console.log('       القياس: الاستعادة = ' + (restored.success ? 'نجحت' : 'فشلت')
    + ' · جداول مطابقة = ' + (TABLES.length - mismatched.length) + '/' + TABLES.length
    + ' · صفوف ضايعة = ' + lost
    + (restored.error ? ' · ' + String(restored.error).slice(0, 90) : ''));
  assert.equal(restored.success, true, 'الاستعادة فشلت: ' + JSON.stringify(restored.error || restored));
  assert.equal(mismatched.length, 0, 'جداول مختلفة بعد الاستعادة: ' + mismatched.join(' · '));
  assert.equal(lost, 0, 'صفوف ضاعت: ' + lost);
});

await test('س2-الحجم.2) مدخل مزوّر فعلاً (بايت متغيّر) يفضل مرفوض — الإصلاح مش فتح باب', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'tamper' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const { ctx, archivePath } = await makeArchive(db, backupArchive, userData, work, 'tampered');
  const buf = fs.readFileSync(archivePath);
  const dir = zipUtil.parseZipDirectory(buf);
  const dbEntry = dir.entries.find((e) => e.safeName === 'database/agri-plus.db');
  // بايت واحد في نص بيانات القاعدة داخل الأرشيف
  const pos = dbEntry.dataStart + Math.floor(dbEntry.compSize / 2);
  buf[pos] = buf[pos] ^ 0xff;
  fs.writeFileSync(archivePath, buf);

  const insp = await backupArchive.inspectBackupArchive(ctx, archivePath, '', true);
  console.log('       القياس: أرشيف متغيّر اتقبل = ' + (insp.success ? 1 : 0) + '  (المطلوب 0)'
    + ' · الجملة: ' + String(insp.error || '-').slice(0, 70));
  assert.equal(insp.success, false, 'أرشيف اتغيّر بايت فيه اتقبل — الإصلاح فتح باب');
});

await test('س2-الحجم.3) دورة كاملة على نسخة 10 ميجابايت من مسار المحل (فحص بتأكيد + استعادة)', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'tenmb' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const conn = db.initDatabase();
  const insert = conn.prepare(`INSERT INTO stock_movements (id, product_id, product_name, type, quantity, reference, date, notes)
    VALUES (?, ?, ?, 'out', 1, ?, '2026-12-11', 'guard')`);
  const target = 10 * 1024 * 1024;
  // إدخالات بدفعات داخل معاملة: صف-بصف كان بيعلّق الحارس دقائق (fsync لكل صف).
  let i = 0;
  const dbSize = () => {
    try { conn.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* لا WAL */ }
    return fs.statSync(db.getDbPath()).size;
  };
  while (dbSize() < target && i < 400000) {
    conn.exec('BEGIN');
    try {
      for (let k = 0; k < 5000 && i < 400000; k++, i++) insert.run('sm-g-' + i, 'p1', 'مبيد تجريبي', 'INV-G-' + i);
      conn.exec('COMMIT');
    } catch (e) { try { conn.exec('ROLLBACK'); } catch { /* لا */ } throw e; }
  }
  const dbMb = fs.statSync(db.getDbPath()).size / 1048576;
  const { ctx, archivePath } = await makeArchive(db, backupArchive, userData, work, 'tenmb');
  const expected = countsOf(db);

  const insp = await backupArchive.inspectBackupArchive(ctx, archivePath, '', true);
  assert.equal(insp.success, true, 'فحص نسخة 10 ميجا فشل: ' + String(insp.error || ''));
  const restored = await backupArchive.restoreBackupArchive(ctx, {
    filePath: archivePath, ownArchiveConfirmed: true, backupBeforeRestore: true,
    currentUiPreferences: {}, currentBackupConfig: null
  });
  const after = countsOf(db);
  const mismatched = TABLES.filter((t) => after[t] !== expected[t]);
  const lost = TABLES.reduce((s, t) => s + Math.max(0, expected[t] - after[t]), 0);
  console.log('       القياس: قاعدة ' + dbMb.toFixed(1) + ' م.ب · أرشيف '
    + (fs.statSync(archivePath).size / 1048576).toFixed(2) + ' م.ب · فحص = ' + (insp.success ? 'نجح' : 'فشل')
    + ' · استعادة = ' + (restored.success ? 'نجحت' : 'فشلت')
    + ' · جداول مطابقة = ' + (TABLES.length - mismatched.length) + '/' + TABLES.length
    + ' · صفوف ضايعة = ' + lost);
  assert.equal(restored.success, true, 'استعادة نسخة 10 ميجا فشلت: ' + String(restored.error || ''));
  assert.equal(mismatched.length, 0, 'جداول مختلفة: ' + mismatched.join(' · '));
  assert.equal(lost, 0, 'صفوف ضاعت: ' + lost);
});

await test('س2-الحجم.4) الملف بيتغيّر بين القياس والقراءة: الأرشيف بيتكتب بالحجم الحقيقي', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'writer' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const { ctx } = await makeArchive(db, backupArchive, userData, work, 'writer-ok');
  const badPath = path.join(work, 'writer-bad.agpbackup');

  // statSync بيبلّغ حجماً أصغر مرة واحدة للملف المصدر: نفس اللي بيحصل لما الملف يتغيّر بين
  // القياس والقراءة (لقطة قاعدة بتتكمل / عملية تانية بتكتب). الكاتب الصح بيسجّل ما اتقرأ فعلاً.
  const origStat = fs.statSync;
  let lied = false;
  fs.statSync = function (target, ...rest) {
    const st = origStat.call(fs, target, ...rest);
    if (!lied && String(target).endsWith('agri-plus.db') && st && typeof st.size === 'number') {
      lied = true;
      return { size: Math.max(1, st.size - 4096), isFile: () => true, isDirectory: () => false, mtimeMs: st.mtimeMs };
    }
    return st;
  };
  let threw = null;
  try { await backupArchive.createBackupArchive(ctx, { destFilePath: badPath }); }
  catch (e) { threw = e; }
  finally { fs.statSync = origStat; }
  assert.equal(threw, null, 'النسخة اترفضت رغم إن الكاتب يقدر يسجّل الحجم الحقيقي: ' + String(threw && threw.message));

  const insp = await backupArchive.inspectBackupArchive(ctx, badPath, '', true);
  const tc = (insp && insp.tableCounts) || {};
  console.log('       القياس: الأرشيف اللي اتكتب وstat بيكذب = ' + (insp.success ? 'سليم' : 'مرفوض')
    + ' · فواتير = ' + (tc.invoices === undefined ? '-' : tc.invoices)
    + ' · الجملة: ' + String(insp.error || '-').slice(0, 60));
  assert.equal(insp.success, true, 'الأرشيف اتكتب بحجم معلن غلط (المصدر: stat القديم): ' + String(insp.error || ''));
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
