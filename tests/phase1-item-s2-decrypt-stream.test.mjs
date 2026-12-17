/**
 * س2: فكّ التشفير بالتدفق (ملف إلى ملف) — AES-256-GCM، الوسم في النهاية، ولا ملف ناتج عند الفشل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backupArchive = require('../electron/backupArchive.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-decstream-'));
const PASSWORD = 'كلمة-سر-تجريبية-123';

function encryptFile(name, bytes) {
  const src = path.join(dir, name + '.plain');
  fs.writeFileSync(src, bytes);
  const enc = path.join(dir, name + '.enc');
  const meta = backupArchive.encryptFileStream(src, enc, PASSWORD);
  return { src, enc, meta };
}

console.log('\n=== س2: فكّ التشفير بالتدفق ===\n');

try {
  await test('س2ف.1 نص معروف: تشفير ثم فكّ بتدفق يعيد نفس البايتات', () => {
    const plain = crypto.randomBytes(5 * 1024 * 1024 + 123);
    const { enc, meta } = encryptFile('roundtrip', plain);
    const out = path.join(dir, 'roundtrip.out');
    backupArchive.decryptFileToFile(enc, out, meta, PASSWORD);
    const back = fs.readFileSync(out);
    assert.equal(back.length, plain.length);
    assert.equal(sha(back), sha(plain));
  });

  await test('س2ف.2 حدود القطع: 1 بايت، وحجم القطعة بالضبط، و±1', () => {
    const CHUNK = 4 * 1024 * 1024;
    for (const size of [1, CHUNK - 1, CHUNK, CHUNK + 1]) {
      const plain = crypto.randomBytes(size);
      const { enc, meta } = encryptFile('b' + size, plain);
      const out = path.join(dir, 'b' + size + '.out');
      backupArchive.decryptFileToFile(enc, out, meta, PASSWORD);
      assert.equal(sha(fs.readFileSync(out)), sha(plain), 'حجم ' + size);
    }
  });

  await test('س2ف.3 بايت مُحرَّف في الملف المشفّر يُرفض ولا يترك ملفاً', () => {
    const { enc, meta } = encryptFile('tamper', crypto.randomBytes(1024 * 1024));
    const bytes = fs.readFileSync(enc);
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    fs.writeFileSync(enc, bytes);
    const out = path.join(dir, 'tamper.out');
    assert.throws(() => backupArchive.decryptFileToFile(enc, out, meta, PASSWORD), /تالف|العبث|غير صحيحة/);
    assert.equal(fs.existsSync(out), false, 'بقي ملف ناتج بعد الرفض');
    assert.equal(fs.readdirSync(dir).some((f) => f.includes('.part-')), false, 'بقي ملف مؤقت');
  });

  await test('س2ف.4 ملف مقطوع (آخر 10 بايت) يُرفض ولا يترك ملفاً', () => {
    const { enc, meta } = encryptFile('trunc', crypto.randomBytes(2 * 1024 * 1024));
    const bytes = fs.readFileSync(enc);
    fs.writeFileSync(enc, bytes.subarray(0, bytes.length - 10));
    const out = path.join(dir, 'trunc.out');
    assert.throws(() => backupArchive.decryptFileToFile(enc, out, meta, PASSWORD));
    assert.equal(fs.existsSync(out), false);
  });

  await test('س2ف.5 كلمة سر غلط تُرفض ولا تترك ملفاً', () => {
    const { enc, meta } = encryptFile('wrongpass', crypto.randomBytes(1024 * 1024));
    const out = path.join(dir, 'wrongpass.out');
    assert.throws(() => backupArchive.decryptFileToFile(enc, out, meta, 'غلط'), /كلمة المرور/);
    assert.equal(fs.existsSync(out), false);
  });

  await test('س2ف.6 الأرشيف المشفّر القديم يُفكّ بالدالة المتدفقة بنفس بايتات المسار الكامل', () => {
    const plain = crypto.randomBytes(3 * 1024 * 1024 + 7);
    const { enc, meta } = encryptFile('compat', plain);
    const whole = backupArchive.decryptPayloadBuffer(fs.readFileSync(enc), meta, PASSWORD);
    const out = path.join(dir, 'compat.out');
    backupArchive.decryptFileToFile(enc, out, meta, PASSWORD);
    assert.equal(sha(fs.readFileSync(out)), sha(whole), 'المساران أعطيا بايتات مختلفة');
  });

  await test('س2ف.7 بايت مقلوب مع إعادة تعبئة (CRC سليم): "تالف" لا "كلمة سر"', () => {
    const plain = crypto.randomBytes(512 * 1024);
    const { enc, meta } = encryptFile('repacked', plain);
    const bytes = fs.readFileSync(enc);
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    fs.writeFileSync(enc, bytes);
    const out = path.join(dir, 'repacked.out');
    let msg = '';
    try { backupArchive.decryptFileToFile(enc, out, meta, PASSWORD); } catch (e) { msg = e.message; }
    assert.match(msg, /تالف|العبث/, 'الرسالة: ' + msg);
    assert.doesNotMatch(msg, /كلمة المرور/, 'صُنِّف ككلمة سر وهو تلاعب: ' + msg);
    assert.equal(fs.existsSync(out), false);
  });

  await test('س2ف.8 وسم مُحرَّف والحمولة سليمة: بصمة مطابقة ⇒ "كلمة المرور غير صحيحة"', () => {
    const { enc, meta } = encryptFile('tagflip', crypto.randomBytes(256 * 1024));
    const badMeta = { ...meta, authTagHex: meta.authTagHex.replace(/^../, (m) => (m === '00' ? 'ff' : '00')) };
    const out = path.join(dir, 'tagflip.out');
    // س2-7: الرسالة موحّدة في المسارين وتذكر الاحتمالين، والتصنيف يبقى «كلمة سر» لأن إعادة المحاولة أول إجراء صح.
    assert.throws(() => backupArchive.decryptFileToFile(enc, out, badMeta, PASSWORD), /كلمة المرور غير صحيحة أو البيانات المشفرة تالفة/);
    assert.equal(fs.existsSync(out), false);
  });

  await test('س2ف.9 خطأ نظام ملفات يُقال بمعناه لا ككلمة سر', () => {
    const { enc, meta } = encryptFile('fsfail', crypto.randomBytes(64 * 1024));
    const out = path.join(dir, 'no-such-dir', 'x.out');
    let msg = '';
    try { backupArchive.decryptFileToFile(enc, out, meta, PASSWORD); } catch (e) { msg = e.message; }
    assert.doesNotMatch(msg, /كلمة المرور/, 'صُنِّف ككلمة سر: ' + msg);
    assert.match(msg, /مؤقت|غير موجود|صلاحية|المساحة/, 'الرسالة: ' + msg);
  });
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

function sha(b) { return crypto.createHash('sha256').update(b).digest('hex'); }

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
