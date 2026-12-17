/**
 * س2 (الذاكرة): الفكّ المتدفق مقابل الفكّ في الذاكرة — بمعيار RSS في عملية ابن.
 * `/usr/bin/time -v` يطبع ذروة RSS حتى لو انسحق الابن، ولا يحتاج تعاوناً من الطفل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2: ذروة RSS — الفكّ المتدفق مقابل الفكّ في الذاكرة ===\n');

const MB = 128;
let archivePath = '';
async function buildArchive() {
  if (archivePath && fs.existsSync(archivePath)) return archivePath;
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 's2rss' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const conn = db.initDatabase();
  conn.exec('CREATE TABLE bulk (id INTEGER PRIMARY KEY, pad BLOB)');
  const ins = conn.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
  conn.transaction(() => { for (let i = 0; i < MB + 8; i++) ins.run(); })();
  conn.pragma('wal_checkpoint(TRUNCATE)');
  const dest = path.join(work, 'out', 'rss.agpbackup');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const made = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'rss' }, userDataDir: userData },
    { destFilePath: dest, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + (made && made.error));
  archivePath = dest;
  return dest;
}

async function peakRssMb(mode) {
  const dir = path.dirname(archivePath);
  const child = path.join(dir, `rss-${mode}.mjs`);
  const outPath = path.join(dir, `out-${mode}.db`);
  fs.writeFileSync(child, `
    import fs from 'node:fs';
    import { createRequire } from 'node:module';
    const require = createRequire(${JSON.stringify(import.meta.url)});
    const zipUtil = require(${JSON.stringify(require.resolve('../electron/zipUtil.cjs'))});
    const [archivePath, outPath] = process.argv.slice(2);
    const buf = fs.readFileSync(archivePath);
    const dir = zipUtil.parseZipDirectory(buf);
    const entry = dir.entries.find(e => e.safeName === 'database/agri-plus.db');
    if (${JSON.stringify(mode)} === 'buffer') {
      zipUtil.readZipArchive(buf, zipUtil.HARD_CEILING_BYTES);
    } else {
      await zipUtil.inflateEntryToFile(buf, entry, outPath, zipUtil.HARD_CEILING_BYTES);
    }
  `, 'utf8');
  try { fs.unlinkSync(outPath); } catch { /* ignore */ }
  const proc = spawn('node', [child, archivePath, outPath], { stdio: 'ignore' });
  let peakKb = 0;
  const statusPath = `/proc/${proc.pid}/status`;
  const timer = setInterval(() => {
    try {
      const st = fs.readFileSync(statusPath, 'utf8');
      const m = st.match(/VmHWM:\s*(\d+) kB/);
      if (m) peakKb = Math.max(peakKb, Number(m[1]));
    } catch { /* العملية انتهت */ }
  }, 10);
  await new Promise((resolve) => proc.on('exit', resolve));
  clearInterval(timer);
  try {
    const st = fs.readFileSync(statusPath, 'utf8');
    const m = st.match(/VmHWM:\s*(\d+) kB/);
    if (m) peakKb = Math.max(peakKb, Number(m[1]));
  } catch { /* انتهت */ }
  return { peakMb: peakKb ? Math.round(peakKb / 1024) : null, txt: 'VmHWM=' + peakKb + 'kB' };
  return { peakMb: m ? Math.round(Number(m[1]) / 1024) : null, txt: txt.slice(-200) };
}

await test('س2ر.1 الفكّ بالـBuffer يستهلك ذروة قريبة من حجم الأرشيف', async () => {
  await buildArchive();
  const r = await peakRssMb('buffer');
  console.log('     الفكّ بالـBuffer: ذروة ' + r.peakMb + ' ميجابايت لأرشيف ' + MB + ' ميجابايت');
  assert.notEqual(r.peakMb, null, 'لم يُقرأ Maximum resident set size: ' + r.txt);
  assert.ok(r.peakMb > MB * 0.9, 'الذروة ' + r.peakMb + ' م.ب أقل من حجم الأرشيف — القياس لا يميّز');
});

await test('س2ر.2 الفكّ المتدفق يستهلك ذروة أقل بكثير من حجم الأرشيف', async () => {
  await buildArchive();
  const r = await peakRssMb('stream');
  console.log('     الفكّ المتدفق: ذروة ' + r.peakMb + ' ميجابايت');
  assert.notEqual(r.peakMb, null, 'لم يُقرأ Maximum resident set size: ' + r.txt);
  assert.ok(r.peakMb < 100, 'الفكّ المتدفق استهلك ' + r.peakMb + ' م.ب — ليس تدفقاً');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
