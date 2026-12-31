/**
 * Agri Plus — نظام النسخ الاحتياطي التلقائي المجدول وحماية الترقية
 * ==============================================================
 * - يدعم الجدولة اليومية والأسبوعية + وقت مفضل (عند الفتح أو ساعة محددة HH:MM)
 * - يحفظ أرشيف .agpbackup بفحص تلف SHA-256 (مش إثبات مصدر بلا تشفير) (SQLite Online Backup API + مرفقات + تفضيلات)
 * - يتحقق من سلامة النسخة الجديدة فعلياً قبل حذف أي نسخة قديمة (Verify-before-Prune)
 * - يحتفظ بآخر 7 / 15 / 30 نسخة قابلة للاختيار
 * - يمنع التداخل المتزامن ويمنع الحفظ داخل مجلد تثبيت البرنامج
 * - يوفر قائمة النسخ المتاحة وحجمها وموعد النسخة القادمة وآخر حالة خطأ/نجاح
 */
'use strict';

const fs = require('fs');

/**
 * ١١ ديسمبر (تشغيل حقيقي عند المالك): مجلد النسخ كان بيتعرض بشرطتين («//tmp/backups»).
 * التنضيف من **المصدر** — المسار بيتوحّد وقت القراءة، مش في العرض: فاصل مكرّر بيتحوّل لواحد،
 * وفاصل في الآخر بيتشال (إلا الجذر)، وعلى ويندوز الشرطة المائلة بتبقى معكوسة.
 * مسار UNC («\\server\share») بيتساب بشرطتيه لأنهم معنى مش تكرار.
 */
