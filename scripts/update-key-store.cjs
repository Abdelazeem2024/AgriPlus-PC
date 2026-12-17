'use strict';
/**
 * AGP-080 — مخزن مفتاح تحديث **مربوط بالجهاز** (DPAPI).
 *
 * المقاس على البناء المسلَّم: مفتاح التحديث الخاص كان بيتصدّر PEM **بلا تشفير**، وبعد كده بقى
 * يتصدّر مشفّر بعبارة سر (`AGRI_UPDATE_KEY_PASSPHRASE`). التشفير لوحده مش كفاية: الملف المشفّر
 * + عبارة السر اللي على نفس الجهاز = المفتاح بيتنقل ويتستخدم في أي مكان.
 *
 * القرار (قرار المالك ١٥ ديسمبر، وممنوع أي حل مدفوع): المفتاح بيتخزن **مختوم بـDPAPI** بنطاق
 * المستخدم الحالي على ويندوز. النسخة المختومة ما بتتفكش على جهاز تاني ولا بمستخدم تاني — يعني
 * نسخ الملف مش كفاية. والأداة بترفض أي مفتاح خاص **نص صريح**.
 *
 * التصميم بيفصل السياسة عن نظام التشغيل: `createKeyStore({ protect, unprotect, platform })`
 * بياخد الختم كوظيفة، والتنفيذ الحقيقي على ويندوز بينده PowerShell/DPAPI. الفحص بيقيس السياسة
 * بخاتم مزيّف بيحاكي «جهاز تاني» — يعني السلوك مقيس، واللي مش مقيس هنا هو نداء ويندوز نفسه.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEVICE_BOUND_EXT = '.dpapi';
const PLAINTEXT_REFUSAL = 'مفتاح التحديث الخاص لازم يكون مختوم على الجهاز (DPAPI) — ملف PEM نص صريح مرفوض.';
const FOREIGN_DEVICE_REFUSAL = 'المفتاح مختوم على جهاز/مستخدم تاني — ما بيتفكش هنا.';
const DPAPI_UNAVAILABLE = 'ختم DPAPI متاح على ويندوز بس — على النظام ده استخدم جهاز التوقيع.';

/** الختم الحقيقي على ويندوز: DPAPI بنطاق المستخدم الحالي عبر PowerShell. */
function dpapiProtect(text) {
  if (process.platform !== 'win32') throw Object.assign(new Error(DPAPI_UNAVAILABLE), { code: 'E_DPAPI_UNAVAILABLE' });
  const script = [
    'Add-Type -AssemblyName System.Security;',
    '$in=[Console]::In.ReadToEnd();',
    '$bytes=[Text.Encoding]::UTF8.GetBytes($in);',
    '$sealed=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Console]::Out.Write([Convert]::ToBase64String($sealed));'
  ].join(' ');
  const res = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { input: text, encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout) throw Object.assign(new Error(DPAPI_UNAVAILABLE + ' ' + String(res.stderr || '').slice(0, 120)), { code: 'E_DPAPI_UNAVAILABLE' });
  return res.stdout.trim();
}

function dpapiUnprotect(blob) {
  if (process.platform !== 'win32') throw Object.assign(new Error(DPAPI_UNAVAILABLE), { code: 'E_DPAPI_UNAVAILABLE' });
  const script = [
    'Add-Type -AssemblyName System.Security;',
    '$in=[Console]::In.ReadToEnd();',
    '$sealed=[Convert]::FromBase64String($in);',
    '$bytes=[Security.Cryptography.ProtectedData]::Unprotect($sealed,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes));'
  ].join(' ');
  const res = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { input: blob, encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout) throw Object.assign(new Error(FOREIGN_DEVICE_REFUSAL), { code: 'E_KEY_FOREIGN_DEVICE' });
  return res.stdout;
}

function createKeyStore(options = {}) {
  const protect = typeof options.protect === 'function' ? options.protect : dpapiProtect;
  const unprotect = typeof options.unprotect === 'function' ? options.unprotect : dpapiUnprotect;

  return {
    /** يختم المفتاح على الجهاز ويكتبه. الملف لازم يكون `.dpapi` — أي امتداد تاني مرفوض. */
    sealToFile(plainPem, file) {
      const target = path.resolve(String(file || ''));
      if (path.extname(target).toLowerCase() !== DEVICE_BOUND_EXT) {
        throw Object.assign(new Error('ملف المفتاح المختوم لازم يكون بامتداد ' + DEVICE_BOUND_EXT), { code: 'E_KEY_BAD_EXTENSION' });
      }
      const sealed = protect(String(plainPem));
      fs.writeFileSync(target, sealed, { flag: 'wx', mode: 0o600 });
      return target;
    },
    /** يقرا المفتاح ويفكّه. نسخة من جهاز تاني بترفض بالاسم. */
    openFromFile(file) {
      const target = path.resolve(String(file || ''));
      if (path.extname(target).toLowerCase() !== DEVICE_BOUND_EXT) {
        throw Object.assign(new Error(PLAINTEXT_REFUSAL), { code: 'E_KEY_NOT_DEVICE_BOUND' });
      }
      if (!fs.existsSync(target)) throw Object.assign(new Error('ملف المفتاح المختوم مش موجود: ' + target), { code: 'E_KEY_MISSING' });
      const blob = fs.readFileSync(target, 'utf8').trim();
      try {
        return unprotect(blob);
      } catch (err) {
        throw Object.assign(new Error(FOREIGN_DEVICE_REFUSAL), { code: 'E_KEY_FOREIGN_DEVICE', cause: err });
      }
    }
  };
}

module.exports = {
  createKeyStore,
  dpapiProtect,
  dpapiUnprotect,
  DEVICE_BOUND_EXT,
  PLAINTEXT_REFUSAL,
  FOREIGN_DEVICE_REFUSAL,
  DPAPI_UNAVAILABLE
};
