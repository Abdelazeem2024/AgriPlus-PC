/** س2: التحقق بعد التصدير متدفق — قاعدة كبيرة تُتحقق بلا تحميلها في الذاكرة. */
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
console.log('\n=== س2: تحقق متدفق بعد التصدير ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-verify-stream-'));
const hwmMb = () => {
  const m = fs.readFileSync('/proc/self/status', 'utf8').match(/VmHWM:\s*(\d+) kB/);
  return m ? Math.round(Number(m[1]) / 1024) : -1;
};

try {
  const { db, backupArchive, userData } = loadArchiveModule({ tag: 'vstream', work });
  db.saveAllData(basePayload(), { replaceAll: true });
  const conn = db.initDatabase();
  conn.exec('CREATE TABLE IF NOT EXISTS bulk (id INTEGER PRIMARY KEY, pad BLOB)');
  const ins = conn.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
  conn.transaction(() => { for (let i = 0; i < 300; i++) ins.run(); })();
  conn.pragma('wal_checkpoint(TRUNCATE)');
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'vs' }, userDataDir: userData };
  const dest = path.join(work, 'big.agpbackup');

  await test('س2ت.1 قاعدة 300 م.ب: الإنشاء والتحقق بذروة أقل من 250 م.ب', async () => {
    const made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, password: '', reason: 'manual' });
    assert.equal(made.success, true, made && made.error);
    const afterCreate = hwmMb();
    const ver = await backupArchive.verifyBackupArchiveFile(ctx, dest, '');
    const afterVerify = hwmMb();
    console.log('     الذروة بعد الإنشاء:', afterCreate, 'م.ب | بعد التحقق:', afterVerify, 'م.ب');
    assert.equal(ver.ok, true, ver && ver.error);
    assert.ok(afterVerify < 250, 'الذروة ' + afterVerify + ' م.ب — القاعدة تُحمَّل في الذاكرة للتحقق');
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
