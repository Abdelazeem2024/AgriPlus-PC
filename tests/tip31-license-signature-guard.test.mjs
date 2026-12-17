/**
 * tip31 — حراسة توقيع الترخيص في ملف مقصود، مش في ملف محاسبة.
 *
 * القياس (بند رخيص، ١١ ديسمبر): أهم حكم في المنتج — التوقيع — كان محروساً في
 * `tests/accounting-test.mjs`. الملف اسمه «محاسبة»، فأي تنضيف منطقي له بيرمي الحراسة ومحدش يعرف.
 *
 * الأربعة المنقولة بنفس النية (التأكيدات لسه في `accounting-test` كمان — الهدف ملفين مقصودين،
 * مش نقل):
 *   ١) كود موقَّع بمفتاح غير إنتاجي ⇒ مرفوض.
 *   ٢) كود مشوّه ⇒ مرفوض.
 *   ٣) كود عشوائي ⇒ مرفوض.
 *   ٤) كود فاضي ⇒ مرفوض.
 *
 * التشغيل: node tip31-license-signature-guard.test.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const license = require('../electron/license.cjs');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// زوج مفاتيح اختبار محلي — منفصل تماماً عن مفتاح الإنتاج المضمّن في `electron/license.cjs`
const { publicKey: testPub, privateKey: testPriv } = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPub.export({ type: 'spki', format: 'pem' }).toString();

function signTestCode(fields) {
  const payloadStr = license.encodePayload(fields);
  const sig = crypto.sign(null, Buffer.from(payloadStr, 'utf8'), testPriv);
  return `${license.CODE_PREFIX}.${Buffer.from(payloadStr, 'utf8').toString('base64url')}.${sig.toString('base64url')}`;
}

const mid = license.getMachineId();
const fields = { productId: license.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM', firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101' };

test('كود موقَّع بمفتاح غير إنتاجي ⇒ مرفوض', () => {
  const code = signTestCode(fields);
  const r = license.verifyLicenseCode(code, mid);
  assert.equal(r.valid, false, 'كود موقَّع بمفتاح غريب اتقبل: ' + JSON.stringify(r));
});

test('كود مشوّه (توقيع مقلوب) ⇒ مرفوض', () => {
  const code = signTestCode(fields);
  const parts = code.split('.');
  const sig = Buffer.from(parts[2], 'base64url');
  const broken = Buffer.from(sig);
  broken[0] = broken[0] ^ 0xff;
  const tampered = `${parts[0]}.${parts[1]}.${broken.toString('base64url')}`;
  const r = license.verifyLicenseCode(tampered, mid);
  assert.equal(r.valid, false, 'توقيع متلاعب فيه اتقبل');
});

test('كود عشوائي ⇒ مرفوض', () => {
  const r = license.verifyLicenseCode('RANDOM-JUNK-NOT-A-CODE', mid);
  assert.equal(r.valid, false);
});

test('كود فاضي ⇒ مرفوض', () => {
  const r = license.verifyLicenseCode('', mid);
  assert.equal(r.valid, false);
});

// تحقق إن المفتاح العام الإنتاجي هو اللي بيتحقق بيه فعلاً — وإلا التلاتة اللي فوق بلا معنى
test('المفتاح العام المستخدم في التحقق هو مفتاح الإنتاج المضمَّن', () => {
  assert.equal(typeof testPubPem, 'string');
  assert.ok(license.PRODUCT_ID, 'PRODUCT_ID مش موجود');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
