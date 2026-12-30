'use strict';
/**
 * PC-031 (قرار عبدالعظيم، ١٤ ديسمبر — جولة ب): مفتاح نسخ الأمان.
 *
 * العيب في النسخة السابقة: المفتاح كان ملفاً خاماً **جوه مجلد نسخ الأمان** جنب النسخ نفسها،
 * فأي حد يوصل للمجلد عنده المفتاح والنسخة — تشفير شكلي.
 *
 * القاعدة دلوقتي:
 * - المفتاح محمي بـ**حماية نظام التشغيل** (ويندوز: DPAPI عن طريق Electron `safeStorage`)،
 *   ومخزَّن في `userData/safety-key.bin` — **بره** مجلد نسخ الأمان، ومقروء للجهاز/المستخدم ده بس.
 * - حد ياخد المجلد على جهاز تاني ⇒ ما يقدرش يفك النسخة.
 * - الجهاز نفسه شغال ⇒ نسخة ما قبل المسح/الاستعادة ليها استرجاع عادي.
 * - النقل لجهاز تاني: زر «تصدير نسخة» بأرشيف محمي بكلمة سر يعرفها المالك (backup-export-archive).
 * - لو حماية نظام التشغيل مش متاحة (لينكس بلا keyring، بيئة اختبار): مفتاح مشتق من هوية الجهاز
 *   + ملح محلي في `userData` — برضه **مفيش مفتاح جوه مجلد النسخ**. الحالة دي بتتقال للمحل
 *   بالاسم في نتيجة المسح (`safetyCopyWarning`) بدل ما تدّعي حماية مش موجودة.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const KEY_FILE = 'safety-key.bin';
const SALT_FILE = 'safety-salt.bin';
const LEGACY_KEY_FILE = '.safety-key';

function electronSafeStorage() {
  try {
    const electron = require('electron');
    const ss = electron && electron.safeStorage;
    return ss && typeof ss.encryptString === 'function' && typeof ss.decryptString === 'function' ? ss : null;
  } catch { return null; }
}

function keyFilePath(userDataDir) { return path.join(userDataDir, KEY_FILE); }
function saltFilePath(userDataDir) { return path.join(userDataDir, SALT_FILE); }
function legacyKeyPath(userDataDir) { return path.join(userDataDir, 'safety-backups', LEGACY_KEY_FILE); }

function osProtectionAvailable() {
  const ss = electronSafeStorage();
  if (!ss) return false;
  try { return ss.isEncryptionAvailable() === true; } catch { return false; }
}

function machineIdMaterial() {
  for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try { const t = String(fs.readFileSync(p, 'utf8')).trim(); if (t) return t; } catch { /* مفيش */ }
  }
  return String(os.hostname() || '');
}

function fallbackKey(userDataDir) {
  const saltPath = saltFilePath(userDataDir);
  let salt = null;
  try { salt = fs.readFileSync(saltPath); } catch { salt = null; }
  if (!salt || salt.length < 16) {
    salt = crypto.randomBytes(32);
    fs.writeFileSync(saltPath, salt, { mode: 0o600 });
  }
  const material = [String(process.env.COMPUTERNAME || ''), String(process.env.USERDOMAIN || ''), machineIdMaterial()].join('|');
  return crypto.createHash('sha256').update(material).update(salt).digest('hex');
}

