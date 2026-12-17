/**
 * بند 22 — البرنامج بيقبل كود 7 أيام بأي صيغة المولّد ممكن يبعتها (حكم 11 ديسمبر)
 * =================================================================================
 * البلاغ: «كود 7 أيام بيرفضه البرنامج». باتش 19 صلّح السبب الجذري (الرفض بتاريخ توليد الكود)،
 * والحارس ده بيقفل الباب اللي حواليه: كل صيغ نوع/انتهاء الكود السبعة أيام اللي المولّد ممكن
 * يبعتها، وكود مخصص لجهاز تاني، وPERM، وسنوي.
 *
 * كل الحالات بتتوقّع بمفتاح اختبار على المدقق الحقيقي (verifyLicenseCode) — نفس فك الترميز،
 * نفس فحص الصيغة، نفس ربط الجهاز، ونفس crypto.verify. اللي بيتغيّر مرساة الثقة بس.
 *
 * التشغيل: node tests/item22-seven-day-code-shapes.test.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import Module from 'node:module';
import { installAnchoredLicense } from './helpers/item36-test-license-signer.mjs';

const ROOT = process.cwd();
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const lic = installAnchoredLicense(ROOT, publicKey.export({ type: 'spki', format: 'pem' }));
const mid = lic.getMachineId();
const ymd = (d) => String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
const daysAgo = (n) => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };
const daysAhead = (n) => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };

function sign(f) {
  const payload = lic.encodePayload({
    productId: lic.PRODUCT_ID, machineId: f.machineId || mid, type: f.type, expiry: f.expiry,
    firstActivation: f.firstActivation, reissueCount: f.reissueCount || 0, issuedAt: f.issuedAt
  });
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
  return lic.CODE_PREFIX + '.' + Buffer.from(payload, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
const localDayIndex = (iso) => { const d = new Date(iso); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); };

console.log('\n=== صيغ كود السبعة أيام ===\n');
console.log('  productId=' + lic.PRODUCT_ID + ' · machineId=' + mid);

const shapes = [
  ['WEEK + expiry=7', { type: 'WEEK', expiry: '7' }],
  ['WEEK + expiry=7D', { type: 'WEEK', expiry: '7D' }],
  ['WEEK + expiry=WEEK (افتراضي النوع)', { type: 'WEEK', expiry: 'WEEK' }],
  ['TRIAL7 + expiry=7', { type: 'TRIAL7', expiry: '7' }],
  ['DAYS7 + expiry=7', { type: 'DAYS7', expiry: '7' }],
  ['TEMP7 + expiry=7', { type: 'TEMP7', expiry: '7' }],
  ['WEEK + تاريخ مطلق (إصدار + 7)', { type: 'WEEK', expiry: daysAhead(7) }]
];
for (const [label, shape] of shapes) {
  for (const age of [0, 10]) {
    test('مقبول: ' + label + ' · اتولّد قبل ' + age + ' يوم', () => {
      const r = lic.verifyLicenseCode(sign({ ...shape, firstActivation: daysAgo(age), issuedAt: daysAgo(age) }), mid);
      assert.equal(r.valid, true, 'اترفض: ' + r.reason + ' — ' + (r.message || ''));
      assert.equal(r.type, 'temporary', 'النوع: ' + r.type);
    });
  }
}

test('PERM دائم', () => {
  const r = lic.verifyLicenseCode(sign({ type: 'PERM', expiry: 'PERM', firstActivation: daysAgo(0), issuedAt: daysAgo(0) }), mid);
  assert.equal(r.valid, true, 'PERM اترفض: ' + r.reason);
  assert.equal(r.type, 'permanent');
});

test('سنوي: 365 يوم من التفعيل (الصف)، مش من تاريخ التوليد', () => {
  const r = lic.verifyLicenseCode(sign({ type: 'YEAR', expiry: '365', firstActivation: daysAgo(10), issuedAt: daysAgo(10) }), mid);
  assert.equal(r.valid, true, 'سنوي اترفض: ' + r.reason);
  assert.equal(r.type, 'yearly');
  const req = Module.createRequire(import.meta.url);
  const activationExpiry = req(path.join(ROOT, 'electron', 'activationExpiry.cjs'));
  const rowExpiry = activationExpiry.expiryForRow(r, Date.now(), {});
  const days = localDayIndex(rowExpiry) - localDayIndex(new Date().toISOString());
  assert.equal(days, 365, 'مدة الصف: ' + days);
});

test('كود جهاز تاني ⇒ مرفوض برسالة مسمّاة (مش اتهام)', () => {
  const r = lic.verifyLicenseCode(sign({ type: 'WEEK', expiry: '7', firstActivation: daysAgo(0), issuedAt: daysAgo(0), machineId: 'AAAABBBBCCCCDDDDEEEEFFFF00001111' }), mid);
  assert.equal(r.valid, false, 'كود جهاز تاني اتحسب صالح');
  assert.equal(r.reason, 'code_other_device', 'السبب: ' + r.reason);
  assert.equal(/مزوّر|تالف/.test(String(r.message)), false, 'رسالة بتتهم: ' + r.message);
});

console.log('\n  النتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل\n');
process.exit(failed ? 1 : 0);
