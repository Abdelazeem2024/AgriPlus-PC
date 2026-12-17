/**
 * بند 36 — نص رفض كود التفعيل ما بيتّهمش العميل (حكم 13:26)
 * =========================================================
 * المقاس: عميل غلط في حرف وهو بيكتب كود دفع فلوسه، فطلع له «كود مزوّر أو تالف».
 * المطلوب: صياغة بتساعده — «الكود مش مقروء أو مش مطابق للجهاز ده — راجع الكود وجرّب تاني»،
 * وبعدها تذكير يبعت رقم الجهاز لو الكود صح ومع ذلك مرفوض.
 *
 * التشغيل: node tests/item36-reject-message.test.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const license = require(path.join(ROOT, 'electron/license.cjs'));
const ls = require(path.join(ROOT, 'electron/licenseState.cjs'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
const ACCUSING = /مزوّر|مزور|تالف|احتيال|غشّ|غش/;
const HELPFUL = ['راجع الكود', 'جرّب تاني'];

console.log('\n=== بند 36: نص رفض الكود ===\n');

test('١) كود بتوقيع مخرَّب: مفيش اتهام، وفيه إرشاد وإحالة للـMachine ID', () => {
  const payload = Buffer.from('PROD-002|M|YEAR|20271211|20261211|0|20261211', 'utf8').toString('base64url');
  const sig = Buffer.from('x'.repeat(64), 'utf8').toString('base64url');
  const res = license.verifyLicenseCode('AGRI2.' + payload + '.' + sig, 'M');
  console.log('      "' + res.message + '"');
  assert.equal(res.valid, false);
  assert.equal(res.reason, 'code_unverified');
  assert.equal(ACCUSING.test(res.message), false, 'الرسالة لسه بتتّهم العميل: ' + res.message);
  for (const phrase of HELPFUL) assert.ok(res.message.includes(phrase), 'ناقص إرشاد: ' + phrase);
  assert.ok(/Machine ID/.test(res.message), 'مفيش إحالة للـMachine ID');
});

test('٢) نص سبب code_rejected في آلة الحالة: مفيش اتهام', () => {
  const st = ls.evaluateLicenseState({
    integrity: { status: 'ok' },
    fingerprint: { status: 'same' },
    expiry: { status: 'unknown', reason: 'code_rejected' },
    record: {},
    now: Date.now()
  });
  console.log('      "' + String(st.message).slice(0, 140) + '"');
  assert.equal(ACCUSING.test(String(st.message)), false, 'لسه فيه اتهام: ' + st.message);
  assert.ok(String(st.message).includes('راجع الكود'), 'مفيش إرشاد');
});

test('٣) كود مش من المنتج لسه بيقول السبب (مش اتهام)', () => {
  const payload = Buffer.from('PROD-002|OTHER|YEAR|20271211|20261211|0|20261211', 'utf8').toString('base64url');
  const sig = Buffer.from('y'.repeat(64), 'utf8').toString('base64url');
  const res = license.verifyLicenseCode('AGRI2.' + payload + '.' + sig, 'M');
  assert.equal(ACCUSING.test(String(res.message)), false, res.message);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (' + passed + '/' + passed + ')' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
