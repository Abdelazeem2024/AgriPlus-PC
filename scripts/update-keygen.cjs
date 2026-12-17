#!/usr/bin/env node
/**
 * توليد **زوج مفاتيح تحديث منفصل** — بديل مستقل عن مفتاح الترخيص.
 *
 * السبب (١٢:٥٨، طلب المشرف): مفتاح الترخيص بيستخدم كل يوم في مولّد الأكواد على جهاز المالك،
 * ومفتاح التحديث معناه **تنفيذ كود على أجهزة كل المحلات**. ربطهم ببعض يخلّي أي تسريب للمفتاح
 * الخاص بالترخيص = القدرة على توقيع تحديث مزوّر. فالافتراضي: **مفتاح تحديث منفصل**.
 *
 * اللي بيعمله:
 *   ١) يوقّع زوج Ed25519 جديد (أو يستخدم مفتاح خاص موجود لو اتبعت `--private`).
 *   ٢) يكتب المفتاح **العام** في `electron/update-pubkey.txt` (للهاتف/جيت هاب).
 *   ٣) يكتب المفتاح العام نفسه في `electron/updates/trust.cjs` بالشكل القانوني الوحيد اللي
 *      `scripts/update-key-gate.cjs` بيقبله — فالتبديل **ملف واحد + أمر واحد**، بلا لمس كود.
 *   ٤) المفتاح **الخاص** ما يتكتبش جوه الشجرة أبداً: مساره لازم يكون بره الريبو، والملف بيتعمل
 *      بصلاحية ٦٠٠، والأمر بيطبع تحذير بالحفظ المشفَّر.
 *
 * الاستخدام:
 *   node scripts/update-keygen.cjs --private ~/agri-update-key.dpapi [--rotate]
 * المفتاح الخاص يُختم DPAPI على جهاز المالك (R-149)؛ --rotate ينقل العام الحالي لقائمة
 * المفاتيح القديمة بتاريخ انتهاء قبل كتابة الجديد. النص الصريح مرفوض إلا --allow-plain صريح.
 */
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUB_FILE = path.join(ROOT, 'electron', 'update-pubkey.txt');
const TRUST_FILE = path.join(ROOT, 'electron', 'updates', 'trust.cjs');

function arg(name, fallback = '') {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return fallback;
  return process.argv[i + 1] || fallback;
}

function pemOfPublic(keyObject) {
  return keyObject.export({ type: 'spki', format: 'pem' }).toString().replace(/\r\n/g, '\n');
}

function hexOf(pem) {
  const raw = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' });
  return raw.subarray(raw.length - 32).toString('hex');
}

function writeTrust(pem) {
  const body = "'use strict';\n"
    + '// Public Ed25519 key for Agri Plus updates; this is not a license key.\n'
    + 'module.exports = ' + JSON.stringify(pem) + ';\n';
  fs.writeFileSync(TRUST_FILE, body, 'utf8');
}

function main() {
  const privatePath = arg('private');
  if (!privatePath) {
    console.error('✖ لازم تحدد مسار المفتاح الخاص بره الشجرة: --private ~/agri-update-key.pem');
    process.exit(2);
  }
  const resolvedPrivate = path.resolve(privatePath);
  const rel = path.relative(ROOT, resolvedPrivate);
  if (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)) {
    console.error('✖ المفتاح الخاص ما ينفعش يتكتب جوه مجلد البرنامج (بيتشحن). اختار مسار بره الشجرة.');
    process.exit(2);
  }

  const existing = arg('from');
  let privateKey;
  let created = false;
  if (existing) {
    privateKey = crypto.createPrivateKey(fs.readFileSync(path.resolve(existing)));
  } else {
    const pair = crypto.generateKeyPairSync('ed25519');
    privateKey = pair.privateKey;
    const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    if (resolvedPrivate.toLowerCase().endsWith('.dpapi')) {
      require('./update-key-store.cjs').createKeyStore().sealToFile(pem, resolvedPrivate);
    } else if (process.argv.includes('--allow-plain')) {
      fs.writeFileSync(resolvedPrivate, pem, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    } else {
      console.error('✖ المفتاح الخاص لازم يكون مختومًا: اختر مسارًا بامتداد .dpapi (أو --allow-plain صريحًا).');
      process.exit(2);
    }
    created = true;
  }
  const publicPem = pemOfPublic(crypto.createPublicKey(privateKey));
  if (process.argv.includes('--rotate')) {
    // تدوير: العام الحالي ينتقل لقائمة القديمة بتاريخ انتهاء (٩٠ يومًا) قبل استبداله.
    try {
      const current = require(TRUST_FILE);
      if (current && current !== publicPem) {
        const ringPath = path.join(ROOT, 'electron', 'updates', 'trustRing.cjs');
        let ring = fs.readFileSync(ringPath, 'utf8');
        const notAfter = new Date(Date.now() + 90 * 86400000).toISOString();
        const entry = `{ pem: ${JSON.stringify(current)}, notAfter: '${notAfter}', label: 'rotated' }`;
        ring = ring.replace(/const RETIRED = \[([\s\S]*?)\];/, (m, inner) => 'const RETIRED = [' + (inner.trim() ? inner.trim() + ',\n  ' : '') + entry + '];');
        fs.writeFileSync(ringPath, ring, 'utf8');
        console.log('  تدوير: المفتاح القديم في القائمة حتى ' + notAfter);
      }
    } catch (e) { console.error('✖ التدوير فشل: ' + e.message); process.exit(2); }
  }
  fs.writeFileSync(PUB_FILE, publicPem, 'utf8');
  writeTrust(publicPem);

  console.log('✔ مفتاح تحديث منفصل اتظبط (مش مفتاح الترخيص):');
  console.log('  الملف العام:  electron/update-pubkey.txt');
  console.log('  ملف الثقة:    electron/updates/trust.cjs (بالشكل القانوني)');
  console.log('  hex للهاتف:   ' + hexOf(publicPem));
  if (created) {
    console.log('  المفتاح الخاص: ' + resolvedPrivate + ' (صلاحية ٦٠٠، بره الشجرة)');
  }
  console.log('\n⚠ المفتاح الخاص **مش** بيتحفظ في الشات ولا في أي زيب بيتشحن. احفظه مشفَّراً بكلمة سر');
  console.log('  (مثال: openssl pkcs8 -topk8 -in <الملف> -out <الملف>.enc -v2 aes-256-cbc) وبعدها امسح الأصل.');
}

main();
