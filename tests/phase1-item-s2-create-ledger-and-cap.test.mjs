/** س2: سقف ما بعد التصدير من قدرة الجهاز، والسجل بعد النجاح فقط. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
const req = createRequire(import.meta.url);
const zipUtil = req('../electron/zipUtil.cjs');
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log('\n=== س2: سجل الأرشيف وسقفه ===\n');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-ledger-'));
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'ledger', work });
try {
  db.saveAllData(basePayload(), { replaceAll: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'lg' }, userDataDir: userData };
  const dest = path.join(work, 'ok.agpbackup');
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: dest, password: '', reason: 'manual' });
  assert.equal(made.success, true, made && made.error);

  // قرار منتج: السقف بعد التأكيد = مساحة القرص (بهامش 10%) بسقف أمان 100 ج.ب، لا سقف الذاكرة.
  await test('س2ل.1 أرشيفنا نحن لا يفتح 1,536 م.ب ثابتة بل ما تقدر عليه مساحة القرص', () => {
    const allowance = backupArchive.trustedAllowanceForFile(userData, dest);
    console.log('     القدرة الممنوحة:', Math.round(allowance / (1024 * 1024)), 'م.ب | الافتراضي:', Math.round(zipUtil.DEFAULT_MAX_UNCOMPRESSED_TOTAL / (1024 * 1024)), 'م.ب');
    assert.ok(allowance > 0, 'أرشيف أنشأناه لم يُعرف');
    assert.ok(allowance > zipUtil.DEFAULT_MAX_UNCOMPRESSED_TOTAL, 'الممنوح ' + allowance + ' ما زال عند الافتراضي');
    assert.ok(allowance <= 100 * 1024 * 1024 * 1024, 'الممنوح تجاوز سقف الأمان 100 ج.ب: ' + allowance);
  });

  await test('س2ل.2 فشل التحقق بعد التصدير ما يسبش قيداً كاذباً في السجل', async () => {
    const failDest = path.join(work, 'fail.agpbackup');
    // نقطة الحقن تتبع المسار الحالي: التحقق بعد التصدير صار متدفقاً فيقرأ الدليل من الملف.
    const original = zipUtil.readOwnArchiveStreamedEntriesFromFile;
    zipUtil.readOwnArchiveStreamedEntriesFromFile = async () => { throw new Error('حجم الأرشيف المفكوك يتجاوز الحد المسموح به'); };
    let msg = '';
    try {
      await backupArchive.createBackupArchive(ctx, { destFilePath: failDest, password: '', reason: 'manual' });
    } catch (e) { msg = e.message; }
    finally { zipUtil.readOwnArchiveStreamedEntriesFromFile = original; }
    assert.match(msg, /المساحة الحرة|فشل التحقق/, 'الرسالة: ' + msg);
    assert.doesNotMatch(msg, /تالفة/, 'مشكلة حجم اتقال عنها تالفة: ' + msg);
    assert.equal(fs.existsSync(failDest), false, 'الأرشيف الفاشل لم يُحذف');
    const ledgerPath = path.join(userData, 'own-archives.json');
    const ledger = fs.existsSync(ledgerPath) ? JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) : { items: [] };
    const items = Array.isArray(ledger) ? ledger : (ledger.items || ledger.archives || []);
    const rec = items.find((it) => path.resolve(it.path) === path.resolve(failDest));
    assert.equal(rec, undefined, 'قيد كاذب في السجل لأرشيف اتحذف');
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
