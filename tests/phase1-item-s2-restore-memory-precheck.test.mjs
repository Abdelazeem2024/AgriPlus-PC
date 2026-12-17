/** س2: استعادة على جهاز بلا ذاكرة كافية ترفض برسالة عربية قبل أي كتابة، لا تموت. */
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
console.log('\n=== س2: فحص الذاكرة قبل الاستعادة ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-memrestore-'));
try {
  const src = loadArchiveModule({ tag: 'memsrc', work: path.join(work, 'src') });
  src.db.saveAllData(basePayload(), { replaceAll: true });
  const dest = path.join(work, 'a.agpbackup');
  const made = await src.backupArchive.createBackupArchive({ dbMod: src.db, licenseMod: { getMachineId: () => 'm' }, userDataDir: src.userData }, { destFilePath: dest, password: '', reason: 'manual' });
  assert.equal(made.success, true, made && made.error);

  await test('س2ذ.1 ذاكرة 96 م.ب: رفض برسالة عربية، خروج نظيف، والبيانات سليمة', async () => {
    const harness = new URL('./helpers/db-harness.mjs', import.meta.url).href;
    const child = path.join(work, 'child.mjs');
    const out = path.join(work, 'child.json');
    fs.writeFileSync(child, `
      import fs from 'node:fs';
      import { loadArchiveModule, basePayload } from ${JSON.stringify(harness)};
      const { db, backupArchive, userData } = loadArchiveModule({ tag: 'memtgt', work: ${JSON.stringify(path.join(work, 'tgt'))} });
      db.saveAllData(basePayload(), { replaceAll: true });
      const before = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
      const res = await backupArchive.restoreBackupArchive({ dbMod: db, licenseMod: { getMachineId: () => 'm' }, userDataDir: userData }, { filePath: process.argv[2], password: '', backupBeforeRestore: true });
      const after = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
      fs.writeFileSync(process.argv[3], JSON.stringify({ success: !!res.success, memoryShort: !!res.memoryShort, error: res.error || null, before, after }));
    `, 'utf8');
    const code = await new Promise((resolve) => {
      const proc = spawn('node', ['--max-old-space-size=96', child, dest, out], { stdio: 'ignore' });
      proc.on('exit', resolve);
    });
    const res = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
    console.log('     خروج الطفل:', code, '| الرد:', JSON.stringify(res));
    assert.equal(code, 0, 'الطفل مات بدل ما يرفض برسالة (exit ' + code + ')');
    assert.ok(res, 'لا رد من الطفل');
    assert.equal(res.success, false, 'الاستعادة نجحت على ذاكرة 96 م.ب');
    assert.equal(res.memoryShort, true, 'الرفض لم يُصنَّف نقص ذاكرة');
    assert.match(String(res.error), /ذاكرة كافية/, 'الرسالة: ' + res.error);
    assert.match(String(res.error), /لم تُمس أي بيانات/, 'الرسالة لا تطمئن: ' + res.error);
    assert.equal(res.after, res.before, 'الصفوف تغيّرت بعد رفض');
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
