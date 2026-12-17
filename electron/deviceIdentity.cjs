'use strict';
/**
 * PC-004 (قرار عبدالعظيم، ١٥ ديسمبر): هوية الجهاز العشوائية.
 *
 * العيب القديم: بصمة الجهاز كانت مشتقة من `hostname|platform|arch|cpuModel|totalMem`،
 * يعني (أ) جهازين بنفس الموديل والاسم = نفس البصمة = كود واحد يفتح الاتنين،
 * (ب) أي حد يعرف مواصفات الجهاز يقدر يحسب البصمة ويولّد كود.
 *
 * الحل: ١٢٨ بت عشوائية تُنشأ مرة واحدة على الجهاز، محفوظة في `userData/device-identity.bin`
 * مشفّرة بـsafeStorage (ويندوز: DPAPI، مربوط بالمستخدم والجهاز). البصمة = sha256 للهوية دي.
 * العتاد بقى **إشارة مساعدة** (`getHardwareFingerprint`) مش إثبات ملكية.
 *
 * لو حماية نظام التشغيل مش متاحة (لينكس بلا keyring، بيئة اختبار) بنكتب الهوية بصلاحية
 * 0600 ونرجّع `protectedByOs: false` — البرنامج ما بيدّعيش حماية مش موجودة.
 *
 * **الترحيل:** تثبيت اتحمّل قبل الهوية صفّه شايل بصمة العتاد القديمة، والكود المدفوع شايل نفس
 * البصمة. التثبيت ده بيفضل على بصمة العتاد (`keepLegacy` في license.cjs) و**ملف الهوية ما
 * بيتكتبش** — تحويله لهوية جديدة كان هيقفل الكود المدفوع، لأن الكود نفسه مربوط بالبصمة القديمة.
 * الهوية العشوائية للتثبيتات الجديدة بس.
 */
const fs = require('fs');
const path = require('path');

const IDENTITY_FILE = 'device-identity.bin';

function electronSafeStorage() {
  try {
    const electron = require('electron');
    const ss = electron && electron.safeStorage;
    return ss && typeof ss.encryptString === 'function' && typeof ss.decryptString === 'function' ? ss : null;
  } catch { return null; }
}

function osProtectionAvailable() {
  const ss = electronSafeStorage();
  if (!ss) return false;
  try { return typeof ss.isEncryptionAvailable === 'function' ? !!ss.isEncryptionAvailable() : true; }
  catch { return false; }
}

function identityPath(userDataDir) { return path.join(userDataDir, IDENTITY_FILE); }

/** مخزن الهوية اللي `license.cjs` بيقرأ منه ويكتب فيه. */
function makeStore(userDataDir) {
  const file = identityPath(userDataDir);
  return {
    file,
    read() {
      let raw;
      try { raw = fs.readFileSync(file); } catch { return ''; }
      const ss = osProtectionAvailable() ? electronSafeStorage() : null;
      if (ss) {
        try { return String(ss.decryptString(raw) || '').trim(); }
        catch { return ''; } // ملف تابع لجهاز/مستخدم تاني: ما ينفعش يُقرأ، وبيتعامل كأنه مش موجود
      }
      try { return String(raw.toString('utf8') || '').trim(); } catch { return ''; }
    },
    write(id) {
      const text = String(id || '').trim();
      if (!/^[0-9A-F]{32}$/.test(text)) throw new Error('هوية جهاز غير صالحة');
      const ss = osProtectionAvailable() ? electronSafeStorage() : null;
      const payload = ss ? ss.encryptString(text) : Buffer.from(text, 'utf8');
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { /* موجود */ }
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, payload, { mode: 0o600 });
      fs.renameSync(tmp, file);
      try { fs.chmodSync(file, 0o600); } catch { /* ويندوز ما بيدعمهاش */ }
      return true;
    },
    protectedByOs: osProtectionAvailable()
  };
}

module.exports = { makeStore, identityPath, osProtectionAvailable, IDENTITY_FILE };
