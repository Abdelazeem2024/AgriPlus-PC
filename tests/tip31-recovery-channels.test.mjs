/**
 * tip31 — صفحة الاستعادة: القناتان اللي بتشيل قاعدة تالفة (`inspect-file` + `recover-from-file`).
 *
 * الجرد (القارئ A): `electron/recovery.html` ٤٦١ سطر و٥ أزرار و٥ قنوات، ومفيش ولا تست بيفتح
 * الصفحة ولا بينادي قناة. يعني لو `db-recover-from-file` بقت بترمي، أو بتستبدل القاعدة قبل ما
 * تتأكد إن النسخة صالحة، كل التستات تفضل خضرا — والمالك بيكتشفها ليلة ما قاعدته تتلف.
 *
 * نوع التيست: **بيشغّل المنتج** — بيحمّل `electron/db.cjs` الحقيقي على قاعدة SQLite حقيقية
 * (محوّل `tests/helpers/db-harness.mjs`)، بيخرّب نسخة فعلاً، بينادي `recoverDatabaseFrom`
 * الحقيقية، وبيقيس أثرها على القرص.
 *
 * حدّ القياس: التيست بينادي الدالة اللي `ipcMain.handle('db-recover-from-file')` بتناديها
 * (`electron/main.cjs:723`)، مش قناة IPC نفسها — لأن IPC محتاج Electron شغّال. اللي مقيس هو
 * سلوك الاستعادة نفسه؛ ربط القناة بالدالة محروس في حارس الصفحة.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const { db, work } = loadDbModule({ tag: 'tip31rec' });
db.initDatabase();
db.saveAllData(basePayload());
db.closeDb();

const live = db.getDbPath();
const liveBytes = fs.readFileSync(live);
const liveHash = sha(liveBytes);
assert.ok(liveBytes.length > 0, 'القاعدة الحيّة فاضية');

// ملف "مختار" تالف: ترويسة SQLite سليمة والبقية بايتات ميتة ⇒ الفحص لازم يرفضه
const corruptPath = path.join(work, 'corrupt-chosen.db');
const corruptBytes = Buffer.concat([liveBytes.subarray(0, 100), Buffer.alloc(4096, 0xff)]);
fs.writeFileSync(corruptPath, corruptBytes);

const refused = db.recoverDatabaseFrom(corruptPath);

test('١) ملف تالف بيترفض برسالة، مش بيترمي استثناء', () => {
  assert.equal(refused.success, false, 'الاستعادة نجحت من ملف تالف');
  assert.ok(refused.error && refused.error.length > 3, 'مفيش رسالة رفض');
});

test('٢) الملف الحي ما اتغيّرش بايت واحد بعد الرفض (الفحص مش بيكتب)', () => {
  const now = sha(fs.readFileSync(live));
  assert.equal(now, liveHash, 'الملف الحي اتغيّر رغم إن النسخة مرفوضة');
});

// ملف سليم: نسخة من القاعدة الحيّة
const goodPath = path.join(work, 'good-chosen.db');
fs.writeFileSync(goodPath, liveBytes);
const res = db.recoverDatabaseFrom(goodPath);

test('٣) نسخة سليمة بتُستعاد فعلاً', () => {
  assert.equal(res.success, true, 'الاستعادة من نسخة سليمة فشلت: ' + (res.error || ''));
});

test('٤) الملف التالف اللي كان حيّاً بيتحفظ نسخة قبل أي استبدال', () => {
  assert.ok(res.corruptCopy, 'مفيش مسار للنسخة المحفوظة');
  assert.equal(fs.existsSync(res.corruptCopy), true, 'النسخة المحفوظة مش موجودة على القرص');
  assert.equal(sha(fs.readFileSync(res.corruptCopy)), liveHash, 'النسخة المحفوظة مش مطابقة للملف الحي قبل الاستعادة');
});

test('٥) القاعدة بعد الاستعادة سليمة وبتفتح', () => {
  const after = db.inspectRecoveryFile
    ? db.inspectRecoveryFile(db.getDbPath(), { kind: 'live', label: 'الحالية' })
    : null;
  if (after) assert.equal(after.usable, true, 'القاعدة بعد الاستعادة مش سليمة: ' + (after.reason || ''));
  const data = db.loadAllData();
  assert.ok(Array.isArray(data.products) && data.products.length > 0, 'القاعدة المستعادة فاضية');
});

test('٦) سجل الاستعادة اتكتب وبيسمّي النسخة المحفوظة', () => {
  assert.ok(res.logPath && fs.existsSync(res.logPath), 'مفيش سجل استعادة');
  const log = fs.readFileSync(res.logPath, 'utf8');
  assert.match(log, /نسخته محفوظة/, 'السجل مش بيقول إن الملف القديم محفوظ');
});

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
