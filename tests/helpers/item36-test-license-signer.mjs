/**
 * مولّد أكواد للاختبار — بيمرّن **المدقّق الحقيقي** (electron/license.cjs) مش بديل.
 * =================================================================================
 * المشكلة: المفتاح العام اللي البرنامج بيتحقق بيه هو مفتاح البائع، ومفتاحه الخاص مش في الشجرة،
 * فمفيش طريقة تولّد كود صالح للاختبار بلا المفتاح ده.
 *
 * الحل: بنولّد زوج مفاتيح Ed25519 وقت التشغيل، وبنحمّل نسخة من `license.cjs` **بالمفتاح العام
 * بتاعنا في الذاكرة بس** (الملف على القرص ما بيتغيّرش). بعد كده بنوقّع أكواد حقيقية بالمفتاح
 * الخاص، والتحقق اللي بيشتغل هو `verifyLicenseCode` الحقيقي: نفس فك الترميز، نفس فحص الصيغة،
 * نفس ربط الجهاز، ونفس `crypto.verify`. اللي بيتغيّر هو **مرساة الثقة** بس.
 *
 * يعني: المدقّق مُختبَر؛ اللي مش مُختبَر هو مفتاح البائع نفسه (مفيش حد عنده الخاص).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';

/** بيحمّل license.cjs بمفتاح عام بديل، من غير أي تعديل على الملف على القرص. */
export function loadLicenseWithKey(root, publicPem) {
  const file = path.join(root, 'electron', 'license.cjs');
  const src = fs.readFileSync(file, 'utf8');
  const patched = src.replace(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/, publicPem.trim());
  if (patched === src) throw new Error('مفتاح التحقق العام مش موجود في license.cjs — الملف اتغيّر شكله');
  const m = new Module(file, null);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(patched, file);
  return m.exports;
}

/**
 * بيرجع { sign, verify, verifyStored, publicPem }:
 *   sign({ machineId, type, expiry, ... }) ⇒ كود AGRI2 موقّع بمفتاح الاختبار
 *   verify / verifyStored ⇒ دوال التحقق الحقيقية (بمفتاح الاختبار)
 */
/**
 * بيثبّت نسخة license.cjs الموقّعة بمفتاح الاختبار في require.cache **قبل أي تحميل**.
 * من غير كده الحارس بيعتمد على استبدال دالة في كائن الوحدة بعد التحميل — قياس حسب ترتيب
 * التحميل مش حسب السلوك. بعد التثبيت، أي `require('./license.cjs')` من main.cjs أو db.cjs
 * بياخد الوحدة المرساة، ومفيش أي استبدال لاحق.
 */
export function installAnchoredLicense(root, publicPem) {
  const file = path.join(root, 'electron', 'license.cjs');
  const anchored = loadLicenseWithKey(root, publicPem);
  const req = Module.createRequire(import.meta.url);
  const resolved = req.resolve(file);
  req.cache[resolved] = {
    id: resolved, filename: resolved, loaded: true, exports: anchored, children: [],
    paths: Module._nodeModulePaths(path.dirname(resolved))
  };
  return anchored;
}

export function makeTestSigner(root) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const mod = installAnchoredLicense(root, publicPem);

  function sign(fields) {
    const payloadStr = mod.encodePayload({
      productId: fields.productId || mod.PRODUCT_ID,
      machineId: fields.machineId,
      type: fields.type || 'PERM',
      expiry: fields.expiry || 'PERM',
      firstActivation: fields.firstActivation || fields.issuedAt || ymd(new Date()),
      reissueCount: fields.reissueCount == null ? 0 : fields.reissueCount,
      issuedAt: fields.issuedAt || ymd(new Date())
    });
    const sig = crypto.sign(null, Buffer.from(payloadStr, 'utf8'), privatePem);
    return mod.CODE_PREFIX + '.' + Buffer.from(payloadStr, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
  }

  return {
    sign,
    publicPem,
    privatePem,
    mod,
    verify: (code, machineId) => mod.verifyLicenseCode(code, machineId),
    verifyStored: (code, machineId) => mod.isStoredLicenseValid(code, machineId)
  };
}

function ymd(d) {
  return String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
}