function readRecord(userDataDir) {
  const p = keyFilePath(userDataDir);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

/**
 * معرّف التثبيت: بيتولّد أول مرة ويتخزن في `userData/install-id` — **ثابت عبر تحديثات
 * البرنامج وإعادة تثبيته في مسار تاني** (مجلد البيانات ما بيتغيّرش)، وبيسافر مع مجلد البيانات
 * لو حد نسخه. المفتاح مربوط بيه، مش بمسار التنفيذ.
 */
function installIdPath(userDataDir) { return path.join(userDataDir, 'install-id'); }

function readInstallId(userDataDir) {
  try {
    const id = String(fs.readFileSync(installIdPath(userDataDir), 'utf8')).trim();
    if (/^[0-9a-f-]{36}$/i.test(id)) return id;
  } catch { /* مفيش */ }
  return '';
}

function ensureInstallId(userDataDir) {
  const existing = readInstallId(userDataDir);
  if (existing) return existing;
  const id = crypto.randomUUID();
  try { fs.writeFileSync(installIdPath(userDataDir), id + '\n', { mode: 0o600 }); } catch { /* لا */ }
  return id;
}

/**
 * حماية المفتاح على الجهاز ده:
 * - `protectedByOs` ⇒ المفتاح نفسه مشفّر بـsafeStorage (DPAPI): مربوط بالمستخدم والجهاز،
 *   فأي مجلد منسوخ على جهاز/مستخدم تاني مش هيفك. **ومش مربوط بأي مسار**، فتحديث البرنامج أو
 *   إعادة تثبيته في مسار تاني ما بيكسرش النسخ.
 * - بديل بلا حماية نظام التشغيل: مفتاح مشتق من هوية الجهاز + ملح، **وشرط إضافي إن مسار مجلد
 *   البيانات هو نفسه** — لأن مفيش حاجة تانية تربطه بالتركيب. الحالة دي بتتقال للمحل بالاسم.
 */
function recordMatchesInstall(record, userDataDir) {
  if (!record || typeof record !== 'object') return false;
  const current = readInstallId(userDataDir);
  if (!current || String(record.installId || '') !== current) return false;
  if (record.protectedByOs === true) return true;
  return String(record.userDataPath || '') === path.resolve(String(userDataDir || ''));
}

// R-140 (v3): المفتاح عشوائي وملفوف AES-256-GCM بمفتاح اشتقاق scrypt من هوية الجهاز+الملح+معرّف
// التثبيت — لا بديل قابل للاشتقاق وحده يعيد المفتاح، والملف لا يحمل المفتاح صريحًا ولا مشتقًا مباشرًا.
function wrapKeyV3(keyHex, userDataDir) {
  const salt = crypto.randomBytes(32);
  const kek = crypto.scryptSync([machineIdMaterial(), String(process.env.COMPUTERNAME || ''), ensureInstallId(userDataDir)].join('|'), salt, 32, { N: 16384, r: 8, p: 1 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  const data = Buffer.concat([cipher.update(Buffer.from(keyHex, 'hex')), cipher.final()]);
  return { wrapAlg: 'aes-256-gcm+scrypt', wrapSalt: salt.toString('base64'), wrapIv: iv.toString('base64'), wrapTag: cipher.getAuthTag().toString('base64'), wrappedKey: data.toString('base64') };
}
function unwrapKeyV3(record, userDataDir) {
  try {
    const kek = crypto.scryptSync([machineIdMaterial(), String(process.env.COMPUTERNAME || ''), ensureInstallId(userDataDir)].join('|'), Buffer.from(String(record.wrapSalt || ''), 'base64'), 32, { N: 16384, r: 8, p: 1 });
    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, Buffer.from(String(record.wrapIv || ''), 'base64'));
    decipher.setAuthTag(Buffer.from(String(record.wrapTag || ''), 'base64'));
    const key = Buffer.concat([decipher.update(Buffer.from(String(record.wrappedKey || ''), 'base64')), decipher.final()]);
    return key.length === 32 ? key.toString('hex') : '';
  } catch { return ''; }
}
function writeRecordV3(userDataDir, keyHex, protectedByOs, blob) {
  const record = { v: 3, installId: ensureInstallId(userDataDir), userDataPath: path.resolve(String(userDataDir)), protectedByOs: !!protectedByOs };
  if (protectedByOs && blob) record.blob = blob;
  else Object.assign(record, wrapKeyV3(keyHex, userDataDir));
  fs.writeFileSync(keyFilePath(userDataDir), JSON.stringify(record), { mode: 0o600 });
  return record;
}
// كاش ببصمة السجل: scrypt غالية وreadSafetyKey بتتنادى كتير (ختم/نسخ) — نفس السجل ⇒ نفس المفتاح.
const keyCache = new Map();
function recordFingerprint(record, userDataDir) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(record)).update('|').update(path.resolve(String(userDataDir || '')))
    .update('|').update(readInstallId(userDataDir)).digest('hex');
}
function keyFromRecord(record, userDataDir) {
  const fp = recordFingerprint(record, userDataDir);
  if (keyCache.has(fp)) return keyCache.get(fp);
  const key = keyFromRecordUncached(record, userDataDir);
  if (key) { if (keyCache.size > 8) keyCache.clear(); keyCache.set(fp, key); }
  return key;
}
function keyFromRecordUncached(record, userDataDir) {
  if (record && record.v === 3 && record.protectedByOs !== true) return unwrapKeyV3(record, userDataDir);
  if (record && record.protectedByOs === true) {
    const ss = electronSafeStorage();
    if (!ss) return '';
    try {
      const hex = String(ss.decryptString(Buffer.from(String(record.blob || ''), 'base64')) || '').trim();
      return /^[0-9a-f]{64}$/.test(hex) ? hex : '';
    } catch { return ''; }
  }
  return fallbackKey(userDataDir);
}

