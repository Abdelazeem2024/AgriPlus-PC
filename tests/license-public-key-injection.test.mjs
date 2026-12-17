/**
 * حارس حقن المفتاح العام: بعد الحقن، كود بيتولّد بالمفتاح الجديد بيتقبل، وكود بمفتاح تاني يترفض.
 *
 * المقيس: `scripts/inject-public-key.cjs` بيستبدل كتلة `PUBLIC_KEY_PEM` **بس** في
 * `electron/license.cjs`، وبيتحقق إن المفتاح Ed25519 صالح، وبيعيد بناء البيان.
 * الاختبار بيشتغل بمفتاحين مؤقتين مولَّدين جوه الاختبار — مش مفتاح المالك.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const inject = require(path.join(ROOT, 'scripts', 'inject-public-key.cjs'));
const LICENSE = path.join(ROOT, 'electron', 'license.cjs');

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const kpA = crypto.generateKeyPairSync('ed25519');
const kpB = crypto.generateKeyPairSync('ed25519');
const pemA = kpA.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const pemB = kpB.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const source = fs.readFileSync(LICENSE, 'utf8');

const tmpFile = path.join(ROOT, 'electron', `.tmp-injected-${process.pid}.cjs`);
const cleanup = () => { try { fs.unlinkSync(tmpFile); } catch { /* ignore */ } };
process.on('exit', cleanup);

test('١) الحقن بيستبدل كتلة المفتاح بس وبيسيب باقي الملف زي ما هو', () => {
  const out = inject.stampPublicKey(source, pemA);
  assert.ok(out.source.includes(inject.normalizePem(pemA)), 'المفتاح مش في النص الناتج');
  const strip = (s) => s.replace(/const PUBLIC_KEY_PEM = `[\s\S]*?`;/, '');
  assert.equal(strip(out.source), strip(source), 'الحقن غيّر أكتر من كتلة المفتاح');
});

test('٢) مفتاح مش Ed25519 أو مش صالح يترفض', () => {
  assert.throws(() => inject.stampPublicKey(source, 'not-a-key'), /base64|صالح/);
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.throws(() => inject.stampPublicKey(source, rsa), /Ed25519/);
});

test('٣) كود موقَّع بالمفتاح المحقون بيتقبل، وكود بمفتاح تاني يترفض', () => {
  fs.writeFileSync(tmpFile, inject.stampPublicKey(source, pemA).source, 'utf8');
  const mod = require(tmpFile);
  const mid = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';
  const payload = mod.encodePayload({
    productId: mod.PRODUCT_ID, machineId: mid, type: 'PERM', expiry: 'PERM',
    firstActivation: '20260101', reissueCount: 0, issuedAt: '20260101'
  });
  const sign = (priv) => `${mod.CODE_PREFIX}.${Buffer.from(payload, 'utf8').toString('base64url')}.${crypto.sign(null, Buffer.from(payload, 'utf8'), priv).toString('base64url')}`;
  const good = mod.verifyLicenseCode(sign(kpA.privateKey), mid);
  assert.equal(good.valid, true, 'الكود بالمفتاح المحقون اترفض: ' + good.message);
  const bad = mod.verifyLicenseCode(sign(kpB.privateKey), mid);
  assert.equal(bad.valid, false, 'كود بمفتاح تاني اتحقق — الحقن مش بيفصل المفاتيح');
});

test('٤) --check بيعاين بلا كتابة (بايتات الملف ما بتتغيّرش)', () => {
  const before = fs.readFileSync(LICENSE);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'inject-public-key.cjs'), '--key-file', path.join(ROOT, 'tests', 'helpers', '__no_such_key__.txt'), '--check'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, '--key-file مش موجود المفروض يفشل');
  assert.deepEqual(fs.readFileSync(LICENSE), before, 'الملف اتغيّر في وضع المعاينة');
});

test('٥) بصمة المفتاح مختلفة بين مفتاحين (وسيلة التأكد إن اللي اتحقن هو اللي اتبعت)', () => {
  assert.notEqual(inject.keyFingerprint(pemA), inject.keyFingerprint(pemB));
  assert.equal(inject.keyFingerprint(pemA), inject.keyFingerprint(inject.normalizePem(pemA)));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
