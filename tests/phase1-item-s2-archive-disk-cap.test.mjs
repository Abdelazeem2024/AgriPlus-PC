/** س2: سقف الحجم المفكوك = مساحة القرص + سقف أمان 100 ج.ب، لا نصف الذاكرة. */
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
console.log('\n=== س2: سقف الحجم المفكوك = مساحة القرص ===\n');
const MB = 1024 * 1024;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-diskcap-'));
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'diskcap', work });
const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'dc' }, userDataDir: userData };
try {
  db.saveAllData(basePayload(), { replaceAll: true });
  const dest = path.join(work, 'ok.agpbackup');
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, password: '', reason: 'manual' });
  assert.equal(made.success, true, made && made.error);

  await test('M02: المسموح مساحة القرص بلا تأكيد ولا سقف ذاكرة', () => {
    const allowance = backupArchive.archiveAllowanceCeiling(true);
    const memBound = Math.floor(((os.totalmem() / MB) * 0.5 - 20) * 1024 / 1.9) * 1.9 * 1024 * 1024 / 1.9;
    console.log('     الممنوح بعد التأكيد:', Math.round(allowance / MB), 'م.ب');
    assert.equal(allowance, backupArchive.archiveAllowanceCeiling(false), 'لسه بوابة تأكيد');
    assert.ok(allowance <= 100 * 1024 * MB, 'تجاوز سقف الأمان 100 ج.ب');
  });

  await test('س2خ.2 قرص شبه ممتلئ: السقف ينزل إلى المساحة المتاحة لا إلى سقف الذاكرة', () => {
    // قياس مباشر لدالة السقف؛ الرفض من طرفه للطرف على قرص ممتلئ فعلاً يحتاج قرصاً ممتلئاً.
    process.env.AGRI_DISK_FREE_OVERRIDE = String(100 * 1024);
    let allowance = 0;
    try { allowance = backupArchive.archiveAllowanceCeiling(true); }
    finally { delete process.env.AGRI_DISK_FREE_OVERRIDE; }
    console.log('     سقف قرص 100 ك.ب ⇒', Math.round(allowance / 1024), 'ك.ب');
    assert.ok(allowance <= 100 * 1024, 'السقف تجاوز المساحة المتاحة: ' + allowance);
    assert.ok(allowance < 512 * MB, 'السقف لم ينزل مع المساحة');
  });

  await test('M02: قرص حر كبير ⇒ المسموح فوق 512 بلا أي تأكيد', () => {
    process.env.AGRI_DISK_FREE_OVERRIDE = String(4 * 1024 * MB);
    try { assert.ok(backupArchive.archiveAllowanceCeiling(false) > 512 * MB); }
    finally { delete process.env.AGRI_DISK_FREE_OVERRIDE; }
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
