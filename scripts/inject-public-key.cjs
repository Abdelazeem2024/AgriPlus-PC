#!/usr/bin/env node
/**
 * حقن المفتاح العام في `electron/license.cjs` — أمر واحد للنسخة النهائية.
 *
 * اللي بيعمله: يقرا المفتاح (ملف أو stdin)، يتأكد إنه Ed25519 SPKI صالح، يستبدل كتلة
 * `PUBLIC_KEY_PEM` (ومش أي حاجة تانية)، يزوّد رقم النسخة في `package.json`، ويعيد بناء
 * بيان السلامة — وبعدها يتحقق إن الملف اللي على القرص بيفتح فعلاً وبيحمل نفس المفتاح.
 *
 * ما بيعملش: ما بيبنيش الزيب، وما بيشغّلش البوابة — دول في `final-release.sh` (خطوة منفصلة
 * بتفشل بصوت عالي).
 *
 * الاستخدام:
 *   node scripts/inject-public-key.cjs --key-file /path/to/public-key.txt --version 1.7.31
 *   node scripts/inject-public-key.cjs --key-file k.txt --check      # معاينة بس، بلا كتابة
 *   cat k.txt | node scripts/inject-public-key.cjs --stdin --version 1.7.31
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const LICENSE_PATH = path.join(ROOT, 'electron', 'license.cjs');
const PACKAGE_PATH = path.join(ROOT, 'package.json');
const KEY_BLOCK = /const PUBLIC_KEY_PEM = `[\s\S]*?`;/;

function fail(message) {
  console.error('❌ ' + message);
  process.exit(1);
}

/** يقبل PEM كامل أو جسم base64 بس (زي ما بيتنسخ من `public-key.txt` أو من رسالة شات). */
function normalizePem(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) throw new Error('المفتاح فاضي');
  const body = text.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(body)) throw new Error('محتوى المفتاح مش base64 صالح');
  const lines = body.match(/.{1,64}/g) || [];
  return '-----BEGIN PUBLIC KEY-----\n' + lines.join('\n') + '\n-----END PUBLIC KEY-----';
}

function validatePem(pem) {
  let key;
  try { key = crypto.createPublicKey(pem); } catch (e) { throw new Error('مفتاح عام مش صالح: ' + (e && e.message)); }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('المفتاح مش Ed25519 (طلع ' + key.asymmetricKeyType + ')');
  return key;
}

/** بصمة قصيرة للمفتاح — تظهر في اللوج عشان تتأكد إن اللي اتحقن هو اللي اتبعت. */
function keyFingerprint(pem) {
  const der = validatePem(pem).export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/**
 * النواة النقية: بتاخد نص `license.cjs` والمفتاح، وبترجّع النص بعد الحقن.
 * مستخدمة من السكربت ومن الحارس — نفس المنطق، مش نسختين.
 */
function stampPublicKey(source, rawPem) {
  const pem = normalizePem(rawPem);
  validatePem(pem);
  if (!KEY_BLOCK.test(source)) throw new Error('مش لاقي كتلة PUBLIC_KEY_PEM في license.cjs');
  const before = source.match(KEY_BLOCK)[0];
  const after = 'const PUBLIC_KEY_PEM = `' + pem + '`;';
  if (before === after) throw new Error('المفتاح ده محقون بالفعل — مفيش تغيير');
  return { source: source.replace(KEY_BLOCK, after), pem, fingerprint: keyFingerprint(pem) };
}

function readKeyArg(argv) {
  const i = argv.indexOf('--key-file');
  if (i >= 0) {
    const p = argv[i + 1];
    if (!p) fail('--key-file محتاج مسار');
    if (!fs.existsSync(p)) fail('مفيش ملف بالمسار: ' + p);
    return fs.readFileSync(p, 'utf8');
  }
  if (argv.includes('--stdin')) return fs.readFileSync(0, 'utf8');
  fail('مرّر --key-file <path> أو --stdin');
  return '';
}

function main() {
  const argv = process.argv.slice(2);
  const raw = readKeyArg(argv);
  const check = argv.includes('--check');
  const vi = argv.indexOf('--version');
  const version = vi >= 0 ? String(argv[vi + 1] || '').trim() : '';

  const source = fs.readFileSync(LICENSE_PATH, 'utf8');
  let stamped;
  try { stamped = stampPublicKey(source, raw); } catch (e) { fail(e.message); }

  if (check) {
    console.log('معاينة: بصمة المفتاح ' + stamped.fingerprint + ' · النسخة ' + (version || '(ما اتغيّرتش)'));
    return;
  }

  fs.writeFileSync(LICENSE_PATH, stamped.source, 'utf8');

  if (version) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) fail('رقم النسخة مش بالشكل x.y.z: ' + version);
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_PATH, 'utf8'));
    pkg.version = version;
    fs.writeFileSync(PACKAGE_PATH, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  }

  // إعادة بناء البيان: أي تعديل في electron/*.cjs من غيره بيخلي كل حفظ يرجّع tampered.
  const { execFileSync } = require('child_process');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-integrity-manifest.cjs')], { stdio: 'inherit' });

  // تحقق من القرص: الملف اللي هيتشحن بيفتح فعلاً وبيحمل نفس المفتاح.
  delete require.cache[LICENSE_PATH];
  const loaded = require(LICENSE_PATH);
  const onDisk = fs.readFileSync(LICENSE_PATH, 'utf8');
  if (!onDisk.includes(stamped.pem)) fail('المفتاح مش في الملف بعد الكتابة');
  if (typeof loaded.verifyLicenseCode !== 'function') fail('license.cjs المحقون ما بيفتحش أو ناقص verifyLicenseCode');

  console.log('✔ المفتاح اتحقن: بصمة ' + stamped.fingerprint + ' · PRODUCT_ID ' + loaded.PRODUCT_ID +
    (version ? ' · النسخة ' + version : ''));
  console.log('  الخطوة اللي بعدها: البوابة الكاملة + npm test + زيب (final-release.sh).');
}

module.exports = { stampPublicKey, normalizePem, validatePem, keyFingerprint };

if (require.main === module) main();
