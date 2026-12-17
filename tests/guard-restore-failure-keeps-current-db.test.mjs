/**
 * حارس: استعادة فاشلة **ما بتلمسش** قاعدة المحل الحالية (قرار main ١٦ ديسمبر).
 *
 * السبب: الاستعادة أخطر كود في البرنامج. لو فشلت في نص الطريق (ملف تالف، ذاكرة مش كفاية،
 * كلمة سر غلط)، المحل لازم يلاقي بياناته زي ما هي ورسالة تفهمها — مش قاعدة نصف مستعادة.
 *
 * ملاحظة قياس: فشل الذاكرة الحقيقي (OOM) مش ممكن يتولّد هنا — Node محتاج مساحة عنوان كبيرة
 * فبيموت قبل ما الكود يشتغل (`ulimit -v` ⇒ SIGTRAP). فالحارس بيغطي **نفس الخاصية** من باب
 * تاني ممكن: فشل في نص الطريق (أرشيف مقطوع/تالف) ⇒ رفض مسمّى، وقاعدة المحل بايت-بايت زي ما هي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); failed++; }
}

const dbFileHash = (dbMod) => crypto.createHash('sha256').update(fs.readFileSync(dbMod.getDbPath())).digest('hex');
const rows = (dbMod) => {
  const d = dbMod.loadAllData();
  return { invoices: (d.invoices || []).length, customers: (d.customers || []).length, products: (d.products || []).length };
};

console.log('\n=== استعادة فاشلة ما بتلمسش قاعدة المحل ===\n');

const src = loadArchiveModule({ tag: 'failrestore-src' });
src.db.saveAllData(basePayload(), { replaceAll: true });
const conn = src.db.initDatabase();
conn.exec('CREATE TABLE bulk (id INTEGER PRIMARY KEY, pad BLOB)');
const ins = conn.prepare('INSERT INTO bulk (pad) VALUES (zeroblob(1048576))');
conn.transaction(() => { for (let i = 0; i < 12; i++) ins.run(); })();
conn.pragma('wal_checkpoint(TRUNCATE)');
const work = src.work;
const archive = path.join(work, 'src.agpbackup');
const made = await src.backupArchive.createBackupArchive(
  { dbMod: src.db, licenseMod: { getMachineId: () => 'failrestore' }, userDataDir: src.userData },
  { destFilePath: archive, reason: 'manual' });
assert.equal(made.success, true, 'تعذّر بناء الأرشيف للاختبار: ' + (made && made.error));

async function target() {
  const t = loadArchiveModule({ tag: 'failrestore-t' + Math.random().toString(36).slice(2, 7) });
  t.db.saveAllData(basePayload(), { replaceAll: true });
  return t;
}

await test('أرشيف مقطوع: رفض مسمّى، وقاعدة المحل بايت-بايت زي ما هي', async () => {
  const t = await target();
  const before = rows(t.db);
  const beforeHash = dbFileHash(t.db);
  const cut = path.join(work, 'cut.agpbackup');
  const bytes = fs.readFileSync(archive);
  fs.writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length / 2)));
  const res = await t.backupArchive.restoreBackupArchive(
    { dbMod: t.db, licenseMod: { getMachineId: () => 'failrestore' }, userDataDir: t.userData },
    { filePath: cut, backupBeforeRestore: false });
  assert.equal(res.success, false, 'أرشيف مقطوع اتقبل: ' + JSON.stringify(res).slice(0, 200));
  assert.ok(String(res.error || res.message || '').length > 10, 'الرفض بلا رسالة مفهومة: ' + JSON.stringify(res).slice(0, 200));
  assert.deepEqual(rows(t.db), before, 'صفوف المحل اتغيّرت بعد استعادة فاشلة');
  assert.equal(dbFileHash(t.db), beforeHash, 'ملف القاعدة اتغيّر بعد استعادة فاشلة');
  console.log('      الرسالة: ' + String(res.error || res.message).slice(0, 120));
});

await test('ملف مش أرشيف Agri Plus: رفض مسمّى، والقاعدة زي ما هي', async () => {
  const t = await target();
  const before = rows(t.db);
  const beforeHash = dbFileHash(t.db);
  const junk = path.join(work, 'junk.agpbackup');
  fs.writeFileSync(junk, 'not-an-archive-' + 'x'.repeat(4096));
  const res = await t.backupArchive.restoreBackupArchive(
    { dbMod: t.db, licenseMod: { getMachineId: () => 'failrestore' }, userDataDir: t.userData },
    { filePath: junk, backupBeforeRestore: false });
  assert.equal(res.success, false, 'ملف مش أرشيف اتقبل: ' + JSON.stringify(res).slice(0, 200));
  assert.deepEqual(rows(t.db), before, 'صفوف المحل اتغيّرت');
  assert.equal(dbFileHash(t.db), beforeHash, 'ملف القاعدة اتغيّر');
});

await test('ضابط: نفس الأرشيف سليم بيسترجع فعلاً (الحارس مش أخضر لأنه بيرفض كل حاجة)', async () => {
  const t = await target();
  const res = await t.backupArchive.restoreBackupArchive(
    { dbMod: t.db, licenseMod: { getMachineId: () => 'failrestore' }, userDataDir: t.userData },
    { filePath: archive, backupBeforeRestore: false });
  assert.equal(res.success, true, 'أرشيف سليم اترفض: ' + JSON.stringify(res).slice(0, 200));
  const after = t.db.loadAllData();
  assert.ok((after.invoices || []).length > 0, 'الاستعادة الناجحة ما جابتش صفوف');
});

console.log('\n' + (failed === 0 ? `النتيجة: نجح (${passed} فحوص)` : `النتيجة: ${failed} فاشلة من ${passed + failed}`));
process.exit(failed === 0 ? 0 : 1);
