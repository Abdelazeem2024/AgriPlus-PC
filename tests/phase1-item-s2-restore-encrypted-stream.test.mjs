/**
 * س2: استرجاع أرشيف **مشفّر** بالمسار المتدفق — القاعدة تُفكّ إلى القرص، لا في الذاكرة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: استرجاع مشفّر بالتدفق ===\n');

const BULK_MB = 96;
// قرار main ١٦ ديسمبر: الحد ١٥٠ م.ب اتشال (أصغر من أي قاعدة حقيقية). الحارس بيقيس النموذج المقاس:
// ذروة ≈ ١١٠ + ٢×حجم القاعدة، بهامش ١٥٪ — فأي نسخة زيادة بتحمّره.
const PEAK_MODEL_MB = (dbMb) => 110 + 2 * dbMb;
const PEAK_LIMIT_MB = Math.round(PEAK_MODEL_MB(BULK_MB) * 1.15);
const PASSWORD = 'كلمة-سر-النسخة-99';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-enc-restore-'));
let archivePath = '';
let expectedInvoices = 0;

async function buildEncryptedArchive() {
  const { db, backupArchive, userData } = loadArchiveModule({ tag: 'encbuild', work });
  db.saveAllData(basePayload(), { replaceAll: true });
  const conn = db.initDatabase();
  conn.exec('CREATE TABLE IF NOT EXISTS bulk (id INTEGER PRIMARY KEY, pad BLOB)');
  const ins = conn.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
  conn.transaction(() => { for (let i = 0; i < BULK_MB + 8; i++) ins.run(); })();
  conn.pragma('wal_checkpoint(TRUNCATE)');
  expectedInvoices = Number(conn.prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
  const dest = path.join(work, 'out', 'enc.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const made = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'enc' }, userDataDir: userData },
    { destFilePath: dest, password: PASSWORD, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف المشفّر: ' + (made && made.error));
  archivePath = dest;
}

async function restoreInChild(tag) {
  const child = path.join(work, `restore-${tag}.mjs`);
  const resultPath = path.join(work, `restore-${tag}.json`);
  const harness = new URL('./helpers/db-harness.mjs', import.meta.url).href;
  fs.writeFileSync(child, `
    import fs from 'node:fs';
    import { loadArchiveModule, basePayload } from ${JSON.stringify(harness)};
    const { db, backupArchive, userData } = loadArchiveModule({ tag: ${JSON.stringify('encr' + tag)}, work: ${JSON.stringify(path.join(work, 'target-' + tag))} });
    db.saveAllData(basePayload(), { replaceAll: true });
    const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'enc' }, userDataDir: userData };
    const res = await backupArchive.restoreBackupArchive(ctx, { filePath: process.argv[2], password: process.argv[3], backupBeforeRestore: true });
    const count = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
    const bulk = (() => { try { return Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM bulk').get().n); } catch { return -1; } })();
    fs.writeFileSync(process.argv[4], JSON.stringify({ success: !!res.success, error: res.error || null, count, bulk, encrypted: !!res.encrypted }));
  `, 'utf8');
  const proc = spawn('node', [child, archivePath, PASSWORD, resultPath], { stdio: 'ignore' });
  let peakKb = 0;
  const statusPath = `/proc/${proc.pid}/status`;
  const timer = setInterval(() => {
    try {
      const m = fs.readFileSync(statusPath, 'utf8').match(/VmHWM:\s*(\d+) kB/);
      if (m) peakKb = Math.max(peakKb, Number(m[1]));
    } catch { /* انتهت */ }
  }, 10);
  const code = await new Promise((r) => proc.on('exit', r));
  clearInterval(timer);
  const out = fs.existsSync(resultPath) ? JSON.parse(fs.readFileSync(resultPath, 'utf8')) : null;
  return { code, peakMb: peakKb ? Math.round(peakKb / 1024) : null, out };
}

try {
  await buildEncryptedArchive();

  await test('س2م.1 أرشيف مشفّر يُسترجع بالمسار المتدفق والصفوف صحيحة', async () => {
    const r = await restoreInChild('ok');
    assert.ok(r.out, 'الابن لم يكتب حكمه (exit ' + r.code + ')');
    assert.equal(r.out.success, true, 'فشل الاسترجاع: ' + r.out.error);
    assert.equal(r.out.count, expectedInvoices, 'عدد الفواتير ' + r.out.count + ' والمتوقع ' + expectedInvoices);
    assert.equal(r.out.bulk, BULK_MB + 8, 'صفوف الجدول الكبير ' + r.out.bulk);
    console.log('     ذروة RSS: ' + r.peakMb + ' م.ب');
  });

  await test(`س2م.2 ذروة الاسترجاع المشفّر تحت ${PEAK_LIMIT_MB} م.ب — نموذج ١١٠ + ٢×القاعدة بهامش ١٥٪`, async () => {
    const r = await restoreInChild('cap');
    assert.notEqual(r.peakMb, null, 'لم تُقرأ الذروة');
    assert.ok(r.peakMb < PEAK_LIMIT_MB, 'الذروة ' + r.peakMb + ' م.ب تتجاوز النموذج ' + Math.round(PEAK_MODEL_MB(BULK_MB)) + ' بهامش ١٥٪ = ' + PEAK_LIMIT_MB + ' م.ب');
    console.log('     ذروة RSS: ' + r.peakMb + ' م.ب');
  });

  await test('س2م.3 كلمة سر غلط تُرفض ولا تُستبدل القاعدة', async () => {
    const child = path.join(work, 'wrongpass.mjs');
    const harness = new URL('./helpers/db-harness.mjs', import.meta.url).href;
    fs.writeFileSync(child, `
      import fs from 'node:fs';
      import { loadArchiveModule, basePayload } from ${JSON.stringify(harness)};
      const { db, backupArchive, userData } = loadArchiveModule({ tag: 'encwrong', work: ${JSON.stringify(path.join(work, 'target-wrong'))} });
      db.saveAllData(basePayload(), { replaceAll: true });
      const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'enc' }, userDataDir: userData };
      const res = await backupArchive.restoreBackupArchive(ctx, { filePath: process.argv[2], password: 'غلط', backupBeforeRestore: true });
      const count = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
      fs.writeFileSync(process.argv[3], JSON.stringify({ success: !!res.success, wrongPassword: !!res.wrongPassword, count }));
    `, 'utf8');
    const resultPath = path.join(work, 'wrongpass.json');
    const proc = spawn('node', [child, archivePath, resultPath], { stdio: 'ignore' });
    const code = await new Promise((r) => proc.on('exit', r));
    assert.equal(code, 0);
    const out = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    console.log('     حكم الطفل: ' + JSON.stringify(out));
    assert.equal(out.success, false, 'نجح الاسترجاع بكلمة سر غلط');
    assert.equal(out.wrongPassword, true);
    assert.equal(out.count, 1, 'تغيّرت القاعدة بعد رفض كلمة السر: ' + out.count);
  });

} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
