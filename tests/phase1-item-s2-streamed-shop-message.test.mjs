/**
 * س2 (أ): رسالة المحل في المسار المتدفق تُصنَّف بالصنف لا بنص الرسالة.
 *
 * العيب: `extractAndDecodeArchiveEntriesStreamingDb` كان يفحص النص، والجملة الصادقة نفسها تحمل
 * «كلمة المرور»، فكانت تُستبدل بـ«كلمة المرور غير صحيحة» حتى حين يكون الملف هو المشكلة.
 * وAES-GCM لا يفرّق بين كلمة سر غلط ووسم مقلوب، فالجملة المزدوجة يجب أن تصل المحل كما هي.
 * وكذلك فشل الاشتقاق (ضيق ذاكرة) كان يخرج خاماً بنص إنجليزي ويُقرأ «تالفة».
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2 (أ): رسالة المحل في المسار المتدفق ===\n');

const PASSWORD = 'كلمة-سر-النسخة-س2أ';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-stream-msg-'));
let archivePath = '';

try {
  const { db, backupArchive, userData } = loadArchiveModule({ tag: 'streammsg', work });
  db.saveAllData(basePayload(), { replaceAll: true });
  const dest = path.join(work, 'enc.agpbackup');
  const made = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'sm' }, userDataDir: userData },
    { destFilePath: dest, password: PASSWORD, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف المشفّر: ' + (made && made.error));
  archivePath = dest;
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'sm' }, userDataDir: userData };

  await test('س2أ.1 كلمة سر غلط: الجملة المزدوجة تصل المحل، لا حكم بالكلمة وحدها', async () => {
    const before = Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n);
    const res = await backupArchive.restoreBackupArchive(ctx, { filePath: archivePath, password: 'غلط-تماماً', backupBeforeRestore: true });
    assert.equal(res.success, false, 'الاستعادة مضت بكلمة سر غلط');
    assert.equal(res.wrongPassword, true, 'الرد لا يفتح نافذة كلمة المرور: ' + JSON.stringify(res).slice(0, 300));
    const msg = String(res.error || '');
    assert.match(msg, /كلمة المرور غير صحيحة/, 'الرسالة لا تذكر كلمة المرور: ' + msg);
    assert.match(msg, /تالفة/, 'الرسالة أسقطت احتمال التلف (AES-GCM لا يفرّق بينهما): ' + msg);
    assert.doesNotMatch(msg, /الحزمة الداخلية/, 'الرسالة لُفّت بغلاف «تالفة» بدل الجملة الصادقة: ' + msg);
    assert.equal(Number(db.initDatabase().prepare('SELECT COUNT(*) AS n FROM invoices').get().n), before, 'البيانات اتغيّرت رغم الرفض');
  });

  await test('س2أ.2 فشل اشتقاق المفتاح (ضيق ذاكرة): يُقال «ذاكرة» لا «تلف» ولا نص إنجليزي', async () => {
    const realScrypt = crypto.scryptSync;
    // محاكاة فشل OpenSSL في الاشتقاق: هذا نصّه الحقيقي، وبلا رمز خطأ — أي أن التصنيف يجب
    // أن يعتمد على الدليل المتاح، لا على نص يحتمل غيره.
    crypto.scryptSync = () => { throw new Error('Deriving bits failed'); };
    let err;
    try {
      await backupArchive.restoreBackupArchive(ctx, { filePath: archivePath, password: PASSWORD, backupBeforeRestore: true })
        .then((r) => { err = r; });
    } finally {
      crypto.scryptSync = realScrypt;
    }
    assert.ok(err, 'الاستعادة لم تردّ شيئاً');
    assert.equal(err.success, false, 'الاستعادة نجحت وفكّ التشفير فاشل');
    const msg = String(err.error || '');
    assert.match(msg, /ذاكرة/, 'الرسالة لا تقول إن المشكلة ذاكرة: ' + msg);
    assert.doesNotMatch(msg, /تالفة|تالف|Deriving bits/, 'فشل الذاكرة قيل عنه تلف أو خرج بنص إنجليزي: ' + msg);
  });

  await test('س2أ.3 فشل الاشتقاق في المسار الكامل (فك الحزمة في الذاكرة) يُصنَّف ذاكرة أيضاً', () => {
    const realScrypt = crypto.scryptSync;
    crypto.scryptSync = () => { throw new Error('Deriving bits failed'); };
    try {
      const enc = Buffer.from('محتوى مشفّر وهمي');
      const meta = {
        algorithm: 'aes-256-gcm', kdf: 'scrypt',
        kdfParams: { N: 16384, r: 8, p: 1, keyLen: 32 },
        saltHex: crypto.randomBytes(16).toString('hex'),
        ivHex: crypto.randomBytes(12).toString('hex'),
        authTagHex: crypto.randomBytes(16).toString('hex'),
        payloadSha256: crypto.createHash('sha256').update(enc).digest('hex'),
        plainSize: enc.length
      };
      let caught = null;
      try { backupArchive.decryptPayloadBuffer(enc, meta, PASSWORD); } catch (e) { caught = e; }
      assert.ok(caught, 'لم يُرفع خطأ');
      assert.equal(caught.code, 'MEMORY', 'الصنف ليس ذاكرة: ' + caught.code);
      assert.doesNotMatch(String(caught.message), /Deriving bits|تالف/, 'الرسالة خام أو تتّهم الملف: ' + caught.message);
    } finally {
      crypto.scryptSync = realScrypt;
    }
  });
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