function tidyFolderPath(raw) {
  const src = String(raw == null ? '' : raw).trim();
  if (!src) return '';
  const win = process.platform === 'win32';
  let out = src.replace(/[\\/]+/g, win ? '\\' : '/');
  if (win && /^\\\\/.test(src)) out = '\\' + out.replace(/^\\+/, '');
  else if (!win && /^\/\//.test(src)) out = '/' + out.replace(/^\/+/, '');
  const isRoot = out === '/' || /^[A-Za-z]:\\?$/.test(out);
  if (!isRoot && out.length > 1) out = out.replace(/[\\/]+$/, '');
  return out;
}
const path = require('path');
const crypto = require('crypto');
const backupArchive = require('./backupArchive.cjs');

let electronApp = null;
let electronSafeStorage = null;
try {
  const electronMod = require('electron');
  electronApp = electronMod.app;
  electronSafeStorage = electronMod.safeStorage || null;
} catch {
  electronApp = null;
  electronSafeStorage = null;
}

const BACKUP_PREFIX = 'agriplus-auto-backup-';
const ALLOWED_RETENTIONS = [7, 15, 30];

function resolveUserDataDir(overrideDir) {
  if (overrideDir) return overrideDir;
  if (electronApp) return electronApp.getPath('userData');
  throw new Error('userDataDir is required outside Electron');
}

function getConfigPath(userDataDir) {
  return path.join(resolveUserDataDir(userDataDir), 'backup-config.json');
}

function todayStr(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function timestampSlug(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}_${hh}-${mm}-${ss}`;
}

function currentHHMM(now = new Date()) {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function sanitizeRetentionCount(raw) {
  const n = Number(raw);
  if (ALLOWED_RETENTIONS.includes(n)) return n;
  return 15;
}

function canUseSafeStorage() {
  try {
    return !!(electronSafeStorage && typeof electronSafeStorage.isEncryptionAvailable === 'function' && electronSafeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function normalizeConfig(raw = {}) {
  const frequency = raw.frequency === 'weekly' ? 'weekly' : 'daily';
  // AGP-214 (مقاس المشرف ١١:٢٥): `25:99` كان بيعدّي فحص الشكل ⇒ `isBackupDue` ما بتتحققش أبداً
  // والنسخ المجدول ميّت بصامت. الوقت بيتفحص كوقت حقيقي (٠٠:٠٠–٢٣:٥٩)، والغلط بيرجع لـ`upon_open`.
  const scheduledTime = (typeof raw.scheduledTime === 'string' && /^(upon_open|\d{2}:\d{2})$/.test(raw.scheduledTime)
    && (raw.scheduledTime === 'upon_open' || (Number(raw.scheduledTime.slice(0, 2)) <= 23 && Number(raw.scheduledTime.slice(3, 5)) <= 59)))
    ? raw.scheduledTime
    : 'upon_open';
  const retentionCount = sanitizeRetentionCount(raw.retentionCount || (raw.retentionDays ? 15 : 15));
  const autoBackupPasswordEnc = typeof raw.autoBackupPasswordEnc === 'string' ? raw.autoBackupPasswordEnc : '';

  return {
    backupPath: typeof raw.backupPath === 'string' ? tidyFolderPath(raw.backupPath) : '',
    enabled: !!raw.enabled,
    frequency,
    scheduledTime,
    retentionCount,
    backupBeforeRestore: raw.backupBeforeRestore !== false,
    backupBeforeMigrate: raw.backupBeforeMigrate !== false,
    encryptAutoBackup: !!raw.encryptAutoBackup && !!autoBackupPasswordEnc,
    autoBackupPasswordEnc,
    hasAutoBackupPassword: !!autoBackupPasswordEnc,
    lastBackupDate: typeof raw.lastBackupDate === 'string' ? raw.lastBackupDate : '',
    lastBackupAt: typeof raw.lastBackupAt === 'string' ? raw.lastBackupAt : '',
    lastBackupFile: typeof raw.lastBackupFile === 'string' ? raw.lastBackupFile : '',
    lastBackupOk: typeof raw.lastBackupOk === 'boolean' ? raw.lastBackupOk : null,
    lastBackupStale: typeof raw.lastBackupStale === 'boolean' ? raw.lastBackupStale : null,
    lastBackupStatus: typeof raw.lastBackupStatus === 'string' ? raw.lastBackupStatus : '',
    lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
    // متوسط ١٧ (قرار المالك): تنبيه النسخة العادية بلا كلمة سر مرة واحدة فقط.
    plainBackupNoticeShownAt: typeof raw.plainBackupNoticeShownAt === 'string' ? raw.plainBackupNoticeShownAt : '',
    lastBackupEncrypted: typeof raw.lastBackupEncrypted === 'boolean' ? raw.lastBackupEncrypted : null
  };
}

/**
 * ١٢ ديسمبر (قارئ H): ملف الإعداد كان بيتكتب في مكانه مباشرة — انقطاع كهرباء في نص الكتابة
 * بيخلّيه JSON مقطوع، و`loadConfig` وقتها كان بيرجّع الافتراضي **ويكتبه فوق إعدادات المحل**،
 * فالنسخ التلقائي ومساره وكلمة سره بتضيع بلا أي إشعار. الكتابة بقت ذرّية (ملف مؤقت + rename).
 */
function writeFileAtomicSync(file, data) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  let fd;
  try {
    fd = fs.openSync(tmp, 'w');
    fs.writeFileSync(fd, data, 'utf8');
    try { fs.fsyncSync(fd); } catch { /* fsync مش متاح على كل نظام ملفات */ }
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, file);
  } catch (e) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

function loadConfig(userDataDir) {
  const file = getConfigPath(userDataDir);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return normalizeConfig({}); // مفيش ملف = أول تشغيل فعلاً
    // الملف موجود ومش مقروء ⇒ مش أول تشغيل. نرجّع الافتراضي للعرض بس، ونعلّم إن الملف مش مقروء
    // عشان `saveConfig` يرفض يكتب فوقه.
    return { ...normalizeConfig({}), __configUnreadable: true, __configError: String((e && e.message) || e) };
  }
  try {
    return normalizeConfig(JSON.parse(raw));
  } catch (e) {
    // ملف مقطوع: ننسخ نسخة منه جانباً (دليل) وما نكتبش فوقه.
    try { fs.copyFileSync(file, `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`); } catch { /* ignore */ }
    return { ...normalizeConfig({}), __configUnreadable: true, __configError: String((e && e.message) || e) };
  }
}

function saveConfig(cfg, userDataDir) {
  if (cfg && cfg.__configUnreadable) {
    // ما نكتبش الافتراضي فوق إعدادات موجودة بس مش مقروءة — ده بيضيّع مسار النسخ وكلمة سره.
    throw new Error(`إعداد النسخ غير مقروء (${cfg.__configError || 'سبب غير معروف'}) — لم يُكتب فوقه شيء.`);
  }
  const dir = resolveUserDataDir(userDataDir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  // الفحص على الملف نفسه كمان: أي مستدعي بيعمل `normalizeConfig({...cfg})` بيسقط العلامة،
  // فالفحص هنا بيمنع الكتابة فوق ملف موجود مش مقروء مهما كان المسار اللي وصل منه.
  const file = getConfigPath(dir);
  try {
    const existing = fs.readFileSync(file, 'utf8');
    JSON.parse(existing);
  } catch (e) {
    if (!(e && e.code === 'ENOENT')) {
      throw new Error(`إعداد النسخ غير مقروء (${(e && e.message) || e}) — لم يُكتب فوقه شيء.`);
    }
  }
  const normalized = normalizeConfig(cfg);
  writeFileAtomicSync(file, JSON.stringify(normalized, null, 2));
  return normalized;
}

/**
 * ص8: فشل النسخ التلقائي كان بيسيب أثر في اللوج بس. بنخزّنه في إعداد النسخ نفسه (نفس الملف
 * اللي الشاشة بتقراه)، فالداشبورد يقدر يقول «آخر نسخة فشلت — وقتها — والسبب».
 * الحفظ هنا مش بيكتب القاعدة ولا بيمسّ مسار النسخ.
 */
function recordAutoBackupFailure(userDataDir, reason) {
  try {
    const cfg = loadConfig(userDataDir);
    // حالة «قديمة» المسمّاة (فشل مزامنة الشاشة قبل النسخ المجدول) لا
    // تُطمس بحالة فشل عامة ولا يتقدّم تاريخ آخر نسخة ناجحة.
    if (cfg.lastBackupStale === true && String(cfg.lastBackupStatus || '').includes('قديمة')) {
      cfg.lastError = String(reason || cfg.lastError || 'خطأ غير معروف').slice(0, 400);
      saveConfig(cfg, userDataDir);
      return true;
    }
    // الحقول موجودة في الإعداد من زمان (`lastBackupOk`/`lastBackupStatus`/`lastError`) —
    // المشكلة كانت إن محدش بيكتبها ولا بيقراها، مش إن مفيش مكان للحالة.
    cfg.lastBackupAt = new Date().toISOString();
    cfg.lastBackupOk = false;
    cfg.lastBackupStatus = 'failed';
    cfg.lastError = String(reason || 'خطأ غير معروف').slice(0, 400);
    saveConfig(cfg, userDataDir);
    return true;
  } catch {
    return false;
  }
}

/** آخر نسخة نجحت — بتمسح أثر الفشل القديم بلا طمس حالة النجاح المسمّاة. */
function recordAutoBackupSuccess(userDataDir) {
  try {
    const cfg = loadConfig(userDataDir);
    if (cfg.lastBackupOk !== false && cfg.lastBackupStale !== true) return true;
    cfg.lastBackupOk = true;
    cfg.lastBackupStale = false;
    if (!String(cfg.lastBackupStatus || '').includes('✓')) cfg.lastBackupStatus = 'ok';
    cfg.lastError = '';
    saveConfig(cfg, userDataDir);
    return true;
  } catch { return false; }
}

function setAutoBackupPassword(password, enableEncryption, userDataDir) {
  const cfg = loadConfig(userDataDir);
  if (!enableEncryption || !password) {
    cfg.encryptAutoBackup = false;
    cfg.autoBackupPasswordEnc = '';
    const saved = saveConfig(cfg, userDataDir);
    return { success: true, config: saved };
  }
  if (String(password).length < 8) {
    return { success: false, error: 'كلمة مرور النسخ التلقائي يجب أن تكون 8 أحرف على الأقل' };
  }
  if (!canUseSafeStorage()) {
    return { success: false, error: 'تشفير نظام التشغيل (safeStorage) غير متاح على هذه البيئة' };
  }
  const encryptedBuf = electronSafeStorage.encryptString(String(password));
  cfg.autoBackupPasswordEnc = encryptedBuf.toString('base64');
  cfg.encryptAutoBackup = true;
  const saved = saveConfig(cfg, userDataDir);
  return { success: true, config: saved };
}

function decryptAutoBackupPassword(cfg) {
  if (!cfg?.encryptAutoBackup || !cfg?.autoBackupPasswordEnc) return '';
  if (!canUseSafeStorage()) {
    throw new Error('لا يمكن فك كلمة مرور النسخ التلقائي لأن خدمة حماية نظام التشغيل غير متاحة');
  }
  return electronSafeStorage.decryptString(Buffer.from(cfg.autoBackupPasswordEnc, 'base64'));
}

function isTimeWindowReached(scheduledTime, now = new Date()) {
  if (!scheduledTime || scheduledTime === 'upon_open') return true;
  return currentHHMM(now) >= scheduledTime;
}

/**
 * AG-P1-ص8: رسالة نظام إنجليزية بمسار ملف داخل كلام المحل («فشل: ENOTDIR: not a directory, mkdir '/tmp/...'»)
 * لا تقول للمحل شيئاً يفعله. تُترجم رموز النظام الشائعة إلى جملة عربية واحدة تسمّي ما يفعله.
 */
function shopFsErrorSentence(err) {
  const code = String((err && (err.code || err.errno)) || '').toUpperCase();
  const byCode = {
    ENOTDIR: 'المسار المحدد ليس مجلداً — اختر مجلداً صالحاً للنسخ الاحتياطي',
    ENOENT: 'المجلد المحدد غير موجود — قد يكون القرص أو المجلد المشترك مفصولاً أو محذوفاً',
    EACCES: 'لا صلاحية للكتابة في المجلد المحدد — اختر مجلداً آخر أو عدّل صلاحياته',
    EPERM: 'النظام منع الكتابة في المجلد المحدد — اختر مجلداً آخر',
    EBUSY: 'المجلد أو الملف مشغول بعملية أخرى — أغلق البرامج الأخرى ثم أعد المحاولة',
    ENOSPC: 'المساحة لا تكفي على القرص المحدد — فرّغ مساحة ثم أعد المحاولة',
    EROFS: 'القرص المحدد للقراءة فقط — اختر قرصاً آخر',
    EIO: 'تعذّرت القراءة أو الكتابة على القرص — قد يكون مفصولاً أو تالفاً'
  };
  return byCode[code] || 'تعذّر النسخ الاحتياطي في المجلد المحدد — تحقّق من أن القرص موصول وأن المساحة تكفي';
}

/** رسالة تُعرض للمحل: العربية تبقى كما هي، ورسالة النظام الإنجليزية تُترجم. */
function shopFacingError(err) {
  const raw = String((err && err.message) || err || '').trim();
  if (/[\u0600-\u06FF]/.test(raw)) return raw;
  return shopFsErrorSentence(err);
}

/**
 * 41: الحالة المحسوبة للنسخ التلقائي. «مفتاح مُفعَّل بلا مجلد» حالة تالتة صريحة، مش «مُفعَّل»:
 * المفتاح بيقول نيّة المحل، والجدول بيقول الحقيقة — والاتنين كانوا بيقولوا كلام مختلف.
 * الشاشة والجدول بيقروا من هنا، فأي سطح جديد بياخد نفس الحكم.
 */
function getAutoBackupState(cfg) {
  if (!cfg || !cfg.enabled) {
    return { state: 'off', label: 'موقَف', scheduling: false, hint: '' };
  }
  if (!cfg.backupPath) {
    return {
      state: 'enabled-no-path',
      label: 'مُفعَّل بلا مجلد',
      scheduling: false,
      hint: 'النسخ التلقائي مُفعَّل بس مفيش مجلد حفظ متحدد، فمفيش نسخة بتتاخد. اختار مجلد الحفظ عشان الجدول يشتغل.'
    };
  }
  if (!cfg.encryptAutoBackup || !cfg.autoBackupPasswordEnc) {
    // متوسط ١٧ (قرار المالك 2026-12-31): بلا كلمة سر أرباح تُحفظ النسخة
    // اليومية كاملة عادية مع تنبيه مرة واحدة — لا رفض يترك المحل بلا نسخة.
    // وبكلمة سر مفعّلة للتشفير التلقائي تبقى مشفرة بها.
    return {
      state: 'enabled-plain',
      label: 'مُفعَّل — نسخة كاملة غير مشفرة',
      scheduling: true,
      hint: 'النسخ التلقائي شغال وبيحفظ نسخة كاملة عادية (غير مشفرة) لأنه لا توجد كلمة سر مفعّلة لتشفيره. عيّن كلمة سر الأرباح وفعّل تشفير النسخ التلقائي بها لو عايز النسخ مشفرة.'
    };
  }
  return { state: 'enabled', label: 'مُفعَّل', scheduling: true, hint: '' };
}

function isBackupDue(cfg, now = new Date()) {
  if (!cfg || !cfg.enabled || !cfg.backupPath) return false;
  if (!isTimeWindowReached(cfg.scheduledTime, now)) return false;

  const today = todayStr(now);
  if (cfg.frequency === 'weekly') {
    if (!cfg.lastBackupAt) return true;
    const lastMs = new Date(cfg.lastBackupAt).getTime();
    if (!Number.isFinite(lastMs)) return cfg.lastBackupDate !== today;
    // AG-P1-ص10: ختم زمني في المستقبل (ساعة الجهاز كانت مقدَّمة ثم صُحّحت) كان يُجمّد الجدول أسبوعياً
    // إلى الأبد: diffDays سالب دائماً. الختم المستقبلي ليس دليل نسخة حديثة — يُعدّ الجدول مستحقاً،
    // بهامش ساعة حتى لا تتحول فروق الساعة الصغيرة إلى نسخ متكررة.
    if (lastMs > now.getTime() + 60 * 60 * 1000) return true;
    const diffDays = (now.getTime() - lastMs) / (1000 * 60 * 60 * 24);
    return diffDays >= 7;
  }

  if (cfg.lastBackupDate !== today) return true;
  // R-072: الاستحقاق بوجود ملف نسخة اليوم فعلًا، لا بالختم وحده.
  try {
    const names = fs.readdirSync(cfg.backupPath);
    const hasToday = names.some((n) => {
      if (!n.startsWith(BACKUP_PREFIX)) return false;
      try { return todayStr(new Date(fs.statSync(path.join(cfg.backupPath, n)).mtimeMs)) === today; } catch { return false; }
    });
    return !hasToday;
  } catch { return true; }
}

function getNextScheduledBackupInfo(cfg, now = new Date()) {
  const autoState = getAutoBackupState(cfg);
  if (!autoState.scheduling) {
    // 41: مفيش نصّان لحالة واحدة. المفتاح مُفعَّل بلا مجلد ليه جملته اللي بتسمّي الناقص.
    return {
      nextDateText: autoState.state === 'enabled-no-path'
        ? 'النسخ التلقائي مُفعَّل بس مفيش مجلد حفظ — الجدول مش هيشتغل'
        : 'النسخ التلقائي غير مُفعَّل',
      nextIso: null,
      state: autoState.state
    };
  }
  const stepDays = cfg.frequency === 'weekly' ? 7 : 1;
  const dueNow = isBackupDue(cfg, now);
  if (dueNow) {
    return { nextDateText: 'مستحق الآن (عند الدورة التالية أو بالضغط على أخذ نسخة الآن)', nextIso: now.toISOString() };
  }

  const target = new Date(now.getTime());
  if (cfg.frequency === 'weekly' && cfg.lastBackupAt) {
    const last = new Date(cfg.lastBackupAt);
    if (Number.isFinite(last.getTime())) {
      target.setTime(last.getTime() + 7 * 24 * 60 * 60 * 1000);
    }
  } else if (cfg.lastBackupDate === todayStr(now)) {
    target.setDate(target.getDate() + stepDays);
  }

  const datePart = todayStr(target);
  const timePart = cfg.scheduledTime === 'upon_open' ? 'عند فتح البرنامج' : cfg.scheduledTime;
  return {
    nextDateText: `${datePart} (${timePart})`,
    nextIso: target.toISOString()
  };
}

/**
 * حذف النسخ التلقائية الزائدة عن retentionCount فقط — بعد التأكد من سلامة النسخة الجديدة.
 * نحافظ على أحدث retentionCount ملف من ملفات BACKUP_PREFIX (.agpbackup أو .json).
 */
function pruneOldAutoBackups(dir, retentionCount, newestProtectedPath = '') {
  let removed = 0;
  const keepCount = sanitizeRetentionCount(retentionCount);
  try {
    const entries = fs.readdirSync(dir)
      .filter(name => name.startsWith(BACKUP_PREFIX) && (name.endsWith('.agpbackup') || name.endsWith('.json')))
      .map(name => {
        const fullPath = path.join(dir, name);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) return null;
          return { name, fullPath, mtimeMs: stat.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    const resolvedProtected = newestProtectedPath ? path.resolve(newestProtectedPath) : '';
    const toDelete = entries.slice(keepCount);
    for (const item of toDelete) {
      if (resolvedProtected && path.resolve(item.fullPath) === resolvedProtected) continue;
      try {
        fs.unlinkSync(item.fullPath);
        // ملاحظة النسخة تُحذف معها، وإلا بقيت ملاحظات لنسخ مش موجودة
        try { fs.unlinkSync(`${item.fullPath}.notes.json`); } catch { /* لا ملاحظة */ }
        removed++;
      } catch { /* ignore individual unlink error */ }
    }
  } catch { /* ignore dir read failure */ }
  return removed;
}

/**
 * سرد جميع النسخ الاحتياطية المتوفرة داخل مجلد النسخ (التلقائية واليدوية) لعرضها في صفحة الإعدادات
 */
function listBackupsInFolder(backupPath) {
  // AG-P1-ص8: «لم يُضبط مجلد» و«المجلد غير متاح الآن» كانتا تُعادان بالشكل نفسه ({exists:false})،
  // فيُعرض للمحل «لا نسخ» وهو يظن أنه يحفظ، أو يُقال له إن القرص مفصول وهو لم يضبط مجلداً أصلاً.
  // الحالة تُقال باسمها: not-configured / unreachable / ok.
  if (!backupPath) {
    return { exists: false, state: 'not-configured', files: [], totalSizeBytes: 0, count: 0 };
  }
  if (!fs.existsSync(backupPath)) {
    return {
      exists: false,
      state: 'unreachable',
      error: 'مجلد النسخ الاحتياطي غير متاح الآن: ' + backupPath + ' — قد يكون القرص أو المجلد المشترك مفصولاً أو محذوفاً. النسخ التلقائي لن يعمل حتى يعود المجلد.',
      files: [],
      totalSizeBytes: 0,
      count: 0
    };
  }
  try {
    const names = fs.readdirSync(backupPath)
      .filter(n => n.endsWith('.agpbackup') || (n.startsWith(BACKUP_PREFIX) && n.endsWith('.json')));
    const files = [];
    let totalSizeBytes = 0;
    for (const name of names) {
      const fullPath = path.join(backupPath, name);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        totalSizeBytes += stat.size;
        // tip25: ملاحظة النسخة (روابط مندوبين اتفضّت، طبقات لم تأتِ) تتقرأ من ملفها الصغير جنبها،
        // فالقايمة تقول «نسخة 10 ديسمبر — فيها استلام بلا مندوب» بلا ما تفتح الأرشيف.
        let notes = null;
        try {
          const notePath = `${fullPath}.notes.json`;
          if (fs.existsSync(notePath)) {
            const parsedNote = JSON.parse(fs.readFileSync(notePath, 'utf8'));
            if (parsedNote && Array.isArray(parsedNote.warnings) && parsedNote.warnings.length > 0) {
              notes = { warnings: parsedNote.warnings.filter(w => typeof w === 'string' && w.trim() !== '') };
            }
          }
        } catch { notes = null; }
        files.push({
          name,
          filePath: fullPath,
          sizeBytes: stat.size,
          modifiedAt: new Date(stat.mtimeMs).toISOString(),
          format: name.endsWith('.agpbackup') ? 'agpbackup' : 'legacy-json',
          isAuto: name.startsWith(BACKUP_PREFIX),
          ...(notes ? { notes } : {})
        });
      } catch { /* ignore */ }
    }
    files.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
    return { exists: true, state: 'ok', files, totalSizeBytes, count: files.length };
  } catch (e) {
    return { exists: false, state: 'unreachable', error: backupArchive.formatFsError(e), files: [], totalSizeBytes: 0, count: 0 };
  }
}

async function runAutoBackupNow(ctx, options = {}) {
  const userDataDir = resolveUserDataDir(ctx.userDataDir);
  const cfg = loadConfig(userDataDir);
  const now = options.now instanceof Date ? options.now : new Date();

  if (!cfg.backupPath) {
    return { ran: false, success: false, error: 'لم يتم تحديد مجلد حفظ النسخ الاحتياطية بعد', config: cfg };
  }

  if (backupArchive.isOperationInProgress()) {
    return { ran: false, success: false, busy: true, error: 'توجد عملية نسخ/استعادة قيد التنفيذ حالياً', config: cfg };
  }

  // نسخ مجدول: لا نسخة من قاعدة قد تنقصها آخر تغييرات الشاشة. نطلب من
  // الواجهة مزامنة ناجحة وطابورًا فارغًا (success + drained) قبل أي أثر
  // جانبي؛ غياب الواجهة/فشلها/عدم فراغ الطابور = لا ملف، لا ✓، وحالة
  // «قديمة» مسمّاة بتاريخ آخر نسخة ناجحة كما هو. الاستثناء الوحيد
  // الصريح: الوضع الآمن — مصدر النسخة قاعدة البيانات نفسها لا الشاشة —
  // ويُسمّى في حالة النجاح، ولا يمرّ لو الواجهة بلّغت تغييرًا معلّقًا.
  let safeModeDbSource = false;
  if (options.scheduled === true) {
    let flush = null;
    let flushError = '';
    if (ctx && typeof ctx.requestRendererFlush === 'function') {
      try { flush = await ctx.requestRendererFlush(); }
      catch (e) { flushError = String((e && e.message) || e || ''); }
    }
    const flushOk = !!(flush && flush.success === true && flush.drained === true);
    if (flushOk && flush.safeMode === true) safeModeDbSource = true;
    if (!flushOk) {
      const unavailable = !flush || flush.unavailable === true || flush.timedOut === true;
      let dbSafe = null;
      try {
        dbSafe = ctx && ctx.dbMod && typeof ctx.dbMod.safeModeInfo === 'function'
          ? ctx.dbMod.safeModeInfo() : null;
      } catch { dbSafe = null; }
      if (unavailable && dbSafe) {
        safeModeDbSource = true;
      } else {
        const reason = flushError
          || (flush && flush.error)
          || (!flush ? 'واجهة البرنامج غير متاحة لمزامنة آخر التغييرات'
            : flush.success !== true ? 'مزامنة آخر تغييرات الشاشة فشلت'
              : 'طابور حفظ الشاشة لم يفرغ في المهلة');
        const lastOk = cfg.lastBackupDate
          ? `آخر نسخة تلقائية ناجحة بتاريخ ${cfg.lastBackupDate}`
          : 'لا توجد نسخة تلقائية ناجحة بعد';
        const errMsg = `النسخة المجدولة لم تُؤخذ لأن ${reason} — النسخة الحالية قديمة (stale) ولا تحمل علامة نجاح. ${lastOk}.`;
        cfg.lastBackupOk = false;
        cfg.lastBackupStale = true;
        cfg.lastError = errMsg;
        cfg.lastBackupStatus = `قديمة (stale): ${errMsg}`;
        const savedCfg = saveConfig(cfg, userDataDir);
        return {
          ran: false, success: false, stale: true, flushFailed: true,
          error: errMsg, config: savedCfg
        };
      }
    }
  }

  if (ctx.appInstallDir && backupArchive.isPathInsideDir(cfg.backupPath, ctx.appInstallDir)) {
    const errMsg = 'مجلد الحفظ المحدد يقع داخل مجلد تثبيت البرنامج — اختر مجلداً خارجياً آمناً';
    cfg.lastBackupOk = false;
    cfg.lastError = errMsg;
    cfg.lastBackupStatus = `فشل: ${errMsg}`;
    saveConfig(cfg, userDataDir);
    return { ran: false, success: false, error: errMsg, config: cfg };
  }

  // 1.7.60: كل الرفض القابل للمعرفة قبل أي أثر جانبي. كان إنشاء المجلد
  // يسبق فحص كلمة السر، فنسخة مرفوضة لعدم تزامن الكلمة تترك مجلدًا جديدًا
  // وتخفي سبب الرفض الحقيقي خلف حالة المجلد. الترتيب الآن: حالة المسار
  // بلا إنشاء، ثم كلمة السر، ثم إنشاء المجلد وحده إن غاب وأبوه موجود.
  const failBeforeFolder = (errMsg, extra = {}) => {
    cfg.lastBackupOk = false; cfg.lastError = errMsg; cfg.lastBackupStatus = 'فشل: ' + errMsg;
    return { ran: false, success: false, error: errMsg, config: saveConfig(cfg, userDataDir), ...extra };
  };
  let backupPathStat = null;
  try { backupPathStat = fs.statSync(cfg.backupPath); } catch { backupPathStat = null; }
  if (backupPathStat && !backupPathStat.isDirectory()) {
    return failBeforeFolder('المسار المحدد ليس مجلداً — اختر مجلداً صالحاً للنسخ الاحتياطي', { state: 'unreachable' });
  }
  if (!backupPathStat) {
    const parentDir = path.dirname(cfg.backupPath);
    const parentOk = (() => { try { return fs.statSync(parentDir).isDirectory(); } catch { return false; } })();
    if (!parentOk) {
      return failBeforeFolder('مجلد النسخ الاحتياطي غير متاح الآن: ' + cfg.backupPath + ' — قد يكون القرص أو المجلد المشترك مفصولاً أو محذوفاً. النسخ التلقائي لن يعمل حتى يعود المجلد.', { state: 'unreachable' });
    }
  }
  let autoPassword = '';
  try {
    autoPassword = decryptAutoBackupPassword(cfg);
  } catch (e) {
    return failBeforeFolder(shopFacingError(e));
  }
  // M4: كلمة النسخ التلقائي لازم تكون كلمة سر البرنامج الحالية — تغييرها
  // أو استيراد/استعادة غيّرتها كان يشفّر بالقديمة بصمت. فحص هادئ بلا
  // عدّاد محاولات؛ عدم التزامن يرفض النسخ ويسمّي الإجراء.
  if (autoPassword && ctx.dbMod && typeof ctx.dbMod.profitPasswordMatches === 'function'
    && !ctx.dbMod.profitPasswordMatches(autoPassword)) {
    return failBeforeFolder('النسخ التلقائي مرفوض: كلمة سر النسخ التلقائي المحفوظة لم تعد كلمة سر البرنامج الحالية (اتغيّرت أو جاءت من استيراد/استعادة). أعد تفعيل تشفير النسخ التلقائي بكلمة سر البرنامج الحالية من الإعدادات — لن نشفّر بالقديمة بصمت.', { passwordDesync: true });
  }
  // متوسط ١٧: لا كلمة سر = نسخة كاملة عادية + تنبيه مرة واحدة (لا رفض).
  const plainBackup = !autoPassword;
  const plainBackupNotice = plainBackup && !cfg.plainBackupNoticeShownAt
    ? 'تنبيه مرة واحدة: النسخة التلقائية اتحفظت كاملة عادية (غير مشفرة) لأنه لا توجد كلمة سر أرباح مفعّلة لتشفيرها. أي حد ياخد الملف يقدر يقرأه — عيّن كلمة سر الأرباح وفعّل تشفير النسخ التلقائي بها لو عايز النسخ مشفرة.'
    : '';

  // AG-P1-ص8 (حكم الأب): لا يُنشأ مسار النسخ بصمت. `mkdir -p` على مجلد مشترك مفصول يُنشئ مجلداً على
  // القرص نفسه، فتُكتب «نسخة» على الجهاز الذي يفترض أن تنجو منه، ويُقال للمحل «نجحت» بعد أن قيل له
  // إن القرص مفصول. إن غاب المجلد وأبوه موجود ومتاح → يُنشأ هو وحده (بلا -p) ويُسمّى ذلك.
  let folderCreated = false;
  if (!backupPathStat) {
    try {
      fs.mkdirSync(cfg.backupPath);
      folderCreated = true;
    } catch (e) {
      return failBeforeFolder(shopFacingError(e), { state: 'unreachable' });
    }
  }

  // A11: اسم فريد حتى لو نسختين في نفس الثانية — مللي ثانية + عشوائي،
  // ولو الاسم موجود أصلًا يتزود عدّاد بدل الكتابة فوق نسخة سابقة.
  let fileName = `${BACKUP_PREFIX}${timestampSlug(now)}-${String(now.getMilliseconds()).padStart(3, '0')}-${crypto.randomBytes(3).toString('hex')}.agpbackup`;
  let destFilePath = path.join(cfg.backupPath, fileName);
  for (let n = 2; fs.existsSync(destFilePath); n++) {
    fileName = `${BACKUP_PREFIX}${timestampSlug(now)}-${String(now.getMilliseconds()).padStart(3, '0')}-${n}.agpbackup`;
    destFilePath = path.join(cfg.backupPath, fileName);
  }

  try {
    const res = await backupArchive.createBackupArchive(
      { ...ctx, userDataDir },
      {
        destFilePath,
        password: autoPassword,
        uiPreferences: (options.uiPreferences && Object.keys(options.uiPreferences).length ? options.uiPreferences : readCachedUiPreferences(userDataDir)),
        backupConfig: cfg,
        isAuto: true,
        reason: options.manualTrigger ? 'auto_manual_trigger' : 'auto_scheduled',
        onProgress: options.onProgress
      }
    );

    // Verify-before-prune: createBackupArchive تحقق بالفعل من الأرشيف الجديد، والآن نحذف الفائض فقط
    const removed = pruneOldAutoBackups(cfg.backupPath, cfg.retentionCount, res.filePath);

    cfg.lastBackupDate = todayStr(now);
    cfg.lastBackupAt = now.toISOString();
    cfg.lastBackupFile = fileName;
    cfg.lastBackupOk = true;
    cfg.lastBackupStale = false;
    cfg.lastError = '';
    cfg.lastBackupEncrypted = !!autoPassword;
    if (plainBackup && plainBackupNotice) cfg.plainBackupNoticeShownAt = now.toISOString();
    cfg.lastBackupStatus = `✓ نجح التصدير${safeModeDbSource ? ' (وضع آمن — مصدر النسخة قاعدة البيانات نفسها لا الشاشة)' : ''}: آخر نسخة تلقائية ناجحة بتاريخ ${cfg.lastBackupDate}${autoPassword ? ' (مشفرة)' : ' (كاملة غير مشفرة)'}${folderCreated ? ' — أُنشئ مجلد النسخ في هذه النسخة' : ''}${removed ? ` — وحُذفت ${removed} نسخة قديمة فائضة عن حد (${cfg.retentionCount})` : ''}`;
    const savedCfg = saveConfig(cfg, userDataDir);
    return {
      ran: true,
      success: true,
      folderCreated,
      filePath: res.filePath,
      fileSize: res.fileSize,
      removed,
      manifest: res.manifest,
      encrypted: !!autoPassword,
      ...(safeModeDbSource ? { safeModeDbSource: true } : {}),
      ...(plainBackupNotice ? { plainBackupNotice } : {}),
      config: savedCfg
    };
  } catch (err) {
    const errMsg = shopFacingError(err);
    cfg.lastBackupOk = false;
    cfg.lastError = errMsg;
    cfg.lastBackupStatus = `فشل بتاريخ ${todayStr(now)}: ${errMsg}`;
    const savedCfg = saveConfig(cfg, userDataDir);
    return { ran: false, success: false, error: errMsg, config: savedCfg };
  }
}

async function maybeRunAutoBackupAsync(ctx, options = {}) {
  const userDataDir = resolveUserDataDir(ctx.userDataDir);
  const cfg = loadConfig(userDataDir);
  const now = options.now instanceof Date ? options.now : new Date();
  if (!isBackupDue(cfg, now)) {
    return { ran: false, due: false, config: cfg };
  }
  return runAutoBackupNow(ctx, { ...options, now, manualTrigger: false, scheduled: true });
}

function sleepMs(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch { const end = Date.now() + ms; while (Date.now() < end) { /* انتظار */ } }
}

/** AG-P1-18: يدمج ذيل الـ-wal في الملف قبل أخذ نسخة أمان، ويرفض إن لم يستطع. */
function foldWalBeforeSafetyCopy(database) {
  let expected = null;
  try { expected = Number(database.prepare('SELECT count(*) AS c FROM invoices').get().c); } catch { expected = null; }
  let busy = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const out = database.pragma('wal_checkpoint(TRUNCATE)');
      const row = Array.isArray(out) ? out[0] : out;
      busy = !!(row && Number(row.busy));
      if (!busy) break;
    } catch { busy = true; }
    sleepMs(250);
  }
  if (busy) {
    return {
      ok: false,
      expected,
      error: 'نافذة أخرى أو برنامج آخر ما زال يقرأ قاعدة البيانات، فلم تُؤخذ نسخة الأمان قبل الترقية ولم تُنفَّذ الترقية. أغلق البرامج أو النوافذ التي تفتح ملف قاعدة البيانات ثم أعد المحاولة — بياناتك كما هي.'
    };
  }
  return { ok: true, expected };
}

/** عدد الفواتير في ملف نسخة، بفتحه للقراءة بمحرّك الاتصال نفسه (بلا -wal/-shm). */
function countInvoicesInCopiedFile(database, filePath) {
  let probe = null;
  try {
    const Ctor = database && database.constructor;
    if (!Ctor) return null;
    probe = new Ctor(filePath, { readonly: true, fileMustExist: true });
    const row = probe.prepare('SELECT count(*) AS c FROM invoices').get();
    return row ? Number(row.c) : null;
  } catch { return null; }
  finally { if (probe) { try { probe.close(); } catch { /* ignore */ } } }
}

/**
 * نسخة أمان تلقائية سريعة قبل تطبيق أي ترقية هيكل لقاعدة البيانات (fail-closed عند تفعيل الحماية)
 */
/**
 * AGP-091 (P-039/U-042): اسم نسخة الأمان قبل الترقية لازم يكون **فريد**. الطابع الزمني بدقة
 * الثانية، فترقيتين في نفس الثانية كانوا بيكتبوا نفس الاسم — و`copyFileSync` بيستبدل النسخة
 * الأولى بصامت، والنسخة اللي كان المفروض نرجع لها بتضيع.
 */
function preMigrationCopyPath(safetyDir, prevSchema, targetSchema, now = new Date()) {
  const stamp = timestampSlug(now);
  let candidate = path.join(safetyDir, `pre-migrate-v${prevSchema}-to-v${targetSchema}-${stamp}.db`);
  for (let n = 2; fs.existsSync(candidate); n += 1) {
    candidate = path.join(safetyDir, `pre-migrate-v${prevSchema}-to-v${targetSchema}-${stamp}-${n}.db`);
  }
  return candidate;
}

function runPreMigrationSafetyCopy(database, dbPath, prevSchema, targetSchema, userDataDir) {
  const resolvedUserData = resolveUserDataDir(userDataDir);
  const cfg = loadConfig(resolvedUserData);
  if (cfg.backupBeforeMigrate === false) return null;

  // AG-P1-18: نسخة أمان ناقصة أسوأ من لا نسخة — هي الشيء الذي يُعاد إليه صاحب المحل.
  // لا تُؤخذ قبل أن يُثبت أن ذيل الـ-wal اندمج في الملف، ثم يُتحقق من النسخة نفسها بالقراءة.
  const fold = foldWalBeforeSafetyCopy(database);
  if (!fold.ok) throw new Error(fold.error);

  try {
    const safetyDir = path.join(resolvedUserData, 'safety-backups');
    if (!fs.existsSync(safetyDir)) fs.mkdirSync(safetyDir, { recursive: true });
    const destDbPath = preMigrationCopyPath(safetyDir, prevSchema, targetSchema);
    fs.copyFileSync(dbPath, destDbPath);
    // التحقق بالقراءة من الملف المنسوخ وحده: عدد الفواتير كما هو في القاعدة الحيّة.
    const copiedCount = countInvoicesInCopiedFile(database, destDbPath);
    if (fold.expected !== null && copiedCount !== fold.expected) {
      try { fs.rmSync(destDbPath, { force: true }); } catch { /* ignore */ }
      throw new Error('نسخة الأمان قبل الترقية لم تحمل كل الفواتير (' + (copiedCount === null ? 'تعذّرت قراءتها' : copiedCount + ' بدل ' + fold.expected) + ')، فلم تُنفَّذ الترقية. أغلق البرامج الأخرى التي تفتح ملف قاعدة البيانات ثم أعد المحاولة — بياناتك كما هي.');
    }
    const buf = fs.readFileSync(destDbPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    fs.writeFileSync(`${destDbPath}.meta.json`, JSON.stringify({
      createdAt: new Date().toISOString(),
      prevSchema,
      targetSchema,
      size: buf.length,
      sha256
    }, null, 2), 'utf8');
    // AG-P2-M11: نفس علّة مجلد نسخ الاستعادة — ملفات pre-migrate بتتراكم بلا حد حتى يمتلي القرص
    // ويتوقف الحفظ. الإبقاء على آخر 10، والنسخة الجديدة محمية.
    try { backupArchive.pruneSafetyBackups(safetyDir, { keep: backupArchive.SAFETY_KEEP, protect: [destDbPath] }); } catch { /* التقليم لا يفشل الترقية */ }
    return destDbPath;
  } catch (e) {
    console.error('Pre-migration safety copy error:', e.message);
    throw new Error(`فشل إنشاء نسخة الأمان قبل الترقية: ${e.message}`);
  }
}

/** A8: آخر تفضيلات واجهة حقيقية من الشاشة — النسخ المجدولة ونسخ الأمان
 * كانت تحمل افتراضيات (وضع ليلي دائمًا، بلا كود دعوة/فئات/إشعارات). */
function uiPreferencesCachePath(userDataDir) {
  return path.join(resolveUserDataDir(userDataDir), 'ui-preferences.json');
}
function cacheUiPreferences(userDataDir, prefs) {
  if (!prefs || typeof prefs !== 'object') return false;
  try {
    const cleanList = (v) => Array.isArray(v) ? v.map((x) => String(x || '').slice(0, 120)).filter(Boolean).slice(-500) : undefined; // B4: نفس حد الواجهة والأرشيف
    const body = {
      darkMode: typeof prefs.darkMode === 'boolean' ? prefs.darkMode : undefined,
      darkDefaultFlag: typeof prefs.darkDefaultFlag === 'string' ? prefs.darkDefaultFlag.slice(0, 8) : undefined,
      inviteCode: typeof prefs.inviteCode === 'string' && /^AGP-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(prefs.inviteCode) ? prefs.inviteCode : undefined,
      expenseCustomCategories: cleanList(prefs.expenseCustomCategories),
      readNotificationIds: cleanList(prefs.readNotificationIds),
      seenNotificationIds: cleanList(prefs.seenNotificationIds)
    };
    fs.mkdirSync(path.dirname(uiPreferencesCachePath(userDataDir)), { recursive: true });
    fs.writeFileSync(uiPreferencesCachePath(userDataDir), JSON.stringify(body), 'utf8');
    return true;
  } catch { return false; }
}
function readCachedUiPreferences(userDataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(uiPreferencesCachePath(userDataDir), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

module.exports = {
  cacheUiPreferences,
  readCachedUiPreferences,
  BACKUP_PREFIX,
  ALLOWED_RETENTIONS,
  todayStr,
  timestampSlug,
  preMigrationCopyPath,
  canUseSafeStorage,
  decryptAutoBackupPassword,
  normalizeConfig,
  loadConfig,
  saveConfig,
  recordAutoBackupFailure,
  recordAutoBackupSuccess,
  setAutoBackupPassword,
  isBackupDue,
  getNextScheduledBackupInfo,
  getAutoBackupState,
  pruneOldAutoBackups,
  listBackupsInFolder,
  runAutoBackupNow,
  maybeRunAutoBackupAsync,
  runPreMigrationSafetyCopy
};