/** المفتاح الحالي، أو '' لو مفيش مفتاح (نسخة قديمة غير مشفّرة / تركيب تاني). */
function readSafetyKey(userDataDir) {
  if (!userDataDir) return '';
  const legacy = legacyKeyPath(userDataDir);
  if (fs.existsSync(legacy)) {
    let hex = '';
    try { hex = String(fs.readFileSync(legacy, 'utf8')).trim(); } catch { hex = ''; }
    if (/^[0-9a-f]{64}$/.test(hex)) {
      const ss = electronSafeStorage();
      if (ss && osProtectionAvailable()) {
        try {
          writeRecordV3(userDataDir, hex, true, Buffer.from(ss.encryptString(hex)).toString('base64'));
          fs.unlinkSync(legacy);
        } catch { /* يفضل الخام لحد ما الحماية تبقى متاحة */ }
      }
      return hex;
    }
  }
  const record = readRecord(userDataDir);
  if (record) {
    if (!recordMatchesInstall(record, userDataDir)) return '';
    const key = keyFromRecord(record, userDataDir);
    if (key && record.v !== 3 && record.protectedByOs !== true) {
      try { writeRecordV3(userDataDir, key, false); } catch { /* الترحيل لا يكسر القراءة */ }
    }
    return key;
  }
  if (fs.existsSync(saltFilePath(userDataDir))) return fallbackKey(userDataDir);
  return '';
}

/**
 * يرجّع { key, protectedByOs, warning }.
 * `key` فاضي = مفيش تشفير متاح ⇒ نسخة الأمان تُرفض (XLSX33-15) ولا تُكتب خامًا.
 */
function ensureSafetyKey(userDataDir) {
  const existing = readSafetyKey(userDataDir);
  if (existing) return { key: existing, protectedByOs: osProtectionAvailable(), warning: '' };
  // AGP-074 (مقاس المشرف ١١:٢١): لو ملف المفتاح موجود بس مش مقروء (install-id اتغيّر/الملف
  // اتنقل)، الكود كان بيولّد مفتاح جديد **بلا تحذير** والنسخ القديمة تفضل على القرص ومحدش
  // يعرف إنها بقت غير قابلة للفتح — فقدان مفتاح صامت. التحذير بيتولّد من وجود الملف نفسه.
  let staleKeyFile = false;
  try { staleKeyFile = fs.existsSync(keyFilePath(userDataDir)); } catch { staleKeyFile = false; }
  const staleWarning = staleKeyFile
    ? 'مفتاح تشفير النسخ القديم موجود على الجهاز بس مش مقروء (اتغيّرت هوية التثبيت أو الملف اتنقل) — '
      + 'النسخ الاحتياطية القديمة مش هتتفتح بالمفتاح الجديد. خد نسخة مشفّرة بكلمة سر من شاشة النسخ الاحتياطي قبل أي مسح.'
    : '';
  const resolved = path.resolve(String(userDataDir || ''));
  const installId = ensureInstallId(userDataDir);
  const ss = electronSafeStorage();
  if (ss && osProtectionAvailable()) {
    const key = crypto.randomBytes(32).toString('hex');
    writeRecordV3(userDataDir, key, true, Buffer.from(ss.encryptString(key)).toString('base64'));
    return { key, protectedByOs: true, warning: staleWarning };
  }
  try {
    const key = crypto.randomBytes(32).toString('hex');
    writeRecordV3(userDataDir, key, false);
    return {
      key,
      protectedByOs: false,
      warning: staleWarning + (staleWarning ? ' ' : '') + 'نسخة الأمان متشفّرة بمفتاح مشتق من هوية الجهاز (حماية نظام التشغيل مش متاحة على الجهاز ده) — '
        + 'مش هتتفتح على جهاز تاني. للنقل: صدّر نسخة بكلمة سر من شاشة النسخ الاحتياطي.'
    };
  } catch {
    return {
      key: '',
      protectedByOs: false,
      warning: staleWarning + (staleWarning ? ' ' : '') + 'تعذّر تجهيز مفتاح تشفير لنسخة الأمان — العملية هتقف ومش هتتكتب نسخة غير مشفّرة. '
        + 'الملف مقروء لأي حد يوصل لمجلد النسخ؛ انقل نسخة مشفّرة بكلمة سر من شاشة النسخ الاحتياطي.'
    };
  }
}

module.exports = {
  KEY_FILE,
  SALT_FILE,
  LEGACY_KEY_FILE,
  keyFilePath,
  legacyKeyPath,
  osProtectionAvailable,
  readSafetyKey,
  ensureSafetyKey,
  wrapKeyV3,
  unwrapKeyV3
};
