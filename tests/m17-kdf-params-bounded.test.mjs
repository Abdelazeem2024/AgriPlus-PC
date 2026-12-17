/**
 * حارس M-17 — معاملات scrypt اللي بتيجي من ملف النسخة محدودة.
 *
 * العيب (1.7.22): `deriveAesKey` كانت بتاخد N و r و p و keyLen من بيان الملف كما هي.
 * ملف متلاعب فيه بيطلب حساباً أثقل من قدرة الجهاز أو مفتاحاً أقصر من 32 بايت، والخطأ اللي
 * بيطلع خطأ OpenSSL إنجليزي خام مش رسالة للمحل.
 *
 * الحارس بيفشل لو رجع أي معامل برة المدى يتنفّذ، أو لو الملف السليم بقى ما يتفكّش.
 */
import assert from 'node:assert/strict';
import Module from 'node:module';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const electronStub = {
  app: { getPath: () => '/tmp', getName: () => 'agri-plus', getVersion: () => '1.7.22', isPackaged: false, getAppPath: () => ROOT },
  ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
};
const originalLoad = Module._load;
Module._load = function (request) { if (request === 'electron') return electronStub; return originalLoad.apply(this, arguments); };
const archive = require(ROOT + '/electron/backupArchive.cjs');
Module._load = originalLoad;

const plain = Buffer.from('{"customers":[]}', 'utf8');
const { encryptedBuffer, meta } = archive.encryptPayloadBuffer(plain, 'كلمة-سر-تجريبية');
const tryDecrypt = (kdfParams) => {
  try { return { ok: true, out: archive.decryptPayloadBuffer(encryptedBuffer, { ...meta, kdfParams }, 'كلمة-سر-تجريبية') }; }
  catch (e) { return { ok: false, code: e && e.code, message: String(e && e.message || e) }; }
};

console.log('\n=== M-17: حدود معاملات scrypt من الملف ===\n');

await test('معاملات النسخة الحقيقية (16384/8/1/32): الملف بيتفكّ', async () => {
  const r = tryDecrypt({ ...meta.kdfParams });
  assert.equal(r.ok, true, 'الملف السليم بقى ما يتفكّش: ' + r.message);
  assert.ok(r.out.equals(plain));
});

for (const [label, params] of [
  ['keyLen=8 (مفتاح أقصر من AES-256)', { N: 16384, r: 8, p: 1, keyLen: 8 }],
  ['N=1048576 (حساب أثقل ٦٤ مرة)', { N: 1048576, r: 8, p: 1, keyLen: 32 }],
  ['r=100000 (ذاكرة ضخمة)', { N: 16384, r: 100000, p: 1, keyLen: 32 }],
  ['N=1000 (مش أس ٢)', { N: 1000, r: 8, p: 1, keyLen: 32 }]
]) {
  await test(`${label}: مرفوض برسالة مسمّاة مش خطأ OpenSSL`, async () => {
    const r = tryDecrypt(params);
    assert.equal(r.ok, false, 'المعامل اتنفّذ');
    assert.equal(r.code, 'KDF_PARAMS_OUT_OF_RANGE', 'الكود ' + r.code + ' · ' + r.message);
    assert.match(r.message, /إعدادات تشفير النسخة/, 'الرسالة مش عربية مسمّاة: ' + r.message);
    assert.doesNotMatch(r.message, /Invalid scrypt|Invalid key length|digital envelope/, 'نص OpenSSL الخام وصل للمستخدم');
  });
}

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
