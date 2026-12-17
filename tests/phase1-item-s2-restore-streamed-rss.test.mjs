/**
 * س2 (الذاكرة): استرجاع نسخة قاعدتها 128 م.ب بمسار المحل الحقيقي (backupBeforeRestore: true).
 * القياس ذروة RSS من VmHWM في النواة، تُقرأ من الأب، فتبقى صالحة حتى لو انسحق الابن.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: استرجاع بمسار المحل الحقيقي — ذروة RSS ===\n');

const BULK_MB = 128;
// قرار main ١٦ ديسمبر (مبني على قياس ١٦ ديسمبر): الحد القديم ٢٦٠ م.ب كان معناه «أقصى قاعدة ٧٥ م.ب»
// — رقم مش منتج. القياس على نفس الشجرة: ٣٢ م.ب ⇒ ١٧٥ م.ب، ١٢٨ م.ب ⇒ ٣٦٩–٣٧٢ م.ب، يعني
// ذروة ≈ ١١٠ + ٢×حجم القاعدة. الحارس بيقيس النموذج بهامش ١٥٪: أي نسخة زيادة في المستقبل بتحمّره.
const PEAK_MODEL_MB = (dbMb) => 110 + 2 * dbMb;
const PEAK_LIMIT_MB = Math.round(PEAK_MODEL_MB(BULK_MB) * 1.15);
let archivePath = '';

async function buildArchive() {
  if (archivePath && fs.existsSync(archivePath)) return archivePath;
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 's2restore' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const conn = db.initDatabase();
  conn.exec('CREATE TABLE bulk (id INTEGER PRIMARY KEY, pad BLOB)');
  const ins = conn.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
  conn.transaction(() => { for (let i = 0; i < BULK_MB + 8; i++) ins.run(); })();
  conn.pragma('wal_checkpoint(TRUNCATE)');
  const dest = path.join(work, 'out', 'restore-src.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const made = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'rss-restore' }, userDataDir: userData },
    { destFilePath: dest, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + (made && made.error));
  archivePath = dest;
  return dest;
}

async function restoreWithPeak(tag) {
  const dir = path.dirname(archivePath);
  const child = path.join(dir, `restore-${tag}.mjs`);
  const resultPath = path.join(dir, `restore-${tag}.json`);
  const harnessUrl = new URL('./helpers/db-harness.mjs', import.meta.url).href;
  fs.writeFileSync(child, `
    import fs from 'node:fs';
    import { loadArchiveModule, basePayload } from ${JSON.stringify(harnessUrl)};
    const { db, backupArchive, userData } = loadArchiveModule({ tag: ${JSON.stringify('rs' + tag)} });
    db.saveAllData(basePayload(), { replaceAll: true });
    const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'rss-restore' }, userDataDir: userData };
    const res = await backupArchive.restoreBackupArchive(ctx, {
      filePath: process.argv[2],
      backupBeforeRestore: true
    });
    fs.writeFileSync(process.argv[3], JSON.stringify({ success: !!res.success, error: res.error || null }));
  `, 'utf8');
  try { fs.unlinkSync(resultPath); } catch { /* ignore */ }
  const proc = spawn('node', [child, archivePath, resultPath], { stdio: 'ignore' });
  let peakKb = 0;
  const statusPath = `/proc/${proc.pid}/status`;
  const timer = setInterval(() => {
    try {
      const m = fs.readFileSync(statusPath, 'utf8').match(/VmHWM:\s*(\d+) kB/);
      if (m) peakKb = Math.max(peakKb, Number(m[1]));
    } catch { /* انتهت العملية */ }
  }, 10);
  const code = await new Promise((resolve) => proc.on('exit', resolve));
  clearInterval(timer);
  const result = fs.existsSync(resultPath) ? JSON.parse(fs.readFileSync(resultPath, 'utf8')) : null;
  return { code, peakMb: peakKb ? Math.round(peakKb / 1024) : null, result };
}

await test('س2س.1 استرجاع نسخة قاعدتها 128 م.ب ينجح بمسار المحل (backupBeforeRestore: true)', async () => {
  await buildArchive();
  const r = await restoreWithPeak('main');
  console.log('     ذروة RSS للاسترجاع: ' + r.peakMb + ' ميجابايت (exit ' + r.code + ')');
  assert.ok(r.result, 'الابن لم يكتب حكمه (exit ' + r.code + ')');
  assert.equal(r.result.success, true, 'فشل الاسترجاع: ' + r.result.error);
});

await test('س2س.2 ذروة RSS تحت ' + PEAK_LIMIT_MB + ' م.ب — القاعدة لا تُفكّ كاملة في الذاكرة', async () => {
  await buildArchive();
  const r = await restoreWithPeak('cap');
  console.log('     ذروة RSS: ' + r.peakMb + ' ميجابايت');
  assert.notEqual(r.peakMb, null, 'لم تُقرأ ذروة RSS');
  assert.ok(r.peakMb < PEAK_LIMIT_MB, 'ذروة الاسترجاع ' + r.peakMb + ' م.ب تتجاوز النموذج ' + Math.round(PEAK_MODEL_MB(BULK_MB)) + ' بهامش ١٥٪ = ' + PEAK_LIMIT_MB + ' م.ب');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
