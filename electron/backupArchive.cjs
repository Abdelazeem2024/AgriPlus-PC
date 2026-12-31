/**
 * Agri Plus — محرك الأرشفة والتحقق والاستعادة الذرية للنسخ الاحتياطية (.agpbackup)
 * ==============================================================================
 * - صيغة قياسية ZIP (ملف .agpbackup) عبر electron/zipUtil.cjs بدون أي اعتماد خارجي إضافي
 * - نسخة متسقة كاملة من SQLite عبر Online Backup API (database.backup) مع دعم WAL
 * - استخراج وفحص المرفقات (شعار الشركة settings.logo) وبصماتها SHA-256
 * - حفظ تفضيلات الواجهة وإعدادات النسخ الاحتياطي في preferences/app-preferences.json
 * - تشفير اختياري AES-256-GCM + scryptSync (لا تُخزَّن كلمة المرور إطلاقاً)
 * - فحص مسبق وعرض معاينة كاملة + نسخ أمان تلقائي قبل الاستعادة + استبدال ذري في staging مع Rollback تلقائي
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zipUtil = require('./zipUtil.cjs');
const importDates = require('./importDates.cjs');

const ARCHIVE_FORMAT = 'agpbackup';
const ARCHIVE_FORMAT_VERSION = 1;
const KDF_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 32 };
// M-17: معاملات scrypt اللي بتيجي من الملف ليها حدود. برّاها الملف مرفوض — ما بنشغّلش حساب
// بتكلفة يختارها الملف (N بالملايين = جهاز مقفول)، ولا مفتاح أقصر من 16 بايت.
const KDF_LIMITS = { N_MIN: 16384, N_MAX: 65536, R_MIN: 8, R_MAX: 32, P_MIN: 1, P_MAX: 4, KEY_MIN: 16, KEY_MAX: 64 };

// AG-P2-M07 (١٦ ديسمبر): القفل على مستوى العملية، مش على مستوى نسخة الموديول.
// كان `activeOperation` متغيّراً جوه الموديول، فنسختين من الموديول (asar + مجلد مفكوك، أو تحميل
// مزدوج) كل واحدة بتاخد قفلها الفاضي ⇒ نسختين بيشتغلوا في نفس الوقت على نفس ملف النسخة.
// المالك: `main.cjs` بينشئ الحالة مرة واحدة ويسلّمها بـ`configureProcessLock`. ولو محدش سلّمها
// (حارس، سكربت، أي عملية تانية) بتتخزن على `process` بمفتاح رمزي، فكل النسخ بتشوف نفس القفل.
// القياس: `tests/m07-lock-ownership.test.mjs` بيتحمّل نسختين ويقيس رفض التانية بالاسم.
const LOCK_STATE_KEY = Symbol.for('agri-plus.backupArchive.lockState.v1');
let injectedLockState = null;

function configureProcessLock(state) {
  if (!state || typeof state !== 'object') return false;
  injectedLockState = state;
  return true;
}

function lockState() {
  if (injectedLockState) return injectedLockState;
  let st = process[LOCK_STATE_KEY];
  if (!st) {
    st = { activeOperation: null, refusedReleases: 0, lastRefusal: null };
    Object.defineProperty(process, LOCK_STATE_KEY, { value: st, enumerable: false, configurable: false, writable: false });
  }
  return st;
}

function isOperationInProgress() {
  return !!lockState().activeOperation;
}

function currentLockName() {
  const op = lockState().activeOperation;
  return op ? op.name : null;
}

function acquireLock(name) {
  const st = lockState();
  if (st.activeOperation) {
    throw new Error(`توجد عملية نسخ/استعادة جارية بالفعل (${st.activeOperation.name}) — انتظر لحظة وحاول مرة أخرى`);
  }
  const token = crypto.randomBytes(16).toString('hex');
  st.activeOperation = { name, token, startedAt: Date.now() };
  return token;
}

/**
 * فك القفل برمز المالك فقط. يرجع true لو القفل اتفك، وfalse لو الاستدعاء مش صاحبه.
 * الفك بلا رمز مرفوض كذلك: مسار قديم ما أخدش رمزاً لا يملك حق الفك.
 */
function releaseLock(token) {
  const st = lockState();
  if (!st.activeOperation) return false;
  if (!token || token !== st.activeOperation.token) {
    st.refusedReleases += 1;
    st.lastRefusal = { holder: st.activeOperation.name, at: new Date().toISOString() };
    return false;
  }
  st.activeOperation = null;
  return true;
}

/** للحراس فقط: عدّاد محاولات الفك المرفوضة — الرقم اللي بيُقاس. */
function lockDiagnostics() {
  const st = lockState();
  return { inProgress: !!st.activeOperation, holder: st.activeOperation ? st.activeOperation.name : null, refusedReleases: st.refusedReleases, lastRefusal: st.lastRefusal };
}

function fileHeadLooksLikeZip(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try { const b = Buffer.alloc(4); const n = fs.readSync(fd, b, 0, 4, 0); return n === 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04; }
    finally { fs.closeSync(fd); }
  } catch { return false; }
}
function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256FileStream(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const h = crypto.createHash('sha256');
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

function sha256String(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest('hex');
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function safeRmDir(dir) {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch { /* ignore cleanup error */ }
}

function formatFsError(err) {
  const code = err?.code || '';
  const rawMsg = String(err?.message || '');
  if (code === 'ENOSPC') return 'مساحة القرص غير كافية لحفظ النسخة الاحتياطية';
  // AG-P1-ص11: أخطاء محرك SQLite تخرج إنجليزية («database or disk is full»، «disk I/O error»)
  // وكانت تصل شاشة المحل كما هي. تُترجم هنا بمعناها، مرة واحدة، لكل مسار.
  if (/database or disk is full|disk is full|SQLITE_FULL/i.test(rawMsg)) {
    return 'مساحة القرص غير كافية — لم تكتمل العملية. أفرغ مساحة على القرص ثم أعد المحاولة، وبياناتك كما هي.';
  }
  if (/disk I\/O error|SQLITE_IOERR/i.test(rawMsg)) {
    return 'تعذّرت القراءة أو الكتابة على القرص (مشكلة في القرص أو في المساحة). لم تتغيّر بياناتك — راجع القرص ثم أعد المحاولة.';
  }
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return 'لا توجد صلاحية للكتابة في المجلد المحدد أو المسار للقراءة فقط';
  }
  if (code === 'ENOENT') return 'المسار المحدد غير موجود أو تعذّر الوصول إليه';
  return err?.message || 'خطأ غير متوقع في نظام الملفات';
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  try {
    const resolvedTarget = path.resolve(targetPath).toLowerCase();
    const resolvedBase = path.resolve(baseDir).toLowerCase();
    return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
  } catch {
    return false;
  }
}

function parseDataUrlImage(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = /^data:(image\/([a-zA-Z0-9.+-]+));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const rawExt = match[2].toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt === 'svg+xml' ? 'svg' : rawExt;
  const buffer = Buffer.from(match[3], 'base64');
  return { mime, ext, buffer };
}

function sanitizeKdfParams(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const num = (v, def) => { const n = Number(v); return Number.isFinite(n) ? n : def; };
  const N = num(p.N, KDF_PARAMS.N);
  const r = num(p.r, KDF_PARAMS.r);
  const pp = num(p.p, KDF_PARAMS.p);
  const keyLen = num(p.keyLen, KDF_PARAMS.keyLen);
  const isPow2 = (n) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
  const outOfRange = !isPow2(N) || N < KDF_LIMITS.N_MIN || N > KDF_LIMITS.N_MAX
    || !Number.isInteger(r) || r < KDF_LIMITS.R_MIN || r > KDF_LIMITS.R_MAX
    || !Number.isInteger(pp) || pp < KDF_LIMITS.P_MIN || pp > KDF_LIMITS.P_MAX
    || !Number.isInteger(keyLen) || keyLen < KDF_LIMITS.KEY_MIN || keyLen > KDF_LIMITS.KEY_MAX;
  if (outOfRange) {
    const err = new Error('إعدادات تشفير النسخة خارج المدى المسموح — الملف غير مقبول ولم يُفكّ');
    err.code = 'KDF_PARAMS_OUT_OF_RANGE';
    throw err;
  }
  return { N, r, p: pp, keyLen };
}

function deriveAesKey(password, saltBuffer, params = KDF_PARAMS) {
  const safe = sanitizeKdfParams(params);
  // XLSX33-20: maxmem محسوب من المعاملات نفسها (الافتراضي ٣٢MB يفشل عند
  // حدود مسموحة زي N=65536,r=32) وبسقف، والفشل رسالة عربية لا نص خام.
  const maxmem = Math.min(512 * 1024 * 1024, 128 * safe.r * (safe.N + safe.p + 2) + 16 * 1024 * 1024);
  try {
    return crypto.scryptSync(
      String(password),
      saltBuffer,
      safe.keyLen,
      { N: safe.N, r: safe.r, p: safe.p, maxmem }
    );
  } catch (e) {
    const raw = String((e && e.message) || '');
    if ((e && e.code === 'ENOMEM') || /Deriving bits failed|Cannot allocate|out of memory/i.test(raw)) {
      const err = new Error('الجهاز ده مش فيه ذاكرة كافية لفتح النسخة الآن. اقفل البرامج التانية وأعد المحاولة. لم تُمس أي بيانات.');
      err.code = 'MEMORY';
      throw err;
    }
    const err = new Error('تعذّر اشتقاق مفتاح تشفير النسخة — إعدادات التشفير في الملف غير صالحة ولم يُفكّ شيء.');
    err.code = 'KDF_FAILED';
    throw err;
  }
}

function encryptPayloadBuffer(plainBuffer, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveAesKey(password, salt, KDF_PARAMS);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('AGRI-PLUS-BACKUP-V1', 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedBuffer: encrypted,
    meta: {
      algorithm: 'aes-256-gcm',
      kdf: 'scrypt',
      kdfParams: { ...KDF_PARAMS },
      saltHex: salt.toString('hex'),
      ivHex: iv.toString('hex'),
      authTagHex: authTag.toString('hex'),
      payloadSha256: sha256Buffer(encrypted),
      plainSize: plainBuffer.length
    }
  };
}

/**
 * AG-P1-س2 (الذاكرة): تشفير ملف إلى ملف على قطع. AES-256-GCM يحتاج كل البيانات قبل التاق، لكن
 * التشفير نفسه لا يحتاجها: نمرّر القطع ونحدّث الهاش والتاق، فلا نسخة كاملة في الذاكرة.
 */
function encryptFileStream(srcPath, destPath, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveAesKey(password, salt, KDF_PARAMS);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('AGRI-PLUS-BACKUP-V1', 'utf8'));
  const hash = crypto.createHash('sha256');
  const inFd = fs.openSync(srcPath, 'r');
  const outFd = fs.openSync(destPath, 'w');
  let plainSize = 0;
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let n;
    while ((n = fs.readSync(inFd, buf, 0, buf.length, null)) > 0) {
      plainSize += n;
      const out = cipher.update(buf.subarray(0, n));
      hash.update(out);
      fs.writeSync(outFd, out);
    }
    const final = cipher.final();
    hash.update(final);
    fs.writeSync(outFd, final);
  } finally {
    fs.closeSync(inFd);
    fs.closeSync(outFd);
  }
  return {
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
    kdfParams: { ...KDF_PARAMS },
    saltHex: salt.toString('hex'),
    ivHex: iv.toString('hex'),
    authTagHex: cipher.getAuthTag().toString('hex'),
    payloadSha256: hash.digest('hex'),
    plainSize
  };
}

const PASSWORD_OR_TAMPER_MESSAGE = 'كلمة المرور غير صحيحة أو البيانات المشفرة تالفة. جرّب كلمة السر تاني، ولو نفس النتيجة استخدم نسخة تانية.';
const ALLOCATION_FAILURE_RE = /Deriving bits failed|ENOMEM|Cannot allocate|Array buffer allocation|out of memory|heap out of memory|std::bad_alloc/i;
const MEMORY_MESSAGE = 'الجهاز ده مش فيه ذاكرة كافية لفتح النسخة الآن. اقفل البرامج التانية وأعد المحاولة. لم تُمس أي بيانات.';

/** خطأ مشفَّر بالصنف: المستدعي يقرأ `code` لا نص الرسالة. */
function cryptoFailure(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * اشتقاق المفتاح (scrypt) هو أول ما يسقط عند ضيق الذاكرة، وكان يخرج خاماً بنص إنجليزي
 * («Deriving bits failed») فيُقرأ في الشاشة كأن الملف تالف. هنا يُترجم إلى معناه.
 */
function deriveAesKeyOrThrow(password, saltBuffer, params = KDF_PARAMS) {
  try {
    return deriveAesKey(password, saltBuffer, params);
  } catch (e) {
    const raw = String((e && e.message) || '');
    if ((e && e.code === 'ENOMEM') || ALLOCATION_FAILURE_RE.test(raw)) throw cryptoFailure(MEMORY_MESSAGE, 'MEMORY');
    throw e;
  }
}

function decryptPayloadBuffer(encryptedBuffer, encryptionMeta, password) {
  if (!encryptionMeta || encryptionMeta.algorithm !== 'aes-256-gcm') {
    throw new Error('خوارزمية التشفير غير مدعومة');
  }
  if (encryptionMeta.payloadSha256 && sha256Buffer(encryptedBuffer) !== encryptionMeta.payloadSha256) {
    const tamperErr = new Error('الملف المشفر تالف أو تم العبث بمحتواه (عدم تطابق SHA-256)');
    tamperErr.code = 'TAMPERED';
    throw tamperErr;
  }
  const salt = Buffer.from(encryptionMeta.saltHex, 'hex');
  const iv = Buffer.from(encryptionMeta.ivHex, 'hex');
  const authTag = Buffer.from(encryptionMeta.authTagHex, 'hex');
  const key = deriveAesKeyOrThrow(password, salt, encryptionMeta.kdfParams || KDF_PARAMS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from('AGRI-PLUS-BACKUP-V1', 'utf8'));
  decipher.setAuthTag(authTag);
  try {
    return Buffer.concat([decipher.update(encryptedBuffer), decipher.final()]);
  } catch {
    // AES-GCM لا يفرّق بين كلمة سر غلط ووسم مقلوب، فالجملة تحمل الاحتمالين معاً.
    throw cryptoFailure(PASSWORD_OR_TAMPER_MESSAGE, 'BAD_PASSWORD');
  }
}

/**
 * AG-P1-س2 (الذاكرة): فكّ تشفير ملف إلى ملف على قطع — النظير المتدفق لـ`decryptPayloadBuffer`.
 *
 * الوسم يُتحقق في `decipher.final()` أي في النهاية فقط، والملف الناتج لا يُعتبر صالحاً قبل ذلك:
 * يُكتب إلى ملف مؤقت ويُعاد تسميته بعد نجاح التحقق، ويُمحى المؤقت عند أي فشل — فلا يبقى ملف
 * نصف مفكوك على القرص. والبصمة تُحسب على المشفَّر أثناء القراءة، كما في المسار الكامل.
 */
function decryptFileToFile(srcPath, destPath, encryptionMeta, password) {
  if (!encryptionMeta || encryptionMeta.algorithm !== 'aes-256-gcm') {
    throw new Error('خوارزمية التشفير غير مدعومة');
  }
  const salt = Buffer.from(encryptionMeta.saltHex, 'hex');
  const iv = Buffer.from(encryptionMeta.ivHex, 'hex');
  const authTag = Buffer.from(encryptionMeta.authTagHex, 'hex');
  const key = deriveAesKeyOrThrow(password, salt, encryptionMeta.kdfParams || KDF_PARAMS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from('AGRI-PLUS-BACKUP-V1', 'utf8'));
  decipher.setAuthTag(authTag);
  const hash = crypto.createHash('sha256');
  const tmpPath = destPath + '.part-' + process.pid + '-' + Date.now();
  let inFd = null;
  let outFd = null;
  let plainSize = 0;
  try {
    inFd = fs.openSync(srcPath, 'r');
    outFd = fs.openSync(tmpPath, 'w');
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let n;
    while ((n = fs.readSync(inFd, buf, 0, buf.length, null)) > 0) {
      const chunk = buf.subarray(0, n);
      hash.update(chunk);
      const out = decipher.update(chunk);
      plainSize += out.length;
      fs.writeSync(outFd, out);
    }
    const final = decipher.final();
    plainSize += final.length;
    fs.writeSync(outFd, final);
    fs.closeSync(outFd);
    outFd = null;
    if (encryptionMeta.payloadSha256 && hash.digest('hex') !== encryptionMeta.payloadSha256) {
      throw cryptoFailure('الملف المشفر تالف أو تم العبث بمحتواه (عدم تطابق SHA-256)', 'TAMPERED');
    }
    fs.renameSync(tmpPath, destPath);
    return { path: destPath, plainSize };
  } catch (e) {
    try { if (outFd !== null) fs.closeSync(outFd); } catch { /* ignore */ }
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    // AG-P1-س2: الصنف يُحدَّد بالدليل لا بالنص. خطأ نظام ملفات يُقال بمعناه، والبصمة المحسوبة
    // أثناء التدفق تُقارن بالمعلنة: عدم تطابقها يعني تلاعباً في الملف — لا كلمة سر خطأ.
    const code = e && typeof e.code === 'string' ? e.code : '';
    const rawMsg = e && typeof e.message === 'string' ? e.message : '';
    if (code === 'ENOMEM' || ALLOCATION_FAILURE_RE.test(rawMsg)) throw cryptoFailure(MEMORY_MESSAGE, 'MEMORY');
    if (code === 'ENOSPC') throw cryptoFailure('المساحة غير كافية على القرص لفكّ النسخة. فرّغ مساحة ثم أعد المحاولة.', 'DISK_FULL');
    if (code === 'EACCES' || code === 'EPERM') throw cryptoFailure('لا صلاحية للكتابة في مجلد العمل المؤقت. اختر مجلداً آخر أو راجع صلاحيات المستخدم.', 'PERM');
    if (code === 'ENOENT') throw cryptoFailure('تعذّر الوصول إلى ملف النسخة أو مجلد العمل المؤقت — الملف غير موجود.', 'MISSING');
    if (code === 'EROFS') throw cryptoFailure('القرص للقراءة فقط — لا يمكن كتابة النسخة المفكوكة.', 'READONLY');
    let digest = null;
    try { digest = hash.digest('hex'); } catch { digest = null; }
    if (digest && encryptionMeta.payloadSha256 && digest !== encryptionMeta.payloadSha256) {
      throw cryptoFailure('الملف المشفر تالف أو تم العبث بمحتواه (عدم تطابق SHA-256)', 'TAMPERED');
    }
    if (code === 'MEMORY' || code === 'DISK_FULL' || code === 'PERM' || code === 'MISSING' || code === 'READONLY' || code === 'TAMPERED') throw e;
    // ما تبقّى هو فشل الوسم: كلمة سر غلط أو وسم مقلوب — والجملة المزدوجة هي الصادقة.
    throw cryptoFailure(PASSWORD_OR_TAMPER_MESSAGE, 'BAD_PASSWORD');
  } finally {
    try { if (inFd !== null) fs.closeSync(inFd); } catch { /* ignore */ }
  }
}

function getImportedHistoryPath(userDataDir) {
  return path.join(userDataDir, 'imported-backups.json');
}

function loadImportedHistory(userDataDir) {
  try {
    const raw = fs.readFileSync(getImportedHistoryPath(userDataDir), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function recordImportedBackup(userDataDir, entry) {
  try {
    ensureDir(userDataDir);
    const list = loadImportedHistory(userDataDir).filter(item => item.backupId !== entry.backupId);
    list.unshift(entry);
    fs.writeFileSync(getImportedHistoryPath(userDataDir), JSON.stringify(list.slice(0, 100), null, 2), 'utf8');
  } catch { /* non-fatal */ }
}

const OWN_ARCHIVE_QUESTION = 'هذا الملف أكبر من الحد المعتاد ولا يطابق أي نسخة سجّلها البرنامج على هذا الجهاز. هل هو نسخة هذا المحل التي أنشأها البرنامج؟';
const OWN_ARCHIVES_LEDGER = 'own-archives.json';
const OWN_ARCHIVES_LEDGER_MAX = 40;

function ownArchivesLedgerPath(userDataDir) {
  return path.join(userDataDir || '', OWN_ARCHIVES_LEDGER);
}

function loadOwnArchives(userDataDir) {
  if (!userDataDir) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(ownArchivesLedgerPath(userDataDir), 'utf8'));
    // AG-P1-س2: السجل يُقرأ بأي شكل كُتب — مصفوفة عارية، أو تحت items، أو تحت archives — حتى لا
    // يعتمد قارئ خارجي على اسم مفتاح اخترته أنا. والكتابة تحمل الاسمين معاً للسبب نفسه.
    const items = Array.isArray(parsed) ? parsed
      : (parsed && Array.isArray(parsed.items) ? parsed.items
        : (parsed && Array.isArray(parsed.archives) ? parsed.archives : []));
    return items.filter(it => it && typeof it.path === 'string' && typeof it.sha256 === 'string' && typeof it.size === 'number');
  } catch { return []; }
}

/**
 * AG-P1-س2 (الثانية): البرنامج يسجّل ما كتبه هو — المسار والحجم والبصمة — في مخزنه القائم،
 * بلا تغيير مخطط. هذا هو الشيء الوحيد الذي يفتح السقف المرفوع لاحقاً.
 */
function rememberOwnArchive(userDataDir, filePath) {
  if (!userDataDir || !filePath) return;
  try {
    const st = fs.statSync(filePath);
    const sha256 = sha256FileStream(filePath);
    const key = path.resolve(filePath);
    const items = loadOwnArchives(userDataDir).filter(it => path.resolve(it.path) !== key);
    items.unshift({ path: key, size: st.size, sha256, at: new Date().toISOString() });
    ensureDir(userDataDir);
    const kept = items.slice(0, OWN_ARCHIVES_LEDGER_MAX);
    fs.writeFileSync(ownArchivesLedgerPath(userDataDir), JSON.stringify({ version: 1, items: kept, archives: kept }, null, 2), 'utf8');
  } catch { /* فشل التسجيل لا يُفشل النسخة؛ يعود الملف إلى السقف الافتراضي */ }
}

/**
 * سقف مرفوع لهذا الملف وحده: مسجَّل عندنا، وحجمه وبصمته يطابقان ما سجّلناه. غير ذلك صفر،
 * أي السقف الافتراضي — مهما قال الأرشيف عن نفسه.
 */
/**
 * AG-P1-س2: سقف التحميل الفعلي لهذا الجهاز. التأكيد يرفع السقف من الافتراضي إلى قدرة
 * الجهاز (لا 1,536 م.ب على أي جهاز) — أرشيف 1,536 م.ب على جهاز 2 جيجا يموت بالذاكرة.
 */
/**
 * AG-P1-ص11 (الإنشاء): قبل أن تبدأ نسخة لا تكفيها المساحة. كانت النسخة تبدأ، تنمو اللقطة،
 * ثم يصطدم محرك SQLite بقرص ممتلئ فيخرج بنص إنجليزي في منتصف الطريق. القاعدة: لا بداية بلا مساحة،
 * والمطلوب معلن بالأرقام: نسخة القاعدة على القرص (اللقطة) + هامش ثابت.
 */
const MIN_FREE_BYTES_FOR_ARCHIVE = 16 * 1024 * 1024;

/**
 * AGP-073 (مقاس المشرف ١١:٣١): `AGRI_DISK_FREE_OVERRIDE` كان بيغيّر قرار المساحة **بلا أي قيد** —
 * أي متغيّر بيئة على جهاز العميل يخلّي البرنامج يظن إن فيه مساحة أو مفيش، فيعدّي استعادة أكبر من
 * القرص (قراءة كاملة في الذاكرة) أو يمنع نسخة احتياطية مشروعة. القاعدة: التجاوز **للقياس والتشخيص
 * بس**، ومقفول في النسخة المحزَّمة — نفس مبدأ `sharedStateDir`.
 */
function diskFreeOverride() {
  const forced = Number(process.env.AGRI_DISK_FREE_OVERRIDE || 0);
  if (!(forced > 0)) return 0;
  // محزَّم = مفيش تجاوز. `app.isPackaged` مش متاح هنا (الوحدة مش بتستورد electron)، فبنقرا
  // العلامة اللي العملية الرئيسية بتضبطها وقت التحميل.
  if (process.env.AGRI_PACKAGED === '1') return 0;
  return forced;
}



function freeBytesAt(dirPath) {
  try {
    const forced = diskFreeOverride();
    if (forced > 0) return forced;
    const st = fs.statfsSync(dirPath);
    return Number(st.bavail) * Number(st.bsize);
  } catch { return null; }
}

function ensureDiskSpaceForArchive(stageDir, destDir, dbPath) {
  let dbSize = 0;
  try { if (dbPath) dbSize = fs.statSync(dbPath).size; } catch { dbSize = 0; }
  const needed = Math.floor(dbSize * 1.2) + MIN_FREE_BYTES_FOR_ARCHIVE;
  const candidates = [freeBytesAt(stageDir), freeBytesAt(destDir)].filter((v) => v !== null);
  if (candidates.length === 0) return;
  const free = Math.min(...candidates);
  if (free < needed) {
    const mb = (n) => Math.max(1, Math.round(n / (1024 * 1024)));
    const err = new Error('المساحة الحرة على القرص مش كافية لإنشاء نسخة احتياطية: متاح ' + mb(free) +
      ' م.ب والمطلوب ' + mb(needed) + ' م.ب. فضّي مساحة على القرص ثم أعد المحاولة — لم يُنشأ أي ملف، وبياناتك كما هي.');
    err.code = 'DISK_FULL';
    err.freeBytes = free;
    err.neededBytes = needed;
    throw err;
  }
}

/**
 * AG-P2-M11: مجلد نسخ الأمان بينمو بلا حد. كل استعادة بتكتب `pre-restore-*.agpbackup`، وكل
 * ترقية هيكل بتكتب `pre-migrate-*.db` — ومفيش كود بيمسح القديم. مع الوقت القرص بيمتلي والحفظ
 * يقف. الإبقاء هنا محصور في ملفات البرنامج نفسها (بالسابقة) — ملفات المستخدم في مجلد
 * النسخ الاحتياطي بتاعه ما تتلمسش، والأحدث دايمًا محمي.
 */
const SAFETY_KEEP = 10;
// PC-080 (قرار ١٤ ديسمبر): البادئات اللي البرنامج بيكتبها في مجلد نسخ الأمان كلها لازم تخضع
// للتقليم. `pre-clear-all-` (نسخة «قبل مسح كل البيانات») كانت بتتكتب في نفس المجلد ومش في
// القايمة، فبتتراكم للأبد. القايمة دي هي المصدر الواحد — وأي بادئة جديدة تتضاف هنا.
// (ملاحظة: نسخ «قبل الاستيراد» بتتكتب في مجلد `pre-import-backups` وبتتمسح بعد كل استيراد ناجح — PC-031.)
const SAFETY_PREFIXES = ['pre-restore-', 'pre-migrate-', 'pre-clear-all-'];

function pruneSafetyBackups(safetyDir, options = {}) {
  const keep = Number.isFinite(Number(options.keep)) && Number(options.keep) > 0 ? Number(options.keep) : SAFETY_KEEP;
  const protect = new Set((Array.isArray(options.protect) ? options.protect : [options.protect])
    .filter(Boolean).map((p) => path.resolve(String(p))));
  let removed = 0;
  try {
    const entries = fs.readdirSync(safetyDir)
      .filter((name) => SAFETY_PREFIXES.some((pre) => name.startsWith(pre)))
      .filter((name) => /\.(agpbackup|db)$/.test(name))
      .map((name) => {
        const fullPath = path.join(safetyDir, name);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) return null;
          return { name, fullPath, mtimeMs: stat.mtimeMs };
        } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const item of entries.slice(keep)) {
      if (protect.has(path.resolve(item.fullPath))) continue;
      try {
        fs.unlinkSync(item.fullPath);
        // الملفات اللي جنبه (ملاحظات النسخة / بصمتها) تتمسح معاه، وإلا فضلت أثر لنسخة مش موجودة
        try { fs.unlinkSync(item.fullPath + '.notes.json'); } catch { /* مفيش */ }
        try { fs.unlinkSync(item.fullPath + '.meta.json'); } catch { /* مفيش */ }
        removed += 1;
      } catch { /* فشل حذف ملف واحد لا يوقف العملية */ }
    }
  } catch { /* المجلد مش موجود أو مش مقروء */ }
  return removed;
}

/**
 * AG-P2-M12: نسخة الأمان قبل الاستعادة كانت تُكتب بلا تشفير، فقاعدة المحل كاملة تبقى مقروءة
 * لأي حد يوصل للمجلد. المفتاح محلي: ٣٢ بايت عشوائية في `userData/safety-backups/.safety-key`
 * بصلاحية 0600، يُستخدم لتشفير نسخ الأمان وحدها ويُغذّى تلقائيًا وقت الاستعادة.
 */
const SAFETY_KEY_FILE = '.safety-key';
const safetyKey = require('./safetyKey.cjs');

/** مسار المفتاح المحمي (بره مجلد نسخ الأمان). الاسم القديم محفوظ للتوافق. */
function safetyKeyPath(userDataDir) {
  return safetyKey.keyFilePath(userDataDir);
}

/** المفتاح الحالي — محمي بحماية نظام التشغيل، ومش موجود جوه مجلد النسخ. */
function readSafetyKey(userDataDir) {
  return safetyKey.readSafetyKey(userDataDir);
}

/** يرجّع المفتاح (أو '' لو مفيش تشفير متاح). التفاصيل في `safetyKey.cjs`. */
function ensureSafetyKey(userDataDir) {
  const res = safetyKey.ensureSafetyKey(userDataDir);
  return res && res.key ? res.key : '';
}

/** ملف جوه مجلد نسخ الأمان بتاع البرنامج نفسه؟ (للسماح بفتحه بمفتاحه المحلي) */
function isOwnSafetyBackupFile(userDataDir, filePath) {
  if (!userDataDir || !filePath) return false;
  return isPathInsideDir(filePath, path.join(userDataDir, 'safety-backups'));
}

function archiveAllowanceCeiling(confirmed) {
  // قرار منتج: الحجم المفكوك مش قيد على الذاكرة — الإنشاء والاستعادة متدفقان وذروتهما ~132-146 م.ب
  // عند قاعدة 900 م.ب. القيد الحقيقي: مساحة القرص + الذاكرة (فحص منفصل)، وسقف أمان ضد بيان كاذب.
  const ABSURD_CAP = 100 * 1024 * 1024 * 1024; // سقف أمان 100GB — الحاكم الفعلي مساحة القرص
  let free = 0;
  try {
    const forced = diskFreeOverride();
    if (forced > 0) free = forced;
    else {
      const st = require('fs').statfsSync(require('os').tmpdir());
      free = Number(st.bavail) * Number(st.bsize);
    }
  } catch { free = 0; }
  void confirmed;
  // M02 (1.7.52): لا سقف 512MB ثابت ولا سؤال «دي نسختك؟» — نسخة المحل المنقولة تُستعاد.
  // الحاكم: مساحة القرص الحرة ناقص احتياطي (10% + 64MB)، وسقف أمان 100GB ضد بيان كاذب،
  // والعدّ التراكمي الفعلي أثناء الفك المتدفق هو الضمانة ضد zip-bomb.
  if (free <= 0) return zipUtil.DEFAULT_MAX_UNCOMPRESSED_TOTAL;
  const reserve = Math.floor(free * 0.1) + 64 * 1024 * 1024;
  return Math.max(0, Math.min(ABSURD_CAP, free - reserve));
}

function trustedAllowanceForFile(userDataDir, filePath, buffer) {
  if (!userDataDir || !filePath) return 0;
  const key = path.resolve(filePath);
  const rec = loadOwnArchives(userDataDir).find(it => path.resolve(it.path) === key);
  if (!rec) return 0;
  try {
    const size = buffer ? buffer.length : fs.statSync(filePath).size;
    if (size !== rec.size) return 0;
    const sha = buffer ? sha256Buffer(buffer) : sha256FileStream(filePath);
    if (sha !== rec.sha256) return 0;
    // AG-P1-س2: أرشيفنا نحن أيضاً محكوم بقدرة الجهاز — 1,536 م.ب ثابتة تقتل جهاز 2 جيجا.
    return archiveAllowanceCeiling(true);
  } catch { return 0; }
}

/**
 * D3 (اكتمال النسخة الكاملة): التفضيلات اللي برّه القاعدة جزء من «كل شيء» —
 * إعداد النسخ الاحتياطي كاملًا (بما فيه حالة آخر نسخة)، وكود دعوة المكافآت،
 * وتفضيلة التحديث التلقائي. الاستثناء الوحيد: كتلة كلمة سر النسخ التلقائي
 * المشفّرة بنظام التشغيل (`autoBackupPasswordEnc`) سرّ جهاز، فلا تخرج إلا في
 * النسخة اليدوية الكاملة (مشفرة بكلمة سر المالك) — الداخلية منزوعة الأسرار
 * تحمل علم التشفير بلا الكتلة، والاستعادة تُبقي كتلة الجهاز الحالي وقتها.
 */
function buildSanitizedPreferences(uiPreferences, backupConfig, opts = {}) {
  const includeSecrets = opts.includeSecrets === true;
  // منقّح للمشاركة: كل نص حر معروف (backupPath/lastError/حالة/فئات/معرّفات)
  // يمرّ بحجب العناوين السرية نفسه في db.cjs — مسار أو خطأ قد يحمل
  // «password: …» متعدد الكلمات. الكامل/الداخلي حرفي كما هو.
  const redactFreeText = (v) => {
    const text = String(v == null ? '' : v);
    if (opts.sanitizedShare !== true || !text) return text;
    try {
      return require('./db.cjs').redactSanitizedAuditDetails(text);
    } catch {
      // فشل تحميل المنقّح: إغلاق كامل، لا بديل أضعف يسرّب جذورًا
      // عربية/فواصل لا يعرفها (رمز؛ … / pwd, …) في نسخة المشاركة.
      return '[محذوف]';
    }
  };
  const safeBackupCfg = backupConfig ? {
    enabled: !!backupConfig.enabled,
    frequency: redactFreeText(backupConfig.frequency || 'daily'),
    scheduledTime: redactFreeText(backupConfig.scheduledTime || 'upon_open'),
    retentionCount: backupConfig.retentionCount || 15,
    backupBeforeRestore: backupConfig.backupBeforeRestore !== false,
    backupBeforeMigrate: backupConfig.backupBeforeMigrate !== false,
    backupPath: redactFreeText(backupConfig.backupPath || ''),
    encryptAutoBackup: !!backupConfig.encryptAutoBackup,
    ...(includeSecrets && backupConfig.autoBackupPasswordEnc
      ? { autoBackupPasswordEnc: String(backupConfig.autoBackupPasswordEnc) }
      : {}),
    lastBackupDate: redactFreeText(backupConfig.lastBackupDate || ''),
    lastBackupAt: redactFreeText(backupConfig.lastBackupAt || ''),
    lastBackupFile: redactFreeText(backupConfig.lastBackupFile || ''),
    lastBackupOk: typeof backupConfig.lastBackupOk === 'boolean' ? backupConfig.lastBackupOk : null,
    lastBackupStatus: redactFreeText(backupConfig.lastBackupStatus || ''),
    lastError: redactFreeText(backupConfig.lastError || '')
  } : undefined;

  const inviteCode = opts.sanitizedShare === true ? undefined : typeof uiPreferences?.inviteCode === 'string'
    && /^AGP-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(uiPreferences.inviteCode)
    ? uiPreferences.inviteCode : undefined;

  // A9: فئات المصروفات المخصصة وحالة الإشعارات جزء من «كل شيء» — كانت
  // تعيش في localStorage بس، فالنسخة الكاملة ما كانتش كاملة.
  const cleanStrings = (v, max, cap) => Array.isArray(v)
    ? Array.from(new Set(v.map((x) => redactFreeText(String(x || '').trim())).filter(Boolean).map((x) => x.slice(0, cap)))).slice(-max)
    : undefined;
  // B4: حد واحد في كل سطح (واجهة/كاش/أرشيف/استعادة): ٥٠٠ عنصر، ١٢٠ حرف.
  const expenseCustomCategories = cleanStrings(uiPreferences?.expenseCustomCategories, 500, 120);
  const readNotificationIds = cleanStrings(uiPreferences?.readNotificationIds, 500, 120);
  const seenNotificationIds = cleanStrings(uiPreferences?.seenNotificationIds, 500, 120);

  return {
    // منخفض ٣٩: غياب الاختيار الصريح = متابعة الجهاز؛ لا يُخترع داكن
    // افتراضي في النسخة فيثبّت سمة جهاز الإنشاء على جهاز الاستعادة.
    ...(typeof uiPreferences?.darkMode === 'boolean' ? { darkMode: uiPreferences.darkMode } : {}),
    darkDefaultFlag: redactFreeText(uiPreferences?.darkDefaultFlag || '1'),
    ...(inviteCode ? { inviteCode } : {}),
    ...(expenseCustomCategories ? { expenseCustomCategories } : {}),
    ...(readNotificationIds ? { readNotificationIds } : {}),
    ...(seenNotificationIds ? { seenNotificationIds } : {}),
    ...(typeof opts.autoUpdate === 'boolean' ? { autoUpdate: opts.autoUpdate } : {}),
    backupConfig: safeBackupCfg
  };
}

/** تفضيلة «التحديث التلقائي» وحدها من ملف حالة التحديث — باقي الملف حالة أمان جهاز. */
function readAutoUpdatePreference(userDataDir) {
  if (!userDataDir) return undefined;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(userDataDir, 'desktop-update-state.json'), 'utf8'));
    return typeof parsed?.autoUpdate === 'boolean' ? parsed.autoUpdate : undefined;
  } catch { return undefined; }
}

/**
 * D3: تطبيق تفضيلات الأرشيف بعد استعادة ناجحة. كانت تُحمل في الأرشيف وتُرمى:
 * إعداد النسخ الاحتياطي ما كانش بيرجع أبدًا، وتفضيلة التحديث التلقائي ما كانتش
 * بتتحمل أصلًا. القواعد:
 *  - حقل غائب من أرشيف قديم لا يمسح قيمة الجهاز الحالي.
 *  - كتلة كلمة سر النسخ التلقائي: لو الأرشيف حملها وتفكّ على الجهاز ده تُستعاد؛
 *    لو ما تفكّش (جهاز/حساب تاني) تُسقط مع تحذير مسمّى بدل نسخ تلقائي يفشل كل يوم.
 *    ولو الأرشيف بلا كتلة (داخلي/قديم) كتلة الجهاز الحالي تفضل.
 *  - ملف حالة التحديث: `autoUpdate` وحدها تُدمج؛ sequence/digest منع التراجع
 *    وباقي حالة الأمان لا ترجع لورا أبدًا، وملف غير مقروء لا يُكتب فوقه.
 * فشل أي جزء تحذير مسمّى، لا فشل استعادة البيانات نفسها.
 */
function applyRestoredPreferences(userDataDir, prefs) {
  const warnings = [];
  if (!userDataDir || !prefs || typeof prefs !== 'object') return warnings;

  if (prefs.backupConfig && typeof prefs.backupConfig === 'object') {
    try {
      // تحميل كسول: backup.cjs بيستورد الوحدة دي، فالاستيراد العلوي دائرة.
      const backupMod = require('./backup.cjs');
      const current = backupMod.loadConfig(userDataDir);
      if (current.__configUnreadable) {
        warnings.push('إعداد النسخ الاحتياطي الحالي على الجهاز غير مقروء، فلم يُكتب فوقه إعداد النسخة المستعادة — راجع ملف إعداد النسخ.');
      } else {
        const restored = prefs.backupConfig;
        const merged = { ...current, ...restored };
        if (typeof restored.autoBackupPasswordEnc === 'string' && restored.autoBackupPasswordEnc) {
          let usable = false;
          try {
            usable = !!backupMod.decryptAutoBackupPassword({
              encryptAutoBackup: true, autoBackupPasswordEnc: restored.autoBackupPasswordEnc
            });
          } catch { usable = false; }
          if (!usable) {
            merged.autoBackupPasswordEnc = current.autoBackupPasswordEnc || '';
            merged.encryptAutoBackup = !!merged.autoBackupPasswordEnc;
            warnings.push('كلمة سر النسخ التلقائي المحفوظة في النسخة لا تُفتح على هذا الجهاز (مربوطة بجهاز/حساب إنشائها) — '
              + (merged.encryptAutoBackup
                ? 'فضلت كلمة سر الجهاز الحالي كما هي.'
                : 'النسخ التلقائي رجع بلا تشفير؛ أدخل كلمة سر النسخ التلقائي من جديد من الإعدادات لو عايز تشفيره.'));
          }
        } else {
          // أرشيف داخلي/قديم بلا كتلة: كتلة الجهاز الحالي وعلمها يفضلان.
          merged.autoBackupPasswordEnc = current.autoBackupPasswordEnc || '';
          if (!merged.autoBackupPasswordEnc) merged.encryptAutoBackup = false;
        }
        backupMod.saveConfig(merged, userDataDir);
      }
    } catch (e) {
      warnings.push('تعذّرت استعادة إعداد النسخ الاحتياطي من النسخة (' + String((e && e.message) || e) + ') — بيانات المحل استُعيدت، راجع إعداد النسخ من الإعدادات.');
    }
  }

  if (typeof prefs.autoUpdate === 'boolean') {
    const statePath = path.join(userDataDir, 'desktop-update-state.json');
    try {
      let existing = {};
      if (fs.existsSync(statePath)) {
        existing = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        if (!existing || typeof existing !== 'object' || Array.isArray(existing)) throw new Error('شكل غير صالح');
      }
      const next = { ...existing, autoUpdate: prefs.autoUpdate };
      const tmp = `${statePath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, statePath);
    } catch {
      warnings.push('تعذّرت استعادة تفضيلة التحديث التلقائي (ملف حالة التحديث غير مقروء ولم يُكتب فوقه) — راجعها من الإعدادات.');
    }
  }

  return warnings;
}

/**
 * AG-P1-ص1: الاستبدال الذري مع حاجز متانة.
 * الكتابة المباشرة على الملف الحيّ (copyFileSync) تعني أن انقطاع الكهرباء في منتصف النسخ
 * يترك نصف ملف، و-WAL/SHM محذوفة، فيقول التشغيل التالي SQLITE_CORRUPT — وكل بياناته في هذا الملف.
 * الطريق الآمن: نسخ إلى ملف مؤقت في نفس المجلد، fsync عليه، ثم rename ذري إلى المسار الحيّ،
 * ثم fsync على المجلد. عند الانقطاع قبل الـ rename يبقى الملف القديم سليماً، وبعده الجديد كامل.
 */
function fsyncPath(p) {
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    fs.fsyncSync(fd);
  } catch { /* best effort */ }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } } }
}

function fsyncDirOf(p) {
  const dir = path.dirname(p);
  let fd;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch { /* بعض الأنظمة لا تسمح بفتح مجلد */ }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } } }
}

function replaceFileAtomically(fromPath, livePath) {
  const tmpPath = livePath + '.restore-swap';
  try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
  fs.copyFileSync(fromPath, tmpPath);
  fsyncPath(tmpPath);
  fs.renameSync(tmpPath, livePath);
  fsyncDirOf(livePath);
  fsyncPath(livePath);
}

function removeStaleWalShm(dbFilePath) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const p = dbFilePath + suffix;
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch { /* ignore */ }
    }
  }
}

/**
 * tip25 (الجولة الثانية، حكم المالك): الترحيل يكتب بإعلان، والحساب في مكان واحد.
 *
 * النسخة المستخرجة من أرشيف قديم تُرحَّل قبل أي مقارنة، والترحيل نفسه يكتب: إعادة تسمية كل
 * فاتورة مكرّرة (LEGACY-…)، وسطر تدقيق لكل إعادة تسمية، ومفتاح meta يعلن العدد. مقارنة
 * المانيفست الخام بعد الترحيل كانت ترفض نسخاً سليمة («جدول auditLogs: متوقع 1، الفعلي 2»)
 * عند الاستعادة وعند الفحص المسبق معاً.
 *
 * هنا: (أ) مقارنة المانيفست بالنسخة كما استُخرجت، قبل الترحيل؛ (ب) تشغيل الترحيل؛ (ج) تدقيق
 * أن كتاباته هي بالضبط ما أعلنه؛ (د) توقّع ما بعد الترحيل = المانيفست + الفرق الحقيقي في
 * auditLogs و meta، محسوباً من البيانات (لا «+1» مفترضة: لو المفتاح كان موجوداً قبل الترحيل
 * فالكتابة تستبدله ولا تزيد صفاً).
 * أي كتابة زائدة، أو تغيير رقم ليس إعادة تسمية معلنة، يُعيد problems غير فارغة — والنداء
 * يفشل مغلقاً. لا مقارنة على المانيفست الخام، ولا تخطٍّ، ولا التقاط يكمّل.
 */
/**
 * tip25-د8: رسالة الرفض كانت تطبع integrityMessage وحدها، فتقول «فشل فحص السلامة داخل بيئة
 * التحضير: ok» وهي ترفض بسبب علاقة مكسورة. الرسالة تسمّي السبب: أي جدول، كم صف، وأي أب مفقود.
 */
// tip25: رسالة الرفض كانت بتسمّي الجدول الإنجليزي والجدول الأب بس — «stock_receipts: 3 صف يشير
// إلى representatives محذوف» — فالمحل يقرأ أسماء جداول مش بتاعته وما يعرفش أي حقل ولا أنهي مستندات.
// القاعدة: الرفض يسمّي المستند بالعربي، والحقل اللي فيه الوصلة، والعدد، ونموذجاً من الصفوف.
const ORPHAN_LABELS = {
  'invoices.customer_id': { child: 'الفواتير', field: 'العميل', parent: 'عميل' },
  'collections.customer_id': { child: 'التحصيلات', field: 'العميل', parent: 'عميل' },
  'customer_settlements.customer_id': { child: 'تسويات العملاء', field: 'العميل', parent: 'عميل' },
  'returns.customer_id': { child: 'مرتجعات العملاء', field: 'العميل', parent: 'عميل' },
  'customers.representative_id': { child: 'العملاء', field: 'المندوب', parent: 'مندوب' },
  'stock_receipts.representative_id': { child: 'استلامات البضاعة', field: 'المندوب', parent: 'مندوب' },
  'representative_returns.representative_id': { child: 'مرتجعات المندوبين', field: 'المندوب', parent: 'مندوب' },
  'payments.representative_id': { child: 'المدفوعات', field: 'المندوب', parent: 'مندوب' }
};
/**
 * tip30-علاقات: الفلاق `foreignKeysOk` بقى بيقول الحقيقة (فيه مستند ما اتقريش ⇒ false)،
 * لكن **النسخة الاحتياطية ما تتوقفش** على مستند ما اتقريش — النسخة هي طريق الخروج.
 * اللي بيوقفها علاقة مكسورة حقيقية بس. والمستند غير المقروء بيتسمّى في تحذيرات النسخة.
 */
function relationsBlocker(stats) {
  // PC-032 (قرار ١٤ ديسمبر): **صف يتيم ما يمنعش النسخة الاحتياطية**. مقاس: تحصيل واحد بيشاور
  // على عميل محذوف كان بيوقف إنشاء أي نسخة (`fileExists:false`) — يعني صف قديم واحد يقفل طريق
  // الخروج كله، والنسخة هي آخر خط دفاع للمحل. الصفوف اليتيمة بتتسمّى في تحذير وتتحفظ كما هي.
  // اللي بيمنع النسخة هو تلف القاعدة نفسه (`integrityOk === false`) — مش علاقة ناقصة.
  if (!stats) return false;
  return false;
}

/** أسماء الصفوف اليتيمة — تُعدّ وتُسمّى في تحذير النسخة بدل ما تمنعها. */
function orphanRowsWarning(stats) {
  const orphans = (stats && stats.foreignKeyOrphans) || [];
  if (!orphans.length) return null;
  const parts = orphans.slice(0, 5).map((o) => {
    const label = ORPHAN_LABELS[`${o.table}.${o.column}`] || { child: o.table, field: o.column || 'الرابط', parent: o.references };
    const sample = Array.isArray(o.sample) && o.sample.length > 0
      ? ` (منها: ${o.sample.slice(0, 3).map((r) => String(r.child_id || '')).filter(Boolean).join('، ')})`
      : '';
    return `${label.child}: ${o.orphanRows} صف يشير إلى ${label.parent} محذوف${sample}`;
  });
  const total = orphans.reduce((sum, o) => sum + (Number(o.orphanRows) || 0), 0);
  return `تحذير: ${total} صف بعلاقة مكسورة محفوظ في هذه النسخة كما هو (${parts.join(' | ')}) — `
    + 'النسخة اتحفظت كاملة، والصفوف دي محتاجة مراجعة من شاشة العميل/المندوب.';
}
function relationsUnmeasuredWarning(stats) {
  const list = (stats && stats.relationsUnmeasured) || [];
  if (!list.length) return null;
  const names = list.slice(0, 5).map((u) => String((u && (u.docNumber || u.id)) || 'مستند')).join('، ');
  const more = list.length > 5 ? ` و${list.length - 5} غيرها` : '';
  return `تحذير: ${list.length} مستند داخل هذه النسخة ما اتقريش (${names}${more}) — علاقاته مش مقيسة، والنسخة تحمل الحالة كما هي.`;
}
function integrityRefusalMessage(stats) {
  const parts = [];
  if (!stats.integrityOk) parts.push(`فحص السلامة: ${stats.integrityMessage}`);
  if (relationsBlocker(stats)) {
    const orphans = (stats.foreignKeyOrphans || []).map((o) => {
      const label = ORPHAN_LABELS[`${o.table}.${o.column}`] || { child: o.table, field: o.column || 'الرابط', parent: o.references };
      const sample = Array.isArray(o.sample) && o.sample.length > 0
        ? ` — منها: ${o.sample.slice(0, 3).map((r) => String(r.child_id || '')).filter(Boolean).join('، ')}`
        : '';
      return `${label.child}: ${o.orphanRows} صف يشير حقل «${label.field}» فيه إلى ${label.parent} محذوف${sample}`;
    });
    parts.push(orphans.length > 0 ? `علاقات مكسورة (${orphans.join(' | ')})` : 'علاقات مكسورة');
  }
  return `فشل فحص السلامة داخل بيئة التحضير: ${parts.join(' | ') || stats.integrityMessage}`;
}

/** tip25-د8: تحذير المستندات اللي مفيش مندوب مربوط بيها — تُعدّ وتُسمّى قبل وبعد الاستعادة */
// ── دمج صف الترخيص عند استعادة نفس الجهاز (حكم المالك، 10 ديسمبر 19:50) ──────────────
// الاستعادة كانت بتحط صف النسخة مكان الصف الحالي بلا مقارنة: نسخة مأخوذة قبل التفعيل بتمسح التفعيل،
// ونسخة أقدم بترجّع التجديد بالصمت. قرار المالك 2026-12-29: التفعيل الحالي
// إن وُجد يبقى كما هو؛ الدمج بالأقوى يحكم فقط بلا تفعيل حالي.
// ترتيب القوة (حكم 19:48 + 20:51 + 21:00): 4 دائم مفعَّل **بكود مخزَّن** (أي نوع) > 3 مفعَّل بتاريخ
// مستقبلي (الأبعد أولاً) > 2 مفعَّل بلا تاريخ مقروء > 1 مفعَّل بتاريخ ماضي > 0 غير مفعَّل.
// التعادل الكامل بيسيب الصف الحالي. الرابح بيتأخد كوحدة كاملة — ممنوع خلط حقول.
const LICENSE_ROW_COLUMNS = 'activated, type, machine_id, expires_at, activated_at, license_code';
// «دائم» = نفس تعريف `electron/licenseTypes.json` (حكم 11 ديسمبر): permanent/perm بس. 'full' كان
// بيتعامل كدائم هنا وفي مسار القراءة، فكان التعريف مكرّر بتلات نسخ؛ القايمة المشتركة هي المصدر الوحيد.
// 'full' القديم بيرجع دائم هنا **بس بكود مخزَّن** (شرط رتبة ٤ تحت) — حكم المالك 13:20: صف النسخة
// القديمة بكود دليل دفع، وما ينفعش يخسر قدام صف أقل منه. بلا كود يفضل رتبة ٢ زي أي نوع بلا تاريخ.
const PERMANENT_LICENSE_TYPES = new Set([...require('./licenseTypes.json').permanentTypes, 'full']);

// بند 16: حقول قرار الترخيص في بيان الأرشيف داخل نطاق بصمة البيان.
const MANIFEST_DIGEST_ENTRY = 'manifest.sha256';
const LICENSE_DECISION = { policy: 'strength-merge-v1', requiresSourceMachineIdHash: true };

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

function manifestDigestOf(manifest) {
  return sha256String(canonicalJson(manifest));
}

/**
 * بيان الأرشيف مش موقّع، فمسح sourceMachineIdHash منه كان بيمرّ صامتاً ونسخة جهاز تاني تتقبل
 * كأنها من نفس الجهاز. البصمة محفوظة في مدخل مستقل (manifest.sha256) داخل الأرشيف نفسه:
 * أي تعديل في البيان من غير تحديث البصمة بيتكشف ويترفض.
 * الحد الصادق: ده مانع عبث (tamper-evident) مش حصانة — اللي بيعيد كتابة البيان والبصمة مع بعض بيمرّ،
 * والقرار الفعلي (بند 8) لسه بيحمي: غياب الحقل = جهاز مجهول = صف الترخيص مش بيتاخد.
 */
function verifyManifestDigest(outerMap, manifest) {
  const buf = outerMap.get(MANIFEST_DIGEST_ENTRY);
  if (!buf) return { ok: true, legacy: true };
  const stored = String(buf.toString('utf8')).trim().split(/\s+/)[0];
  const actual = manifestDigestOf(manifest);
  if (!stored || stored !== actual) return { ok: false, legacy: false, stored, actual };
  return { ok: true, legacy: false };
}

function readLicenseRow(database) {
  try {
    const row = database.prepare(`SELECT ${LICENSE_ROW_COLUMNS} FROM license WHERE id = 1`).get();
    if (!row) return null;
    return {
      activated: !!row.activated,
      type: row.type || 'trial',
      machineId: row.machine_id || '',
      expiresAt: row.expires_at || null,
      activatedAt: row.activated_at || null,
      licenseCode: row.license_code || ''
    };
  } catch {
    return null;
  }
}

/**
 * قوة صف الترخيص (حكم المالك 10 ديسمبر 19:48 + 20:51 + 21:00): الترتيب الملزم
 *   4 دائم **بكود مخزَّن** > 3 مفعّل بتاريخ مستقبلي (الأبعد أولاً) > 2 مفعّل بلا تاريخ مقروء
 *   > 1 مفعّل بتاريخ ماضي > 0 غير مفعّل.
 * كان فيه تلات أخطاء مقيسة: تاريخ ماضٍ كان بيرتب 2 (صف 2020 منتهي بيغلب مفعّل بلا تاريخ)؛
 * صفتين غير مفعّلتين بيتساووا فالنص يقول «التفعيل الحالي فضل» ومفيش تفعيل؛ وصف 'full' بلا كود
 * كان بياخد 4 فيغلب ترخيص مدفوع ساري (الاستعادة كانت بتحط صف بلا كود مكان ترخيص مدفوع).
 * رتبة 4 مشروطة بكود مخزَّن غير فاضي لأي نوع: صف بلا كود ما يقدرش يغلب صف بكود.
 * at = تاريخ الانتهاء (للمرتبة 3)، activatedAt = ختم التفعيل (لفصل التساوي).
 */
function licenseRowStrength(row, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!row || !row.activated) return { rank: 0, at: null, activatedAt: null };
  const actParsed = row.activatedAt ? Date.parse(String(row.activatedAt)) : NaN;
  const activatedAt = Number.isFinite(actParsed) ? actParsed : null;
  const hasStoredCode = String(row.licenseCode || '').trim().length > 0;
  if (hasStoredCode && PERMANENT_LICENSE_TYPES.has(String(row.type || '').toLowerCase())) return { rank: 4, at: null, activatedAt };
  const exp = row.expiresAt ? Date.parse(String(row.expiresAt)) : NaN;
  if (!Number.isFinite(exp)) return { rank: 2, at: null, activatedAt };
  if (exp >= now) return { rank: 3, at: exp, activatedAt };
  return { rank: 1, at: exp, activatedAt };
}

/**
 * شكل صف يبدو تفعيلًا حاضرًا بلا تحقق توقيع (للمعاينة النقية والاختبارات):
 * مفعّل + كود مخزّن + (نوع دائم أو انتهاء مستقبلي). المنتهي/بلا كود/تجربة
 * مفعّلة ليس حاضرًا. مسارات الإنتاج تمرّر currentActivationPresent من
 * license.isCurrentActivationPresent (توقيع + جهاز + انتهاء فعلي).
 */
function rowLooksCurrentlyActivated(row, nowMs) {
  if (!row || !row.activated) return false;
  if (!String(row.licenseCode || '').trim()) return false;
  if (PERMANENT_LICENSE_TYPES.has(String(row.type || '').toLowerCase())) return true;
  const exp = row.expiresAt ? Date.parse(String(row.expiresAt)) : NaN;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  return Number.isFinite(exp) && exp > now;
}

/**
 * @returns {{apply:boolean, winner:'backup'|'current'|'none', row:object|null, reason:string}}
 *   apply=true معناه اكتب الصف الرابح في القاعدة المستعادة (الصف الحالي كسب، أو تعادل تام).
 */
function mergeLicenseRows(stagedRow, currentRow, opts) {
  const o = opts || {};
  if (!currentRow && !stagedRow) return { apply: false, winner: 'none', row: null, reason: 'مفيش صف ترخيص في النسخة ولا على الجهاز' };
  if (!currentRow) return { apply: false, winner: 'backup', row: stagedRow, reason: 'مفيش صف حالي — صف النسخة بيفضل' };
  if (!stagedRow) return { apply: true, winner: 'current', row: currentRow, reason: 'النسخة بلا صف ترخيص' };
  const currentPresent = typeof o.currentActivationPresent === 'boolean'
    ? o.currentActivationPresent : rowLooksCurrentlyActivated(currentRow, o.now);
  if (currentPresent) return { apply:true, winner:'current', row:currentRow, reason:'قرار المالك: التفعيل الحالي يبقى' };
  const s = licenseRowStrength(stagedRow, o.now);
  const c = licenseRowStrength(currentRow, o.now);
  if (c.rank > s.rank) return { apply: true, winner: 'current', row: currentRow, reason: 'الصف الحالي أقوى (' + c.rank + ' > ' + s.rank + ')' };
  if (s.rank > c.rank) return { apply: false, winner: 'backup', row: stagedRow, reason: 'صف النسخة أقوى (' + s.rank + ' > ' + c.rank + ')' };
  // نفس المرتبة: تاريخ الانتهاء الأبعد (للمرتبة 3)، بعدين ختم التفعيل الأحدث، وأخيراً صف الأرشيف.
  if (c.rank === 3 && c.at !== s.at) {
    return c.at > s.at
      ? { apply: true, winner: 'current', row: currentRow, reason: 'تاريخ الصف الحالي أبعد' }
      : { apply: false, winner: 'backup', row: stagedRow, reason: 'تاريخ صف النسخة أبعد' };
  }
  const cAct = c.activatedAt == null ? -Infinity : c.activatedAt;
  const sAct = s.activatedAt == null ? -Infinity : s.activatedAt;
  if (cAct !== sAct) {
    return cAct > sAct
      ? { apply: true, winner: 'current', row: currentRow, reason: 'ختم التفعيل في الصف الحالي أحدث' }
      : { apply: false, winner: 'backup', row: stagedRow, reason: 'ختم التفعيل في صف النسخة أحدث' };
  }
  // التعادل الكامل (نفس الرتبة ونفس ختم التفعيل): الصف الحالي بيفضل (حكم 21:00، تراجع عن 20:51).
  // الترخيص دليل دفع مش داتا، والاستعادة بترجّع الداتا مش الدفع؛ تبديل الكود بصمت على تعادل تام
  // مكسبش حاجة وخسارة وضوح.
  return { apply: true, winner: 'current', row: currentRow, reason: 'تعادل كامل — الصف الحالي بيفضل' };
}

/** وصف صف ترخيص بكلمات، للعرض قبل التأكيد وبعده. */
function licenseRowLabel(row) {
  if (!row) return 'مفيش صف';
  if (!row.activated) return 'غير مفعّل';
  const rawType = String(row.type || '').toLowerCase();
  // النوع القديم 'full' مش نوع دائم (حكم 11 ديسمبر): بلا تاريخ نهاية = غير سارية، والحكم في مكان
  // واحد (`isPermanentType` / `electron/licenseTypes.json`). النص بيقول ده بدل ما يدّعي صلاحية.
  if (rawType === 'full') return 'مفعّل (نوع قديم full — دائم لما كود الصف يتحقق للجهاز ده؛ غير كده يفضل مجهول)';
  const type = PERMANENT_LICENSE_TYPES.has(rawType) ? 'دائم' : (row.type || 'غير معروف');
  const exp = row.expiresAt ? '، ينتهي ' + String(row.expiresAt).slice(0, 10) : '';
  return 'مفعّل (' + type + exp + ')';
}

/**
 * نص قرار الدمج (بند 14): النص بيتحسب من mergeLicenseRows نفسها، مش جملة ثابتة.
 * وما بيقولش «التفعيل فضل» لما مفيش تفعيل في الصفين.
 */
function licenseMergeNotice(merge) {
  if (!merge || merge.winner === 'none') {
    return 'مفيش صف ترخيص في النسخة ولا على الجهاز، فمحتاج كود تفعيل. بياناتك موجودة زي ما هي.';
  }
  const row = merge.row || {};
  if (!row.activated) {
    return 'مفيش تفعيل في صف النسخة ولا في الصف الحالي — الصف اللي هيفضل غير مفعّل، والبرنامج بيفتح على التجربة أو شاشة التفعيل.';
  }
  const which = merge.winner === 'current' ? 'الصف الحالي على الجهاز ده' : 'صف النسخة';
  return 'الصف اللي هيكسب: ' + which + ' — ' + licenseRowLabel(row) + '. صلاحيته تُراجع عند فتح البرنامج.';
}

function writeLicenseRow(database, row) {
  if (!row) return;
  database.prepare('UPDATE license SET activated=?, type=?, machine_id=?, expires_at=?, activated_at=?, license_code=? WHERE id=1')
    .run(row.activated ? 1 : 0, row.type || 'trial', row.machineId || '', row.expiresAt || null, row.activatedAt || null, row.licenseCode || '');
}

function mergeLinkReports(a, b) {
  if (!a) return b;
  if (!b) return a;
  const keys = ['receipts', 'representativeReturns', 'payments', 'customers'];
  const out = {};
  for (const key of keys) {
    const left = a[key] || { count: 0, value: 0 };
    const right = b[key] || { count: 0, value: 0 };
    out[key] = {
      count: Number(left.count || 0) + Number(right.count || 0),
      value: Math.round(((Number(left.value || 0) + Number(right.value || 0)) + Number.EPSILON) * 100) / 100,
      ...((left.valueKnown === false || right.valueKnown === false) ? { valueKnown: false } : {})
    };
  }
  // الاستلامات غير المسندة إحصاء حالة لا عدّ حدث: تُؤخذ من التقرير الأخير، لا تُجمع
  out.unassignedReceipts = b.unassignedReceipts || a.unassignedReceipts || { count: 0, value: 0 };
  return out;
}

function migrateStagedWithAccounting(stagedDb, manifest, dbMod) {
  let preNumbers = new Map();
  let preMetaKey = false;
  let expectedRenames = 0;
  let preStats = null;
  try {
    preStats = dbMod.inspectDatabaseIntegrityAndStats(stagedDb);
    preNumbers = new Map(
      stagedDb.prepare('SELECT id, number FROM invoices').all().map((r) => [String(r.id), String(r.number == null ? '' : r.number)])
    );
    const groups = stagedDb.prepare('SELECT number, COUNT(*) AS c FROM invoices GROUP BY number HAVING COUNT(*) > 1').all();
    for (const g of groups) expectedRenames += Math.max(0, Number(g.c) - 1);
    preMetaKey = !!stagedDb.prepare("SELECT 1 AS ok FROM meta WHERE key = 'invoice_migration_renames'").get();
  } catch {
    preNumbers = new Map();
    preMetaKey = false;
    expectedRenames = 0;
    preStats = null;
  }

  const preMismatches = preStats ? compareSummaryStats(manifest, preStats) : [];

  // tip25 (خطوة 2): الترحيل بقى بيعمّر total_value من السطور، فهو بيكتب رقماً — والكتابة دي
  // بتُعلن كفرق متوقع في المانيفست المعدَّل، وإلا الفحص كان بيرفض كل نسخة v1 استلاماتها
  // سطورها فيها التكلفة: «متوقع 0، الفعلي 3000».
  const migrationRun = dbMod.applySchemaAndMigrations(stagedDb);
  const backfillSummary = (migrationRun && migrationRun.moneyBackfill) || null;
  const receiptsValueDelta = backfillSummary && Array.isArray(backfillSummary.rows)
    ? backfillSummary.rows
      .filter((r) => r.table === 'stock_receipts')
      .reduce((sum, r) => sum + Number(r.value || 0), 0)
    : 0;

  const problems = [];
  let auditRows = null;
  try {
    auditRows = stagedDb.prepare("SELECT entity_id, details FROM audit_logs WHERE action = 'migration_rename'").all();
  } catch { auditRows = null; }
  if (auditRows === null) problems.push('تعذّر قراءة أسطر تدقيق الترحيل');
  else if (auditRows.length !== expectedRenames) problems.push(`أسطر تدقيق الترحيل: متوقع ${expectedRenames}، الفعلي ${auditRows.length}`);

  let metaCount = null;
  let metaKeyAfter = false;
  let renames = [];
  try {
    const row = stagedDb.prepare("SELECT value FROM meta WHERE key = 'invoice_migration_renames'").get();
    metaKeyAfter = !!row;
    const parsed = row ? JSON.parse(String(row.value)) : null;
    metaCount = parsed && Number.isFinite(Number(parsed.count)) ? Number(parsed.count) : null;
    // نفس القائمة التي يقرأها الإصلاح نفسه — لا حساب ثانٍ قد يخالفها
    renames = parsed && Array.isArray(parsed.renames) ? parsed.renames : [];
  } catch { metaCount = null; metaKeyAfter = false; renames = []; }
  if (expectedRenames > 0 && metaCount !== expectedRenames) {
    problems.push(`إعلان الترحيل في meta: متوقع ${expectedRenames}، الفعلي ${metaCount === null ? 'غائب' : metaCount}`);
  }

  let postInvoices = [];
  try { postInvoices = stagedDb.prepare('SELECT id, number FROM invoices').all(); } catch { postInvoices = []; }
  let changedNumbers = 0;
  for (const row of postInvoices) {
    const before = preNumbers.get(String(row.id));
    const after = String(row.number == null ? '' : row.number);
    if (before === undefined || before === after) continue;
    changedNumbers += 1;
    if (!/^LEGACY-/.test(after)) {
      problems.push(`رقم فاتورة تغيّر إلى ${after} وهو ليس إعادة تسمية ترحيل`);
      continue;
    }
    const declared = (auditRows || []).some(
      (a) => String(a.entity_id) === String(row.id) && String(a.details || '').includes(after)
    );
    if (!declared) problems.push(`الفاتورة ${row.id} صار رقمها ${after} بلا سطر تدقيق يذكره`);
  }
  if (changedNumbers !== expectedRenames) {
    problems.push(`أرقام تغيّرت: متوقع ${expectedRenames}، الفعلي ${changedNumbers}`);
  }

  // الفرق الحقيقي: صف meta جديد فقط لو المفتاح ما كانش موجوداً قبل الترحيل
  const metaDelta = (expectedRenames > 0 && metaKeyAfter && !preMetaKey) ? 1 : 0;
  const adjustedManifest = {
    ...manifest,
    financialSummary: manifest.financialSummary
      ? {
        ...manifest.financialSummary,
        totalStockReceiptsValue: Number((Number(manifest.financialSummary.totalStockReceiptsValue || 0) + receiptsValueDelta).toFixed(4))
      }
      : manifest.financialSummary,
    tableCounts: {
      ...(manifest.tableCounts || {}),
      ...(expectedRenames > 0 && manifest.tableCounts && 'auditLogs' in manifest.tableCounts
        ? { auditLogs: Number(manifest.tableCounts.auditLogs) + expectedRenames }
        : {}),
      ...(metaDelta > 0 && manifest.tableCounts && 'meta' in manifest.tableCounts
        ? { meta: Number(manifest.tableCounts.meta) + metaDelta }
        : {})
    }
  };

  return { preMismatches, problems, adjustedManifest, expectedRenames, renames, backfillSummary, receiptsValueDelta };
}

function compareSummaryStats(expected, actual) {
  const mismatches = [];
  if (!expected || !actual) return ['تعذّر مقارنة الإحصائيات'];
  // بند الاسترجاع بعد نشاط (١٦ ديسمبر): سجل التدقيق **append-only** — الحفظ ما بيحذفش منه صفاً
  // غائباً عن الحمولة (بند ١٢)، فالاستعادة بتسيب أسطره الأحدث. عدّه بعدد ثابت كان بيرفض استعادة
  // سليمة تماماً بعد أي شغل بعد النسخة: «جدول auditLogs: متوقع 0، الفعلي 1». السجل ما بيتقارنش؛
  // باقي الجداول (فواتير/عملاء/أصناف/تحصيلات/مخزون...) لسه بتتقارن بالحرف، فأي اختلاف في شغل
  // المستخدم لسه بيرفض الاستعادة.
  const APPEND_ONLY_TABLES = new Set(['auditLogs']);
  for (const [tbl, cnt] of Object.entries(expected.tableCounts || {})) {
    if (APPEND_ONLY_TABLES.has(tbl)) continue;
    const actualCnt = actual.tableCounts?.[tbl];
    if (Number(cnt) !== Number(actualCnt)) {
      mismatches.push(`جدول ${tbl}: متوقع ${cnt}، الفعلي ${actualCnt}`);
    }
  }
  // tip25 (حكم المالك 17:18): تُقارن المفاتيح اللي المانيفست أعلنها فقط. وأي حقل جديد
  // (زي عدّ المستندات المجهولة) بيتسجل إضافة لا عدم تطابق — أرشيف قديم ما أعلنوش.
  const CENSUS_KEYS = new Set([
    'stockReceiptsValueUnknownCount', 'stockReceiptsValueUnknownIds',
    'representativeReturnsValueUnknownCount', 'representativeReturnsValueUnknownIds'
  ]);
  for (const [k, val] of Object.entries(expected.financialSummary || {})) {
    if (CENSUS_KEYS.has(k)) continue;
    const actualVal = Number(actual.financialSummary?.[k] || 0);
    if (Math.abs(Number(val) - actualVal) > 0.01) {
      mismatches.push(`مجموع ${k}: متوقع ${val}، الفعلي ${actualVal}`);
    }
  }
  return mismatches;
}

/**
 * إنشاء حزمة نسخ احتياطي كاملة والتحقق الفوري من سلامتها قبل اعتمادها
 */
async function createBackupArchive(ctx, options = {}) {
  const { dbMod, licenseMod, userDataDir, appVersion = '1.7.6', appInstallDir = '' } = ctx;
  const {
    destFilePath,
    password = '',
    uiPreferences = {},
    backupConfig = null,
    isAuto = false,
    reason = isAuto ? 'auto' : 'manual',
    onProgress = () => {}
  } = options;

  if (!destFilePath) throw new Error('لم يتم تحديد مسار حفظ النسخة الاحتياطية');
  // XLSX33-15: نسخة أمان داخلية (قبل مسح/استعادة/إقرار ختم) بلا مفتاح لا
  // تُكتب خامًا أبدًا — العملية كلها تقف برسالة عربية والبيانات لا تُمس.
  if ((/^(pre_|.*safety)/.test(String(reason || ''))) && !(password && String(password).length > 0)) {
    throw new Error('تعذّر تجهيز مفتاح تشفير نسخة الأمان — لم تُكتب نسخة غير مشفرة ولم تُمس بياناتك. أعد المحاولة، ولو تكرر الخطأ خد نسخة مشفرة بكلمة سر من شاشة النسخ الاحتياطي.');
  }
  if (appInstallDir && isPathInsideDir(destFilePath, appInstallDir)) {
    throw new Error('غير مسموح بحفظ النسخ الاحتياطية داخل مجلد تثبيت البرنامج لتجنب فقدانها عند التحديث أو الحذف');
  }

  // AG-P1-M07: الاستعادة تحتاج نسخة الأمان وهي ماسكة القفل، فلا تُفتح نافذة تُفلت فيها العملية.
  const keepLock = options.keepLock === true;
  // AG-P2-M08: أخذ القفل وإنشاء مجلد العمل جوا الـtry. كانا قبله، ففشل `createStageDir`
  // (مساحة، صلاحية، tmp مفصول) كان بيسيب القفل مقفولاً لحد ما البرنامج يتعاد تشغيله.
  let lockToken = null;
  let stageDir = '';
  const tmpArchivePath = `${destFilePath}.tmp-${Date.now()}`;

  try {
    if (keepLock) {
      // AG-P2-M07: «خُد نسختك والقفل ممسوك» بلا قفل ممسوك = عملية بلا صاحب: أي استعادة تبدأ
      // في نفس اللحظة وتكتب فوق القاعدة اللي النسخة دي بتقراها. تُرفض بالاسم.
      if (!lockState().activeOperation) {
        throw new Error('طلب إنشاء نسخة داخل عملية جارية بلا قفل ممسوك — رُفض الطلب. نسخة الأمان تُبنى والقفل ممسوك فقط.');
      }
    } else {
      lockToken = acquireLock('export');
    }
    stageDir = createStageDir('agriplus-export-');
    onProgress({ step: 'snapshot', progress: 15, message: 'جارٍ أخذ لقطة متسقة من قاعدة البيانات...' });
    ensureDir(path.dirname(destFilePath));

    // التحقق من قابلية الكتابة في المجلد الهدف مبكراً
    fs.accessSync(path.dirname(destFilePath), fs.constants.W_OK);

    // AG-P1-ص11: ولا نسخة بلا مساحة تكفيها — قبل اللقطة، لا بعد أن تنتصف.
    let liveDbPath = '';
    try { liveDbPath = dbMod.getDbPath ? dbMod.getDbPath() : ''; } catch { liveDbPath = ''; }
    ensureDiskSpaceForArchive(stageDir, path.dirname(destFilePath), liveDbPath);

    const dbSnapshotPath = path.join(stageDir, 'agri-plus.db');
    await dbMod.createConsistentSnapshot(dbSnapshotPath);

    onProgress({ step: 'verify_source', progress: 35, message: 'جارٍ فحص سلامة الجداول والعلاقات...' });
    // tip25 (حكم المالك، 10 ديسمبر): أداة الأمان نفسها ما تقفش. قاعدة فيها رابط مندوب مقطوع
    // (عميل أو مستند لمندوب اتمسح) كانت ترفض إنشاء النسخة كلها — يعني المحل ما يقدرش يحمي نفسه.
    // اللقطة تُفتح للكتابة، والروابط المقطوعة تتفضّى **في اللقطة وحدها** (القاعدة الحية ما تتلمسش)،
    // والتفضية بتتسمّى في تحذيرات النسخة. النسخة بعدها متماسكة، وفحص العلاقات ما بيرفضش إلا
    // علاقة تانية (رابط عميل مقطوع) — ودي الاستعادة نفسها بترفضها، فلا معنى لنسخة تحملها.
    const snapDb = new dbMod.Database(dbSnapshotPath);
    let sourceStats;
    let logoDataUrl = '';
    let repLinkReport = null;
    let sanitizedDropped = null;
    // D3 (قرار مالك): وضعان مسمّيان — اليدوي «نسخة كاملة مشفرة تشمل كل شيء» بلا أي
    // نزع، والداخلي (تلقائي/أمان قبل استعادة أو مسح أو إقرار ختم) كامل البيانات
    // والتكاليف لكن **منزوع الأسرار**: لا كود تفعيل ولا هاش كلمة سر أرباح ولا
    // توكنات ربط موبايل. النزع في اللقطة وحدها؛ القاعدة الحية لا تُمسّ.
    const internalArchive = !!isAuto || /^(auto|pre_)/.test(String(reason || ''));
    // M05 (1.7.52): التلقائي/الداخلي كامل حرفياً (مشفر بكلمة سر البرنامج/مفتاح الجهاز)؛
    // المنقّح اختيار صريح وحده ينزع التكلفة والأسرار.
    const sanitizedArchive = options.mode === 'sanitized';
    const exportMode = sanitizedArchive ? 'sanitized' : 'full';
    try {
      repLinkReport = dbMod.clearOrphanRepresentativeLinks(snapDb);
      if (sanitizedArchive) {
        // H1: تنقية صنفية واحدة من db.cjs (كل جدول/عمود/JSON/sync/meta/license)
        sanitizedDropped = dbMod.sanitizeSnapshotDatabase(snapDb)?.sanitizedDropped || null;
      }
      sourceStats = dbMod.inspectDatabaseIntegrityAndStats(snapDb);
      logoDataUrl = snapDb.prepare('SELECT logo FROM settings WHERE id = 1').get()?.logo || '';
    } finally {
      snapDb.close();
    }

    if (!sourceStats.integrityOk) {
      throw new Error(`فشل فحص سلامة قاعدة البيانات المصدرية: ${sourceStats.integrityMessage}`);
    }
    if (relationsBlocker(sourceStats)) {
      throw new Error(`فشل فحص تناسق العلاقات في قاعدة البيانات — ${integrityRefusalMessage(sourceStats)}`);
    }

    onProgress({ step: 'package', progress: 55, message: 'جارٍ تجهيز الملفات والمرفقات والتفضيلات...' });
    // AG-P1-س2 (الذاكرة): القاعدة لا تُقرأ في Buffer. بصمتها تُحسب على قطع، وهي تُكتب في الأرشيف من
    // ملفها على القرص. هذا ما يخفض قمة التصدير من «نسخة كاملة + مضغوطة + مشفّرة» إلى قطعة واحدة.
    const dbSize = fs.statSync(dbSnapshotPath).size;
    const dbSha = sha256FileStream(dbSnapshotPath);
    const prefsBuffer = Buffer.from(JSON.stringify(buildSanitizedPreferences(uiPreferences, backupConfig, {
      includeSecrets: !sanitizedArchive, sanitizedShare: sanitizedArchive,
      autoUpdate: readAutoUpdatePreference(userDataDir)
    }), null, 2), 'utf8');

    const innerEntries = [
      { name: 'database/agri-plus.db', filePath: dbSnapshotPath, compress: true },
      { name: 'preferences/app-preferences.json', data: prefsBuffer, compress: true }
    ];

    const filesManifest = {
      'database/agri-plus.db': { sha256: dbSha, size: dbSize },
      'preferences/app-preferences.json': { sha256: sha256Buffer(prefsBuffer), size: prefsBuffer.length }
    };

    const attachmentsList = [];
    const parsedLogo = parseDataUrlImage(logoDataUrl);
    if (parsedLogo && parsedLogo.buffer.length > 0) {
      const logoEntryName = `attachments/logo.${parsedLogo.ext}`;
      const logoSha = sha256Buffer(parsedLogo.buffer);
      innerEntries.push({ name: logoEntryName, data: parsedLogo.buffer, compress: false });
      filesManifest[logoEntryName] = { sha256: logoSha, size: parsedLogo.buffer.length };
      attachmentsList.push({
        type: 'company_logo',
        entryName: logoEntryName,
        mime: parsedLogo.mime,
        sha256: logoSha,
        size: parsedLogo.buffer.length
      });
    }

    const attachmentsIndexBuffer = Buffer.from(JSON.stringify({ attachments: attachmentsList }, null, 2), 'utf8');
    innerEntries.push({ name: 'attachments/attachments-index.json', data: attachmentsIndexBuffer, compress: true });
    filesManifest['attachments/attachments-index.json'] = {
      sha256: sha256Buffer(attachmentsIndexBuffer),
      size: attachmentsIndexBuffer.length
    };

    const backupId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    const createdAt = new Date().toISOString();
    const machineId = licenseMod?.getMachineId ? licenseMod.getMachineId() : '';
    // H1: المنقّح للمشاركة — بصمة الجهاز سر جهاز، لا تخرج في بيانه.
    const sourceMachineIdHash = sanitizedArchive ? '' : (machineId ? sha256String(machineId) : '');
    const sourceMachineIdHashes = sanitizedArchive ? [] : machineCandidateIds(licenseMod).map((id) => sha256String(id));

    const fullManifest = {
      format: ARCHIVE_FORMAT,
      formatVersion: ARCHIVE_FORMAT_VERSION,
      backupId,
      createdAt,
      reason,
      isAuto: !!isAuto,
      appVersion,
      schemaVersion: sourceStats.schemaVersion,
      companyName: sanitizedArchive && dbMod.redactSanitizedAuditDetails
        ? dbMod.redactSanitizedAuditDetails(sourceStats.companyName || '')
        : (sourceStats.companyName || ''),
      encrypted: !!password,
      // D3: الوضع مسمّى في البيان نفسه، لا يُستنتج من اسم الملف.
      exportMode,
      exportModeLabel: sanitizedArchive ? 'نسخة منقّحة للمشاركة (منزوعة التكلفة والأسرار)' : (password ? 'نسخة كاملة مشفرة تشمل كل شيء' : 'نسخة كاملة تشمل كل شيء (غير مشفرة)'),
      includesSecrets: !sanitizedArchive,
      includesCosts: !sanitizedArchive,
      sourceMachineIdHash,
      sourceMachineIdHashes,
      licenseDecision: LICENSE_DECISION,
      integrityVerified: true,
      foreignKeysVerified: true,
      tableCounts: sourceStats.tableCounts,
      financialSummary: sanitizedArchive
        ? { ...sourceStats.financialSummary, totalStockReceiptsValue: null, stockReceiptsValueNote: 'منزوع في النسخة المنقّحة' }
        : sourceStats.financialSummary,
      ...(sanitizedDropped ? { sanitizedDropped } : {}),
      hasLogo: sourceStats.hasLogo,
      attachments: attachmentsList,
      files: filesManifest,
      complete: true
    };

    let outerEntries;
    let encPath = '';
    if (password && String(password).length > 0) {
      onProgress({ step: 'encrypt', progress: 72, message: 'جارٍ تشفير الحزمة بمعيار AES-256-GCM...' });
      const innerManifestBuf = Buffer.from(JSON.stringify(fullManifest, null, 2), 'utf8');
      const innerZipPath = path.join(stageDir, 'payload-inner.zip');
      await zipUtil.writeZipFileStreaming(innerZipPath, [
        { name: 'manifest.json', data: innerManifestBuf, compress: true },
        ...innerEntries
      ], { tmpDir: stageDir });
      encPath = path.join(stageDir, 'payload.enc');
      const meta = encryptFileStream(innerZipPath, encPath, password);
      try { fs.unlinkSync(innerZipPath); } catch { /* ignore */ }

      const outerManifest = {
        format: ARCHIVE_FORMAT,
        formatVersion: ARCHIVE_FORMAT_VERSION,
        backupId,
        createdAt,
        reason,
        isAuto: !!isAuto,
        appVersion,
        schemaVersion: sourceStats.schemaVersion,
        encrypted: true,
        exportMode,
        exportModeLabel: sanitizedArchive ? 'نسخة منقّحة للمشاركة (منزوعة التكلفة والأسرار)' : (password ? 'نسخة كاملة مشفرة تشمل كل شيء' : 'نسخة كاملة تشمل كل شيء (غير مشفرة)'),
        includesSecrets: !sanitizedArchive,
        includesCosts: !sanitizedArchive,
        encryption: meta,
        sourceMachineIdHash,
      sourceMachineIdHashes,
        licenseDecision: LICENSE_DECISION,
        complete: true
      };
      outerEntries = [
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(outerManifest, null, 2), 'utf8'), compress: true },
        { name: MANIFEST_DIGEST_ENTRY, data: Buffer.from(manifestDigestOf(outerManifest) + '\n', 'utf8'), compress: true },
        { name: 'payload.enc', filePath: encPath, compress: false }
      ];
    } else {
      outerEntries = [
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(fullManifest, null, 2), 'utf8'), compress: true },
        { name: MANIFEST_DIGEST_ENTRY, data: Buffer.from(manifestDigestOf(fullManifest) + '\n', 'utf8'), compress: true },
        ...innerEntries
      ];
    }

    onProgress({ step: 'write_zip', progress: 85, message: 'جارٍ كتابة الأرشيف والتحقق من بصماته...' });
    await zipUtil.writeZipFileStreaming(tmpArchivePath, outerEntries, { tmpDir: stageDir });
    if (encPath && fs.existsSync(encPath)) { try { fs.unlinkSync(encPath); } catch { /* ignore */ } }
    // AG-P1-ص12: الحاجز على مستوى الملف داخل writeZipFile، وهنا الـrename الذري ثم الحاجز على المجلد
    // حتى لا يضيع الاسم نفسه بعد الانقطاع.
    fs.renameSync(tmpArchivePath, destFilePath);
    fsyncDirOf(destFilePath);
    fsyncPath(destFilePath);

    onProgress({ step: 'verify_archive', progress: 94, message: 'جارٍ التحقق النهائي من ملف النسخة الاحتياطية...' });
    const verification = await verifyBackupArchiveFile(ctx, destFilePath, password, archiveAllowanceCeiling(true));
    if (!verification.ok) {
      try { fs.unlinkSync(destFilePath); } catch { /* ignore */ }
      const vMsg = String(verification.error || '');
      // AG-P1-س2: مشكلة حجم ليست تلفاً — الرسالة تقول الحقيقة للمحل.
      if (/يتجاوز الحد|حجم الأرشيف المفكوك|CAP/i.test(vMsg)) {
        throw new Error('المساحة الحرة على القرص مش كافية لاستيعاب النسخة مفكوكة. فضّي مساحة ثم أعد المحاولة — البيانات لم تُمس.');
      }
      throw new Error(`فشل التحقق بعد التصدير: ${vMsg}`);
    }
    // AG-P1-س2: التسجيل بعد نجاح التحقق فقط — لا قيد في السجل لأرشيف اتحذف.
    rememberOwnArchive(ctx.userDataDir, destFilePath);

    const fileStat = fs.statSync(destFilePath);
    onProgress({ step: 'done', progress: 100, message: '✓ نجح التصدير: اتعملت النسخة الاحتياطية واتحقق منها' });

    // tip25: التحذيرات تُكتب في سجل النسخة نفسها (ملف صغير جنبها) — النسخة التلقائية بتمشي على
    // نفس الدالة وما فيش حد يقرأ نتيجتها، فالمحل عمره ما كان هيعرف إن رابطاً اتفضّى فيها.
    const noteWarnings = dbMod.restoreLinkWarnings(repLinkReport);
    const unmeasuredNote = relationsUnmeasuredWarning(sourceStats);
    if (unmeasuredNote) noteWarnings.push(unmeasuredNote);
    const notePath = `${destFilePath}.notes.json`;
    try {
      if (noteWarnings.length > 0) {
        fs.writeFileSync(notePath, JSON.stringify({ createdAt, warnings: noteWarnings }, null, 2), 'utf8');
      } else if (fs.existsSync(notePath)) {
        fs.unlinkSync(notePath);
      }
    } catch { /* الملاحظة ليست شرطاً لنجاح النسخة */ }

    return {
      success: true,
      filePath: destFilePath,
      fileSize: fileStat.size,
      // هل النسخة مشفّرة؟ المتصل يحتاج أن يعرف ليقول للمحل ماذا يحتاج لفتحها.
      encrypted: !!(password && String(password).length),
      // ما فُضّي في اللقطة: يُقال للمحل مع نتيجة النسخ، مش يُسكت عنه
      warnings: (sanitizedDropped
        ? [`النسخة المنقّحة أسقطت ${sanitizedDropped.unknownCount} حقلًا مجهولًا/مستقبليًا (${sanitizedDropped.unknownNames.slice(0, 12).join('، ')}${sanitizedDropped.unknownNames.length > 12 ? '…' : ''}) — أسماء فقط بلا قيم، والنسخة الكاملة تحتفظ بها حرفيًا.`]
        : [])
        .concat(dbMod.restoreLinkWarnings(repLinkReport))
        .concat(relationsUnmeasuredWarning(sourceStats) ? [relationsUnmeasuredWarning(sourceStats)] : [])
        .concat(orphanRowsWarning(sourceStats) ? [orphanRowsWarning(sourceStats)] : []),
      manifest: fullManifest
    };
  } catch (err) {
    try { if (fs.existsSync(tmpArchivePath)) fs.unlinkSync(tmpArchivePath); } catch { /* ignore */ }
    throw new Error(formatFsError(err));
  } finally {
    if (stageDir) safeRmDir(stageDir);
    // AG-P2-M07: بالفك بالرمز اللي رجع من الأخذ — لا فك لِقفل حد تاني.
    if (lockToken) releaseLock(lockToken);
  }
}

/**
 * قراءة وفك الأرشيف واستخراج محتوياته إلى مجلد مؤقت آمن مع التحقق الكامل من البصمات
 */
function extractAndDecodeArchiveEntries(archiveBuffer, password, allowanceBytes = 0, trustSizeField = false) {
  let outerMap;
  try {
    // AG-P1-س2: القارئ الافتراضي يبقى عند 512 ميجابايت. السقف المرفوع يُمرّره المستدعي فقط،
    // وهو رقم يعرفه البرنامج من سجلّه هو (حجم وبصمة ملف كتبه)، لا من بيان الأرشيف.
    outerMap = zipUtil.readOwnArchive(archiveBuffer, { format: ARCHIVE_FORMAT, allowanceBytes, trustSizeField });
  } catch (e) {
    // AG-P1-س2: جملة الحدود وجملة ZIP64 تُقالان كما هما، لا ملفوفتين في «تالف أو ليس أرشيفاً قياسياً».
    const msg = e && typeof e.message === 'string' ? e.message : '';
    if (e && e.code === 'ZIP64') return { ok: false, error: msg };
    const plain = /يتجاوز الحد المسموح به|غير سليم — أحد ملفاته/.test(msg);
    // AG-P1-س2: تمييز بلوغ السقف عن التلف، ليمكن سؤال المحل بدل الرفض الصامت.
    return { ok: false, capHit: /يتجاوز الحد المسموح به/.test(msg), error: plain ? msg : `ملف النسخة تالف أو ليس أرشيفاً قياسياً (${msg})` };
  }

  const outerManifestBuf = outerMap.get('manifest.json');
  if (!outerManifestBuf) {
    return { ok: false, error: 'ملف manifest.json غير موجود داخل النسخة الاحتياطية' };
  }

  let outerManifest;
  try {
    outerManifest = JSON.parse(outerManifestBuf.toString('utf8'));
  } catch {
    return { ok: false, error: 'بيانات manifest.json غير صالحة' };
  }

  if (outerManifest.format !== ARCHIVE_FORMAT || outerManifest.complete !== true) {
    return { ok: false, error: 'النسخة الاحتياطية غير مكتملة أو صيغتها غير معتمدة' };
  }
  const digestCheck = verifyManifestDigest(outerMap, outerManifest);
  if (!digestCheck.ok) {
    return { ok: false, error: 'بيان النسخة الاحتياطية اتغيّر بعد كتابتها (بصمة البيان مش مطابقة) — النسخة مرفوضة.' };
  }
  // أرشيف بلا manifest.sha256 = بيان مفتوح للتعديل (حكم 21:00): ما بيديش صف ترخيص خالص.
  if (digestCheck.legacy) outerManifest.noManifestDigest = true;

  if (outerManifest.encrypted) {
    const encBuf = outerMap.get('payload.enc');
    if (!encBuf) {
      return { ok: false, error: 'النسخة المشفرة تفتقد الحزمة الداخلية payload.enc' };
    }
    if (!password || !String(password).length) {
      return {
        ok: false,
        needsPassword: true,
        encrypted: true,
        outerManifest,
        error: 'هذه النسخة مشفرة — أدخل كلمة المرور لفتحها'
      };
    }
    let plainInnerZip;
    try {
      plainInnerZip = decryptPayloadBuffer(encBuf, outerManifest.encryption, password);
    } catch (e) {
      // AG-P1-س2: التصنيف بالدليل (code) لا بنص الرسالة — الرسالة المشتركة تحمل كلمة «تالفة»
      // فكانت كلمة السر الغلط تُصنَّف تلاعباً.
      const m = e && typeof e.message === 'string' ? e.message : '';
      if (e && e.code === 'TAMPERED') {
        return { ok: false, encrypted: true, outerManifest, error: m };
      }
      return {
        ok: false,
        wrongPassword: true,
        encrypted: true,
        outerManifest,
        error: m
      };
    }

    let innerMap;
    try {
      innerMap = zipUtil.readOwnArchive(plainInnerZip, { format: ARCHIVE_FORMAT, allowanceBytes, trustSizeField });
    } catch (e) {
      // AG-P1-س2 (ب): ZIP64 يُقال باسمه على هذا المسار أيضاً.
      if (e && e.code === 'ZIP64') return { ok: false, encrypted: true, outerManifest, error: e.message };
      return { ok: false, error: `الحزمة الداخلية بعد فك التشفير تالفة (${e.message})` };
    }
    const innerManifestBuf = innerMap.get('manifest.json');
    if (!innerManifestBuf) {
      return { ok: false, error: 'ملف manifest الداخلي مفقود' };
    }
    const innerManifest = JSON.parse(innerManifestBuf.toString('utf8'));
    if (innerManifest.complete !== true) {
      return { ok: false, error: 'النسخة الداخلية غير مكتملة' };
    }
    if (outerManifest.noManifestDigest) innerManifest.noManifestDigest = true;
    return { ok: true, encrypted: true, manifest: innerManifest, entries: innerMap };
  }

  return { ok: true, encrypted: false, manifest: outerManifest, entries: outerMap };
}

/**
 * AG-P1-س2 (الذاكرة): مثل extractAndDecodeArchiveEntries، لكن مدخل قاعدة البيانات يُفكّ إلى ملف
 * على القرص بالتدفق بدل أن يصير Buffer في الذاكرة. بقية المدخلات (البيان والتفضيلات) تُفكّ كالمعتاد.
 * الأرشيف المشفّر يبقى على المسار القديم في هذا الكوميت: حزمته الداخلية تُفكّ كاملة.
 */
async function extractAndDecodeArchiveEntriesStreamingDb(archiveBuffer, password, allowanceBytes, streamDbPath, trustSizeField = false) {
  let res;
  const workDir0 = path.dirname(streamDbPath);
  const encStreamPath = path.join(workDir0, 'payload-stream-' + process.pid + '-' + Date.now() + '.enc');
  try {
    if (typeof archiveBuffer === 'string') {
      // M16: الأرشيف نفسه لا يُحمَّل كله — قاعدة البيانات والحزمة المشفرة تُفكّان متدفقتين لملفين.
      const streamed = await zipUtil.readOwnArchiveStreamedEntriesFromFile(
        archiveBuffer,
        { format: ARCHIVE_FORMAT, allowanceBytes, trustSizeField, tmpDir: workDir0 },
        { 'database/agri-plus.db': streamDbPath, 'payload.enc': encStreamPath }
      );
      res = { entries: streamed.entries, streamed: streamed.streamed['database/agri-plus.db'] || null, streamedEncPath: streamed.streamed['payload.enc'] ? encStreamPath : '' };
    } else {
      res = await zipUtil.readOwnArchiveStreamedEntry(
        archiveBuffer,
        { format: ARCHIVE_FORMAT, allowanceBytes, trustSizeField },
        'database/agri-plus.db',
        streamDbPath
      );
    }
  } catch (e) {
    const msg = e && typeof e.message === 'string' ? e.message : '';
    // AG-P1-س2 (ب): ZIP64 يُقال باسمه، لا ملفوفاً في «تالف أو ليس أرشيفاً قياسياً».
    if (e && e.code === 'ZIP64') return { ok: false, error: msg };
    const plain = /يتجاوز الحد المسموح به|غير سليم — أحد ملفاته/.test(msg);
    return { ok: false, capHit: /يتجاوز الحد المسموح به/.test(msg), error: plain ? msg : `ملف النسخة تالف أو ليس أرشيفاً قياسياً (${msg})` };
  }
  const outerMap = res.entries;
  const outerManifestBuf = outerMap.get('manifest.json');
  if (!outerManifestBuf) return { ok: false, error: 'ملف manifest.json غير موجود داخل النسخة الاحتياطية' };
  let outerManifest;
  try {
    outerManifest = JSON.parse(outerManifestBuf.toString('utf8'));
  } catch {
    return { ok: false, error: 'بيانات manifest.json غير صالحة' };
  }
  if (outerManifest.format !== ARCHIVE_FORMAT || outerManifest.complete !== true) {
    return { ok: false, error: 'النسخة الاحتياطية غير مكتملة أو صيغتها غير معتمدة' };
  }
  const digestCheck = verifyManifestDigest(outerMap, outerManifest);
  if (!digestCheck.ok) {
    return { ok: false, error: 'بيان النسخة الاحتياطية اتغيّر بعد كتابتها (بصمة البيان مش مطابقة) — النسخة مرفوضة.' };
  }
  if (digestCheck.legacy) outerManifest.noManifestDigest = true;
  if (outerManifest.encrypted) {
    const encBuf = outerMap.get('payload.enc');
    if (!encBuf && !res.streamedEncPath) return { ok: false, error: 'النسخة المشفرة تفتقد الحزمة الداخلية payload.enc' };
    if (!password || !String(password).length) {
      if (res.streamedEncPath) { try { fs.unlinkSync(res.streamedEncPath); } catch { /* ignore */ } }
      return { ok: false, needsPassword: true, encrypted: true, outerManifest, error: 'هذه النسخة مشفرة — أدخل كلمة المرور لفتحها' };
    }
    const budget = allowanceBytes > 0 ? allowanceBytes : archiveAllowanceCeiling(true);
    const workDir = path.dirname(streamDbPath);
    const encPath = res.streamedEncPath || path.join(workDir, 'payload-' + process.pid + '-' + Date.now() + '.enc');
    const innerZipPath = path.join(workDir, 'inner-' + process.pid + '-' + Date.now() + '.zip');
    try {
      if (!res.streamedEncPath) fs.writeFileSync(encPath, encBuf);
      try {
        decryptFileToFile(encPath, innerZipPath, outerManifest.encryption, password);
      } catch (e) {
        // AG-P1-س2 (أ): التصنيف بالصنف (`e.code`) لا بنص الرسالة. الجملة الصادقة نفسها تحمل
        // «كلمة المرور»، فكان فحص النص يستبدلها بـ«كلمة المرور غير صحيحة» حتى حين يكون الملف
        // هو المشكلة. وAES-GCM لا يفرّق بين كلمة سر غلط ووسم مقلوب، فالجملة المزدوجة تصل المحل كما هي.
        const code = e && typeof e.code === 'string' ? e.code : '';
        const m = e && typeof e.message === 'string' ? e.message : '';
        if (code === 'BAD_PASSWORD') {
          return { ok: false, wrongPassword: true, encrypted: true, outerManifest, error: PASSWORD_OR_TAMPER_MESSAGE };
        }
        if (code === 'TAMPERED') return { ok: false, encrypted: true, outerManifest, error: m };
        if (code === 'MEMORY') return { ok: false, encrypted: true, outerManifest, error: MEMORY_MESSAGE };
        if (code === 'DISK_FULL' || code === 'PERM' || code === 'MISSING' || code === 'READONLY') {
          return { ok: false, encrypted: true, outerManifest, error: m };
        }
        return { ok: false, encrypted: true, outerManifest, error: `الحزمة الداخلية بعد فك التشفير تالفة (${m})` };
      }
      let innerDir;
      try {
        innerDir = zipUtil.parseZipDirectoryFromFile(innerZipPath);
      } catch (e) {
        const im = String((e && e.message) || '');
        if ((e && e.code === 'ZIP64') || /ZIP64/.test(im)) return { ok: false, encrypted: true, outerManifest, error: im };
        if (/يتجاوز الحد|حجم الأرشيف المفكوك|CAP/i.test(im)) {
          return { ok: false, encrypted: true, outerManifest, error: 'المساحة الحرة على القرص مش كافية لاستيعاب النسخة مفكوكة. فضّي مساحة ثم أعد المحاولة — البيانات لم تُمس.' };
        }
        return { ok: false, encrypted: true, outerManifest, error: `الحزمة الداخلية بعد فك التشفير تالفة (${im})` };
      }
      const innerEntries = new Map();
      let streamedDb = null;
      // Cumulative budget across ALL copies: outer entries + payload.enc + decrypted inner zip + inner entries.
      let outerUsed = 0; for (const v of outerMap.values()) outerUsed += v.length;
      try { outerUsed += fs.statSync(encPath).size + fs.statSync(innerZipPath).size; } catch { /* sizes counted below */ }
      let innerUsed = outerUsed;
      let innerMemoryUsed = 0;
      try {
        if (innerDir.totalUncompressed > budget && !trustSizeField) throw new Error('حجم الأرشيف المفكوك يتجاوز الحد المسموح به');
        for (const entry of innerDir.entries) {
          const remaining = budget - innerUsed;
          if (remaining <= 0) throw new Error('حجم الأرشيف المفكوك يتجاوز الحد المسموح به');
          if (entry.safeName === 'database/agri-plus.db') {
            streamedDb = await zipUtil.inflateEntryToFileFromFile(innerZipPath, entry, streamDbPath, remaining, { trustSizeField });
            innerUsed += streamedDb.size;
            continue;
          }
          if (entry.uncompSize > 64 * 1024 * 1024) throw new Error('مدخل داخل الأرشيف أكبر من حد الذاكرة المسموح لغير قاعدة البيانات: ' + entry.safeName);
          if (innerMemoryUsed + entry.uncompSize > 128 * 1024 * 1024) throw new Error('حجم الأرشيف المفكوك يتجاوز الحد المسموح به (مداخل ذاكرة تراكمية)');
          const tmpPath = path.join(workDir, 'entry-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2));
          try {
            const r = await zipUtil.inflateEntryToFileFromFile(innerZipPath, entry, tmpPath, Math.min(remaining, 64 * 1024 * 1024), { trustSizeField });
            innerUsed += r.size; innerMemoryUsed += r.size;
            innerEntries.set(entry.safeName, fs.readFileSync(tmpPath));
          } finally {
            try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
          }
        }
      } catch (e) {
        return { ok: false, encrypted: true, outerManifest, error: `تعذّر فك محتويات الحزمة الداخلية (${e && e.message})` };
      }
      const innerManifestBuf = innerEntries.get('manifest.json');
      if (!innerManifestBuf) return { ok: false, error: 'ملف manifest الداخلي مفقود' };
      let innerManifest;
      try {
        innerManifest = JSON.parse(innerManifestBuf.toString('utf8'));
      } catch {
        return { ok: false, error: 'بيانات manifest الداخلي غير صالحة' };
      }
      if (innerManifest.complete !== true) return { ok: false, error: 'النسخة الداخلية غير مكتملة' };
      // العلامة لازم توصل للـmanifest اللي بيرجع فعلاً: للمشفّر ده الـinner، ولو ضاعت
      // archiveMayGiveLicence بيفضل true والدمج بيمشي على أرشيف بيانه مفتوح للتعديل.
      if (outerManifest.noManifestDigest) innerManifest.noManifestDigest = true;
      return { ok: true, encrypted: true, manifest: innerManifest, entries: innerEntries, streamedDb };
    } finally {
      try { fs.unlinkSync(encPath); } catch { /* ignore */ }
      try { fs.unlinkSync(innerZipPath); } catch { /* ignore */ }
    }
  }
  return { ok: true, encrypted: false, manifest: outerManifest, entries: outerMap, streamedDb: res.streamed };
}

/**
 * تحقق سريع وشامل من سلامة أرشيف على القرص (ZIP + SHA-256 + قاعدة SQLite)
 */
async function verifyBackupArchiveFile(ctx, filePath, password = '', allowanceOverride = 0) {
  const { dbMod } = ctx;
  let stageDir = '';
  try {
    if (!fs.existsSync(filePath)) return { ok: false, error: 'ملف النسخة غير موجود' };
    const archiveBuffer = null; // M16: يُفكّ من ملفه متدفقاً، لا يُحمَّل كله
    // AG-P1-س2: أرشيف أنشأناه الآن لم يُسجَّل بعد في السجل (التسجيل بعد النجاح فقط)، فقدرته
    // تُمرَّر صراحةً — وإلا رجع للسقف الافتراضي ورفض نسخته هو.
    const allowance = allowanceOverride > 0 ? allowanceOverride : (trustedAllowanceForFile(ctx.userDataDir, filePath, null) || archiveAllowanceCeiling(true));
    // AG-P1-س2: التحقق بعد التصدير متدفق. كان يفكّ قاعدة البيانات في الذاكرة للتحقق منها،
    // فقاعدة 900 م.ب كانت تُقتل بـexit 137 عند verify_archive 94% رغم أن الأرشيف 2 م.ب.
    stageDir = createStageDir('agriplus-verify-');
    const stagedDbPath = path.join(stageDir, 'verify.db');
    const decoded = await extractAndDecodeArchiveEntriesStreamingDb(filePath, password, allowance, stagedDbPath, allowance > 0);
    if (!decoded.ok) return { ok: false, error: decoded.error, needsPassword: decoded.needsPassword };

    const { manifest, entries } = decoded;
    for (const [entryName, meta] of Object.entries(manifest.files || {})) {
      if (entryName === 'database/agri-plus.db' && decoded.streamedDb) {
        if (decoded.streamedDb.size !== meta.size || decoded.streamedDb.sha256 !== meta.sha256) {
          return { ok: false, error: `فشل تطابق البصمة للملف ${entryName}` };
        }
        continue;
      }
      const buf = entries.get(entryName);
      if (!buf) return { ok: false, error: `الملف ${entryName} مفقود من الأرشيف` };
      if (buf.length !== meta.size || sha256Buffer(buf) !== meta.sha256) {
        return { ok: false, error: `فشل تطابق البصمة للملف ${entryName}` };
      }
    }

    if (!decoded.streamedDb || decoded.streamedDb.size === 0) return { ok: false, error: 'قاعدة البيانات مفقودة من الأرشيف' };

    const testDb = new dbMod.Database(stagedDbPath, { readonly: true });
    let stats;
    let previewDocWarning = null;
    try {
      stats = dbMod.inspectDatabaseIntegrityAndStats(testDb);
      // ١١ ديسمبر (القارئ D): التحذيرات كانت بتطلع **بعد** الاستعادة بس، في حوار بيختفي.
      // المحل لازم يشوفها في شاشة المعاينة قبل ما يدوس «استعادة». نفس الدالة، على قاعدة الفحص.
      try { previewDocWarning = dbMod.unknownDocumentValuesWarning ? dbMod.unknownDocumentValuesWarning(stats, testDb) : null; } catch { previewDocWarning = null; }
    } finally {
      testDb.close();
    }
    if (!stats.integrityOk || relationsBlocker(stats)) {
      return { ok: false, error: `قاعدة البيانات داخل النسخة غير سليمة (${stats.integrityMessage})` };
    }
    const mismatches = compareSummaryStats(manifest, stats);
    if (mismatches.length > 0) {
      return { ok: false, error: `عدم تطابق الإحصائيات: ${mismatches.join(' | ')}` };
    }
    // tip30-علاقات (٣): نفس التحذير اللي بيطلع مع الإنشاء لازم يوصل مع التحقق — الأرشيف
    // اللي فيه مستند ما اتقريش يتحقق «سليم» ويسكت عنه، واللي بيفتحه بعدين ما يعرفش.
    const verifyWarnings = [];
    const verifyUnmeasured = relationsUnmeasuredWarning(stats) || orphanRowsWarning(stats);
    if (verifyUnmeasured) verifyWarnings.push(verifyUnmeasured);
    if (previewDocWarning) verifyWarnings.push(previewDocWarning);
    return { ok: true, manifest, stats, warnings: verifyWarnings };
  } catch (err) {
    return { ok: false, error: err?.message || 'فشل التحقق من الملف' };
  } finally {
    safeRmDir(stageDir);
  }
}

/**
 * AG-P1-ص2: قراءة نسخة .agpbackup من شاشة الاستعادة بلا فتح القاعدة الحيّة.
 * تُرجع قاعدة النسخة كبايتات ليفحصها صاحب قاعدة البيانات، وتقول إن كانت محمية بكلمة مرور.
 */
async function extractArchiveDatabaseForInspection(filePath, password = '', userDataDir = '') {
  if (!fileHeadLooksLikeZip(filePath)) return { ok: false, error: 'هذا الملف ليس نسخة أجري بلس' };
  const inspectAllowance = archiveAllowanceCeiling(true);
  const stageDir = createStageDir('agriplus-inspect-db-');
  const streamedDbPath = path.join(stageDir, 'inspect.db');
  const decoded = await extractAndDecodeArchiveEntriesStreamingDb(filePath, password, inspectAllowance, streamedDbPath, trustedAllowanceForFile(userDataDir, filePath, null) > 0);
  if (!decoded.ok) { safeRmDir(stageDir); }
  decoded._stageDir = stageDir; decoded._streamedDbPath = streamedDbPath;
  if (!decoded.ok) {
    return {
      ok: false,
      needsPassword: !!decoded.needsPassword,
      wrongPassword: !!decoded.wrongPassword,
      encrypted: !!decoded.encrypted,
      createdAt: decoded.outerManifest?.createdAt || null,
      error: decoded.error
    };
  }
  if (!decoded.streamedDb) {
    safeRmDir(decoded._stageDir);
    return { ok: false, encrypted: !!decoded.encrypted, createdAt: decoded.manifest?.createdAt || null, error: 'قاعدة البيانات مفقودة من هذه النسخة' };
  }
  return {
    ok: true,
    encrypted: !!decoded.encrypted,
    createdAt: decoded.manifest?.createdAt || null,
    appVersion: decoded.manifest?.appVersion || '',
    tableCounts: decoded.manifest?.tableCounts || null,
    dbPath: decoded._streamedDbPath,
    stageDir: decoded._stageDir,
    cleanup: () => safeRmDir(decoded._stageDir)
  };
}

/**
 * PC-032(ب): سقف حجم **ملف الاستعادة** — بيتبع المساحة المتاحة على الجهاز فعلاً،
 * بحد أدنى ٥١٢ ميجا (توافق مع السلوك القديم) وبسقف معقول ضد بيان كاذب.
 * `AGRI_DISK_FREE_OVERRIDE` بيُستخدم في القياس عشان نتحقق من السقف على جهاز بمساحة معلنة.
 */
function restoreInputCeiling() {
  const ABSURD = 100 * 1024 * 1024 * 1024;
  const FLOOR = 512 * 1024 * 1024;
  let free = 0;
  try {
    const forced = diskFreeOverride();
    if (forced > 0) free = forced;
    else {
      const st = fs.statfsSync(os.tmpdir());
      free = Number(st.bavail) * Number(st.bsize);
    }
  } catch { free = 0; }
  if (!(free > 0)) return FLOOR;
  return Math.min(ABSURD, Math.max(FLOOR, Math.floor(free * 0.9)));
}

function validateBackupInputFilePath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    return { ok: false, error: 'مسار الملف غير صالح' };
  }
  const normalized = path.resolve(filePath);
  const ext = path.extname(normalized).toLowerCase();
  if (ext !== '.agpbackup' && ext !== '.json') {
    return { ok: false, error: 'صيغة الملف غير مدعومة (يُسمح فقط بملفات .agpbackup أو .json)' };
  }
  if (!fs.existsSync(normalized)) {
    return { ok: false, error: 'الملف المحدد غير موجود' };
  }
  let stat;
  try {
    stat = fs.lstatSync(normalized);
  } catch {
    return { ok: false, error: 'تعذّر قراءة بيانات الملف' };
  }
  if (!stat.isFile()) {
    return { ok: false, error: 'المسار المحدد ليس ملفاً صالحاً' };
  }
  // PC-032 (قرار ١٤ ديسمبر): سقف ٥١٢ ميجا ثابت كان بيرفض **استعادة** نسخة محل كبير
  // (٥١٣ ميجا ⇒ «حجم الملف يتجاوز الحد»). رفض الاستعادة = بيانات المحل محبوسة في ملف.
  // السقف بقى نفس سقف المحرّك: مساحة القرص المتاحة (بهامش ١٠٪) وبحد أقصى معقول —
  // والفحص الحقيقي للحجم والذاكرة بيحصل جوه مسار القراءة نفسه.
  // PC-032(ب) تصحيح ١٤ ديسمبر: `archiveAllowanceCeiling(false)` بترجع
  // min(DEFAULT_MAX_UNCOMPRESSED_TOTAL = ٥١٢ ميجا, 0.9 × المساحة) — يعني الثابت هو الحاكم دايماً.
  // مسار **الاستعادة** بقى ليه سقفه الخاص المبني على المساحة فعلاً (بحد أقصى معقول)،
  // ومسار التصدير العادي ما اتغيّرش.
  const fileCeiling = restoreInputCeiling();
  if (stat.size > fileCeiling) {
    const gb = (fileCeiling / (1024 * 1024 * 1024)).toFixed(1);
    return { ok: false, error: `حجم الملف أكبر من المتاح على الجهاز (الحد الحالي ${gb} جيجابايت) — فرّغ مساحة أو استخدم جهازاً به مساحة أكبر.` };
  }
  return { ok: true, normalizedPath: normalized, stat };
}

/**
 * AG-P2-M12: نسخ الأمان بتاعة البرنامج بتتكتب مشفّرة بمفتاح الجهاز المحلي. أي فحص أو استعادة
 * لملف جوه userData/safety-backups بياخد المفتاح من نفسه — المحل مش مطالب يكتب كلمة مرور
 * لنسخة هو نفسه ما كتبهاش، والنسخة تفضل مشفّرة على القرص.
 */
function resolveArchivePassword(ctx, filePath, password) {
  if (password && String(password).length > 0) return password;
  try {
    const userDataDir = ctx && ctx.userDataDir ? ctx.userDataDir : '';
    if (userDataDir && isOwnSafetyBackupFile(userDataDir, filePath)) {
      const key = readSafetyKey(userDataDir);
      if (key) return key;
    }
  } catch { /* لا مفتاح — الملف هيرجع «مشفّر ويحتاج كلمة مرور» */ }
  return password || '';
}

/**
 * فحص ومعاينة ملف نسخة احتياطية (.agpbackup أو .json قديم) في بيئة staging معزولة
 * دون أي مساس بقاعدة البيانات الحية.
 */
// M03 (1.7.52): نفس الجهاز = أي بصمة مرشّحة محسوبة من هذا الجهاز الآن (عتاد/هوية قديمة/نظام)،
// لا الأساسية وحدها. نسخة بهوية قديمة بعد ظهور العتاد لا تُعامل جهازاً آخر.
function machineCandidateIds(licenseMod) {
  const ids = [];
  try {
    if (licenseMod && typeof licenseMod.machineIdCandidates === 'function') {
      for (const c of licenseMod.machineIdCandidates() || []) { const id = String((c && c.id) || c || '').trim(); if (id && !ids.includes(id)) ids.push(id); }
    }
  } catch { /* مرشّحون غير متاحين: الأساسية وحدها */ }
  try { const primary = licenseMod && licenseMod.getMachineId ? String(licenseMod.getMachineId() || '').trim() : ''; if (primary && !ids.includes(primary)) ids.unshift(primary); } catch { /* ignore */ }
  return ids;
}
function sourceHashMatchesAnyCandidate(licenseMod, sourceHash, manifest) {
  const hashes = new Set();
  if (sourceHash) hashes.add(String(sourceHash));
  if (manifest && Array.isArray(manifest.sourceMachineIdHashes)) for (const h of manifest.sourceMachineIdHashes) if (h) hashes.add(String(h));
  if (!hashes.size) return false;
  return machineCandidateIds(licenseMod).some((id) => hashes.has(sha256String(id)));
}
function anchorCorroboratesAnyCandidate(licenseMod) {
  return machineCandidateIds(licenseMod).some((id) => anchorCorroboratesCurrentMachine(id));
}
/** التفعيل الحالي الحاضر بالتعريف الواحد في license.cjs؛ غيابه = شكل الصف فقط. */
function currentActivationPresentOf(licenseMod, row) {
  if (!row) return false;
  try {
    if (licenseMod && typeof licenseMod.isCurrentActivationPresent === 'function') return licenseMod.isCurrentActivationPresent(row);
  } catch { return false; }
  return rowLooksCurrentlyActivated(row);
}
function verifyCodeForAnyCandidate(licenseMod, code) {
  if (!code || !licenseMod) return false;
  try {
    if (typeof licenseMod.verifyLicenseCodeForDevice === 'function') return licenseMod.verifyLicenseCodeForDevice(code).valid === true;
  } catch { return false; }
  return machineCandidateIds(licenseMod).some((id) => {
    try { return licenseMod.verifyLicenseCode(code, id).valid === true; } catch { return false; }
  });
}
/** مرساة الجهاز تؤكد البصمة الحالية؟ نفس حكم الاستعادة — المعاينة ما توعدش بغيره (A6). */
function anchorCorroboratesCurrentMachine(currentMachineId) {
  try {
    const sharedMod = require('./sharedStateDir.cjs');
    let packaged = false;
    try { const el = require('electron'); packaged = !!(el && el.app && el.app.isPackaged); } catch { packaged = false; }
    const dir = sharedMod.sharedStateDir({ packaged });
    if (!dir) return false;
    const anchor = require('./deviceAnchor.cjs').readAnchor(dir);
    const anchorId = String((anchor && anchor.machineId) || '').trim();
    return !!anchorId && anchorId === String(currentMachineId || '').trim();
  } catch { return false; }
}

async function inspectBackupArchive(ctx, filePath, password = '', ownArchiveConfirmed = false) {
  password = resolveArchivePassword(ctx, filePath, password);
  const { dbMod, licenseMod, userDataDir } = ctx;
  const pathCheck = validateBackupInputFilePath(filePath);
  if (!pathCheck.ok) {
    return { success: false, error: pathCheck.error };
  }
  filePath = pathCheck.normalizedPath;
  const stat = pathCheck.stat;
  // ص2: قاعدة حيّة تالفة كانت بترمي استثناء غير ملتقط («file is not a database») فتطلع للمحل
  // كخطأ برمجي. الفشل هنا **مش** عيب في النسخة الاحتياطية — النسخة ممكن تكون سليمة تماماً —
  // فالمحل لازم يعرف إن المشكلة في قاعدته الحالية وإن فيه طريق: نسخة الأمان أو نسخة قديمة.
  let currentDb;
  try {
    currentDb = dbMod.initDatabase();
  } catch (e) {
    const reason = e && e.message ? String(e.message) : '';
    return {
      success: false,
      corruptLiveDb: true,
      error: 'قاعدة بياناتك الحالية مش مقروءة (' + (/not a database|malformed/i.test(reason) ? 'الملف تالف' : 'خطأ في الفتح') + '). '
        + 'النسخة اللي بتختارها ممكن تكون سليمة — بس لازم نصلّح القاعدة الحالية الأول أو نرجّع نسخة أمان من نفس المجلد.'
    };
  }
  const currentStats = dbMod.inspectDatabaseIntegrityAndStats(currentDb);
  const stageDir = createStageDir('agriplus-inspect-');

  try {
    const ext = path.extname(filePath).toLowerCase();
    const looksLikeZip = fileHeadLooksLikeZip(filePath);
    if (!looksLikeZip && ext === '.json') {
      // Band A: معاينة JSON بالتدفق والترحيل — لا قراءة ملف كامل ولا JSON.parse كامل.
      // البصمة والتحقق والغائب/المجهول بنفس قواعد الاستيراد نفسه.
      const info = dbMod.inspectJsonFileStreaming(filePath);
      if (!info.success) return { success: false, error: info.error, tampered: !!info.tampered };
      const counts = {};
      for (const key of ['customers','representatives','products','invoices','collections','customerSettlements','returns',
        'stockReceipts','representativeReturns','payments','stockMovements','inventoryLayers','auditLogs',
        'openingInventoryDocs','openingInventoryAdjustments','expenses']) {
        counts[key] = info.counts[key] || 0;
      }
      const warnings = [
        info.digestVerified
          ? 'ملف JSON ببصمة محتوى متحققة — سيتم اختباره وعزله أولاً مع حفظ نسخة أمان تلقائية قبل الاستعادة.'
          : 'هذه نسخة بصيغة JSON قديمة — سيتم اختبارها وعزلها أولاً مع حفظ نسخة أمان تلقائية قبل الاستعادة.',
        ...(info.warnings || [])
      ];
      if (!info.validationOk && info.validationError) warnings.push(info.validationError);
      const currentTotalRecords = Object.values(currentStats.tableCounts).reduce((a, b) => a + b, 0);
      const backupTotalRecords = Object.values(counts).reduce((a, b) => a + b, 0);
      if (backupTotalRecords < currentTotalRecords) {
        warnings.push(`تحذير: عدد السجلات في النسخة (${backupTotalRecords}) أقل من البيانات الحالية (${currentTotalRecords}).`);
      }
      return {
        success: true,
        format: 'legacy-json',
        encrypted: false,
        filePath,
        fileSize: stat.size,
        backupId: `json-${stat.size}-${counts.invoices}`,
        createdAt: new Date(stat.mtimeMs).toISOString(),
        appVersion: 'إصدار سابق',
        schemaVersion: '1',
        companyName: info.companyName || '',
        hasLogo: !!info.logo,
        currentHasLogo: !!currentStats.hasLogo,
        settingsAbsent: !info.settingsPresent,
        dateReport: info.dateReport,
        attachmentsVerified: false,
        integrityVerified: !!info.digestVerified,
        sameMachine: false,
        licenseNotice: info.licenseNotice
          || 'الملف مفيهوش كود ترخيص: تفعيل الجهاز الحالي هيفضل زي ما هو بعد الاستعادة.',
        tableCounts: counts,
        financialSummary: {
          totalInvoicesSales: info.financial.invoicesTotal,
          totalCollections: info.financial.collectionsTotal,
          totalSettlements: info.financial.settlementsTotal || 0,
          totalReturns: info.financial.returnsTotal,
          totalProductsStock: info.financial.productsStock || 0,
          totalCustomersOpeningBalance: info.financial.customersOpeningBalance || 0,
          totalStockReceiptsValue: info.financial.stockReceiptsTotal || 0,
          totalPayments: info.financial.paymentsTotal
        },
        currentStats,
        warnings,
        uiPreferences: null
      };
    }

    // AG-P1-س2: السقف المرفوع لملف سجّلناه، أو لملف أكّد المحل أنه نسخته هو. العدّ هو الضمانة.
    const allowance = archiveAllowanceCeiling(true);
    // AG-P1-size: نفس ثقة مسار الاستعادة — «دي نسختي» من المحل، أو الأرشيف مسجّل في سجل البرنامج.
    // من غير كده التسامح مع حجم معلن غلط ما بيتفعّلش، والمعاينة ترفض نسخة المحل.
    const trustSizeField = !!ownArchiveConfirmed || trustedAllowanceForFile(userDataDir, filePath, null) > 0;
    // ١٢ ديسمبر (بند بيانات، مقاس): المعاينة كانت بتفكّ الأرشيف كله في الذاكرة، فتأكيد المحل
    // على نسخة كبيرة (530 ميجا) كان بيقتل العملية بـOOM (exit 137) — محل بيقفل البرنامج وهو
    // بيستعيد. القاعدة بقت تُفكّ **بالتدفق** لملف في مجلد العمل (زي مسار الاستعادة بالحرف)،
    // والباقي (البيان والتفضيلات والشعار) كيلوبايتات في الذاكرة.
    const inspectStreamedDbPath = path.join(stageDir, 'inspect-streamed-db.tmp');
    let decoded = await extractAndDecodeArchiveEntriesStreamingDb(filePath, password, allowance, inspectStreamedDbPath, trustSizeField);
    // وبعد تأكيد المحل إن دي نسخته: إعادة الفك بسقف الجهاز المرفوع (كان بيرجع فاشل تاني).
    if (!decoded.ok) {
      if (decoded.capHit) {
        return { success: false, capHit: true, error: 'حجم النسخة المفكوك أكبر من المساحة الحرة المتاحة على هذا الجهاز (مع احتياطي أمان). فرّغ مساحة ثم أعد المحاولة — لم تُمس أي بيانات.', deviceCeilingMb: Math.round(archiveAllowanceCeiling(true) / (1024 * 1024)) };
      }
      return {
        success: false,
        format: ARCHIVE_FORMAT,
        needsPassword: !!decoded.needsPassword,
        wrongPassword: !!decoded.wrongPassword,
        encrypted: !!decoded.encrypted,
        createdAt: decoded.outerManifest?.createdAt,
        appVersion: decoded.outerManifest?.appVersion,
        error: decoded.error
      };
    }

    const { manifest, entries, encrypted } = decoded;

    // 1) التحقق من بصمة SHA-256 لكل ملف في الحزمة. قاعدة البيانات اتكتبت على القرص بالتدفق،
    // فبصمتها بتيجي من العدّاد بتاع التدفق نفسه (`decoded.streamedDb`)، مش من Buffer في الذاكرة.
    for (const [entryName, fileMeta] of Object.entries(manifest.files || {})) {
      if (entryName === 'database/agri-plus.db') {
        const streamed = decoded.streamedDb;
        if (!streamed) return { success: false, error: 'قاعدة البيانات غير موجودة داخل الحزمة' };
        if (streamed.size !== fileMeta.size || streamed.sha256 !== fileMeta.sha256) {
          return { success: false, error: `تم اكتشاف تلف أو تعديل في الملف ${entryName} (فشل فحص SHA-256)` };
        }
        continue;
      }
      const buf = entries.get(entryName);
      if (!buf) {
        return { success: false, error: `الملف ${entryName} مفقود داخل النسخة الاحتياطية` };
      }
      if (buf.length !== fileMeta.size || sha256Buffer(buf) !== fileMeta.sha256) {
        return { success: false, error: `تم اكتشاف تلف أو تعديل في الملف ${entryName} (فشل فحص SHA-256)` };
      }
    }

    // 2) قاعدة البيانات في staging (نقل على نفس القرص، صفر نسخة في الذاكرة) + الترحيل + فحص السلامة
    const stagedDbPath = path.join(stageDir, 'staged.db');
    if (!decoded.streamedDb) return { success: false, error: 'قاعدة البيانات غير موجودة داخل الحزمة' };
    fs.renameSync(inspectStreamedDbPath, stagedDbPath);

    let stagedStats;
    let stagedLogo = '';
    let stagedLicenseRow = null;
    let stagedDateReport = null;
    const stagedDb = new dbMod.Database(stagedDbPath);
    // tip25 (الجولة الثانية): نفس حساب الترحيل الذي تستخدمه الاستعادة. الفحص المسبق كان يقارن
    // المانيفست الخام بعد الترحيل، فيقول لمحل عنده رقم فاتورة مكرّر إن نسخته لا تطابق سجل
    // فحصها — قبل أن يضغط استعادة أصلاً. مسار verifyBackupArchiveFile يبقى كما هو: يفحص
    // القاعدة للقراءة فقط بلا ترحيل، وذاك صحيح في مكانه.
    let inspectMigration = null;
    let inspectRepLinks = null;
    let inspectLayerRepair = null;
    // ١١ ديسمبر (القارئ D): المستند المجهول لازم يتقال في **المعاينة قبل الاستعادة**، مش في حوار
    // بعد ما البيانات اتغيّرت. بنحسبه والقاعدة المفحوصة لسه مفتوحة (بعد كده بتتقفل).
    let stagedDocWarning = null;
    // ١١ ديسمبر (انحدار على 1.7.21): التحذير كان بيتحسب **بعد** الترحيل، والترحيل بيعمّر
    // `total_value` من السطور — فمستند قيمته مش مخزَّنة بيبقى ٠٫٠٠ قبل ما المعاينة تشوفه،
    // والمعاينة تسكت والمحل يعرف بعد ما البيانات اتغيّرت. الحكم: المعاينة بتوصف **النسخة**
    // زي ما هي على القرص (قبل أي كتابة)، والاستعادة بعد كده بتحسب من السطور.
    let preDocWarning = null;
    try {
      const preInspectStats = dbMod.inspectDatabaseIntegrityAndStats(stagedDb);
      preDocWarning = dbMod.unknownDocumentValuesWarning ? dbMod.unknownDocumentValuesWarning(preInspectStats, stagedDb) : null;
    } catch { preDocWarning = null; }
    try {
      inspectMigration = migrateStagedWithAccounting(stagedDb, manifest, dbMod);
      // tip25-د8: الفحص المسبق يقول للمحل قبل الضغط إن في مستندات بلا مندوب — لا بعد الاستعادة
      inspectRepLinks = dbMod.clearOrphanRepresentativeLinks(stagedDb);
      inspectLayerRepair = dbMod.repairDamagedLayersInDb ? dbMod.repairDamagedLayersInDb(stagedDb) : null;
      stagedStats = dbMod.inspectDatabaseIntegrityAndStats(stagedDb);
      try {
        const afterWarning = dbMod.unknownDocumentValuesWarning ? dbMod.unknownDocumentValuesWarning(stagedStats, stagedDb) : null;
        stagedDocWarning = preDocWarning
          ? preDocWarning + ' — الاستعادة بتحسب قيمة المستند من سطوره.'
          : afterWarning;
      } catch { stagedDocWarning = preDocWarning; }
      stagedLogo = stagedDb.prepare('SELECT logo FROM settings WHERE id = 1').get()?.logo || '';
      // A2: تقرير التواريخ من القاعدة المرحلية قبل أي استبدال.
      try { stagedDateReport = importDates.dateReportFromDb(stagedDb); } catch { stagedDateReport = null; }
      // صف ترخيص النسخة يُقرأ هنا (قبل إغلاق القاعدة) عشان الفحص المسبق يقول أي صف هيكسب.
      stagedLicenseRow = readLicenseRow(stagedDb);
    } finally {
      stagedDb.close();
    }

    if (inspectMigration && inspectMigration.preMismatches.length > 0) {
      return { success: false, error: `البيانات الفعلية لا تطابق سجل الفحص (${inspectMigration.preMismatches.join(' | ')})` };
    }
    if (inspectMigration && inspectMigration.problems.length > 0) {
      return { success: false, error: `ترحيل النسخة كتب ما لم يعلنه (${inspectMigration.problems.join(' | ')})` };
    }

    if (!stagedStats.integrityOk) {
      return { success: false, error: `قاعدة البيانات داخل النسخة معطوبة: ${stagedStats.integrityMessage}` };
    }
    if (relationsBlocker(stagedStats)) {
      // tip25: كان الرفض جملة واحدة بلا اسم جدول ولا حقل ولا عدد — نفس الرسالة المسماة المستخدمة
      // في بيئة التحضير، عشان المحل يعرف أي مستندات وأي حقل قبل ما يصلّح نسخته.
      return { success: false, error: `قاعدة البيانات داخل النسخة تحتوي أخطاء في العلاقات المرجعية — ${integrityRefusalMessage(stagedStats)}` };
    }

    const statMismatches = compareSummaryStats(inspectMigration ? inspectMigration.adjustedManifest : manifest, stagedStats);
    if (statMismatches.length > 0) {
      return { success: false, error: `البيانات الفعلية لا تطابق سجل الفحص (${statMismatches.join(' | ')})` };
    }

    // 3) التحقق من مطابقة الشعار المستخرج مع الشعار داخل القاعدة
    let attachmentsVerified = true;
    for (const att of manifest.attachments || []) {
      const attBuf = entries.get(att.entryName);
      if (!attBuf || sha256Buffer(attBuf) !== att.sha256) {
        attachmentsVerified = false;
      } else if (att.type === 'company_logo' && stagedLogo) {
        const parsed = parseDataUrlImage(stagedLogo);
        if (!parsed || sha256Buffer(parsed.buffer) !== att.sha256) {
          attachmentsVerified = false;
        }
      }
    }
    if (!attachmentsVerified) {
      return { success: false, error: 'مرفقات الصور/الشعار داخل النسخة غير متطابقة أو تالفة' };
    }

    // 4) تجميع التحذيرات للمستخدم
    const warnings = [];
    // tip30-علاقات (٣): المستند غير المقروء بيتسمّى في المعاينة كمان، مش في الإنشاء بس.
    const inspectUnmeasured = relationsUnmeasuredWarning(stagedStats);
    if (inspectUnmeasured) warnings.push(inspectUnmeasured);
    const inspectOrphans = orphanRowsWarning(stagedStats);
    if (inspectOrphans) warnings.push(inspectOrphans);
    warnings.push(...dbMod.restoreLinkWarnings(inspectRepLinks));
    if (inspectLayerRepair) warnings.push(...inspectLayerRepair.warnings);
    const importedHistory = loadImportedHistory(userDataDir);
    if (importedHistory.some(item => item.backupId === manifest.backupId)) {
      warnings.push('تنبيه: سبق استعادة هذه النسخة الاحتياطية بالفعل من قبل على هذا الجهاز.');
    }

    // AG-P1-restore (أ): مقارنة عددين لا تقول للمحل ماذا سيفقد. التحذير يُبنى من التواريخ في الواجهة
    // (restoreDateWarning)، ويُرفَق هنا بما سيُحذف بالكلمات والأعداد.
    const removedByTable = {};
    for (const [table, currentCount] of Object.entries(currentStats.tableCounts || {})) {
      const incoming = Number((stagedStats.tableCounts || {})[table] || 0);
      const diff = Number(currentCount || 0) - incoming;
      if (diff > 0) removedByTable[table] = diff;
    }

    // بند 8: نفس الجهاز لازم يتأكد ببصمة مطابقة. غياب البصمة = جهاز مجهول، مش «نفس الجهاز».
    const currentMachineHash = licenseMod?.getMachineId ? sha256String(licenseMod.getMachineId()) : '';
    const sourceHash = manifest.sourceMachineIdHash || '';
    const sameMachine = !manifest.noManifestDigest && sourceHashMatchesAnyCandidate(licenseMod, sourceHash, manifest);
    let licenseNotice;
    // A6: المعاينة تحسب نفس شروط الاستعادة بالحرف — مرساة الجهاز وتدقيق
    // الكود وصف حي موجود أم لا — فلا توعد بدمج لن يحدث.
    let previewLiveRow = null;
    try { previewLiveRow = typeof dbMod.readStoredLicense === 'function' ? dbMod.readStoredLicense() : null; } catch { previewLiveRow = null; }
    if (manifest.noManifestDigest || !sourceHash) {
      const why = manifest.noManifestDigest
        ? 'النسخة دي أقدم من بصمة البيان، فبيانها مفتوح للتعديل'
        : 'هذه النسخة مفيهاش بصمة جهاز، فمش معروف إن كانت من نفس الجهاز';
      licenseNotice = why + ' — صف الترخيص اللي فيها مش هيتاخد، '
        + (previewLiveRow
          ? 'والصف الحالي على الجهاز ده بيفضل زي ما هو (هو دليل الدفع).'
          : 'ومفيش صف ترخيص حالي على الجهاز ده، فهيتكتب صف تجربة وهتحتاج تدخل الكود تاني.');
    } else if (!sameMachine) {
      licenseNotice = currentActivationPresentOf(licenseMod, previewLiveRow) ? 'هذه النسخة من جهاز آخر — البيانات ستُستعاد والتفعيل الحالي على هذا الجهاز سيبقى كما هو.' : 'هذه النسخة من جهاز آخر ولا يوجد تفعيل حالي — لن ينتقل تفعيلها ويلزم كود لهذا الجهاز.';
    } else if (!anchorCorroboratesAnyCandidate(licenseMod)) {
      licenseNotice = 'النسخة بتقول إنها من نفس الجهاز، لكن مفيش مرساة جهاز على الجهاز ده تطابق بصمته الحالية — صف الترخيص اللي في النسخة مش هيتاخد (البيان مش موقّع، فأي هاش فيه مش دليل). '
        + (previewLiveRow
          ? 'صف الترخيص الحالي على الجهاز ده هيفضل زي ما هو.'
          : 'مفيش صف ترخيص حالي، فهيتكتب صف تجربة — ادخل كود التفعيل اللي في النسخة لو عندك.');
    } else {
      const stagedCode = String((stagedLicenseRow && stagedLicenseRow.licenseCode) || '').trim();
      const stagedActivated = !!(stagedLicenseRow && stagedLicenseRow.activated);
      let codeOk = !stagedActivated;
      if (stagedActivated) {
        try {
          codeOk = !!stagedCode && verifyCodeForAnyCandidate(licenseMod, stagedCode);
        } catch { codeOk = false; }
      }
      if (!codeOk) {
        licenseNotice = 'صف الترخيص اللي في النسخة مفعّل بكود لا يتحقق لهذا الجهاز، فمش هيتاخد — '
          + (previewLiveRow ? 'صف الترخيص الحالي هيفضل زي ما هو.' : 'هيتكتب صف تجربة وهتحتاج تدخل كود تفعيل صالح.');
      } else {
        const previewMerge = mergeLicenseRows(stagedLicenseRow, previewLiveRow, { currentActivationPresent: currentActivationPresentOf(licenseMod, previewLiveRow) });
        licenseNotice = 'صف الترخيص: ' + licenseMergeNotice(previewMerge);
      }
    }
    // النص بيتعرض قبل التأكيد من مكان واحد: بلوك licenseNotice في BackupRestoreSection.
    // ما بيتدفعش في warnings كمان — كان بيتعرض مرتين (warnings[0] === licenseNotice في أربع أشكال).
    // قاعدة عامة: نص الاستعادة بيوصف اللي هيحصل فعلاً، وممنوع جملة تدّعي حالة أقوى من اللي
    // آلة الحالة هتقولها على نفس الصف (بند 12/15، حكم 20:59).

    if (Number(manifest.schemaVersion || 1) < Number(dbMod.CURRENT_SCHEMA_VERSION)) {
      warnings.push(`النسخة من هيكل بيانات أقدم (v${manifest.schemaVersion || 1}) وتم التحقق بنجاح من ترقيتها في بيئة الاختبار إلى (v${dbMod.CURRENT_SCHEMA_VERSION}).`);
    }
    if (stagedDocWarning) {
      warnings.push(stagedDocWarning);
    }

    let uiPreferences = null;
    const prefBuf = entries.get('preferences/app-preferences.json');
    if (prefBuf) {
      try { uiPreferences = JSON.parse(prefBuf.toString('utf8')); } catch { /* ignore */ }
    }

    return {
      success: true,
      format: ARCHIVE_FORMAT,
      encrypted,
      filePath,
      fileSize: stat.size,
      backupId: manifest.backupId,
      createdAt: manifest.createdAt,
      reason: manifest.reason || 'manual',
      appVersion: manifest.appVersion || '',
      schemaVersion: manifest.schemaVersion || '1',
      companyName: manifest.companyName || stagedStats.companyName || '',
      hasLogo: !!stagedStats.hasLogo,
      currentHasLogo: !!currentStats.hasLogo,
      settingsAbsent: false,
      dateReport: stagedDateReport,
      attachmentsVerified: true,
      integrityVerified: true,
      sameMachine,
      licenseNotice,
      tableCounts: stagedStats.tableCounts,
      financialSummary: stagedStats.financialSummary,
      currentStats,
      warnings,
      // tip25 (الجولة الثانية): الفحص المسبق يقول للمحل إن أرقام فواتير هتتغيّر قبل ما يضغط
      // استعادة — إعادة الترقيم هي الشيء غير القابل للرجوع الذي وُجد الفحص لأجله. القائمة فارغة
      // لما مافيش تغيير، ومصدرها نفس حساب الاستعادة (meta.invoice_migration_renames).
      invoiceRenames: inspectMigration ? (inspectMigration.renames || []) : [],
      exportMode: manifest.exportMode || 'full',
      restoreImpact: {
        backupDate: manifest.createdAt,
        liveLatestActivityAt: currentStats.latestActivityAt || null,
        removedByTable
      },
      uiPreferences
    };
  } finally {
    safeRmDir(stageDir);
  }
}

/**
 * استعادة آمنة وذرية (Staging -> تحقق -> نسخة أمان -> قفل الكتابة -> استبدال ذري -> فحص ما بعد الاستعادة -> Rollback عند أي خطأ)
 */
/**
 * AG-P1-س2: فحص ذاكرة قبل بدء الاستعادة. المراجع حصر الذاكرة عند 96 و128 م.ب فمات
 * الاسترجاع (exit 134) بلا رسالة للمحل. الذروة المقيسة ~112 م.ب مهما كبرت القاعدة،
 * فنطلب هامشاً معلوماً قبل أي كتابة.
 */
const RESTORE_MEMORY_HEADROOM_BYTES = 200 * 1024 * 1024;

function restoreMemoryProblem() {
  try {
    // فحص الذاكرة يقرأ --max-old-space-size صراحة: heap_size_limit في الحاويات
    // ممكن يفضل أكبر من الحد المفروض فعليًا على العملية.
    const flagMb = (() => {
      const args = [...(process.execArgv || []), ...String(process.env.NODE_OPTIONS || '').split(/\s+/)];
      for (let i = 0; i < args.length; i++) {
        const m = /^--max-old-space-size=(\d+)$/.exec(args[i] || '');
        if (m) return Number(m[1]);
        if (args[i] === '--max-old-space-size' && /^\d+$/.test(args[i + 1] || '')) return Number(args[i + 1]);
      }
      return 0;
    })();
    if (flagMb > 0 && flagMb * 1024 * 1024 < RESTORE_MEMORY_HEADROOM_BYTES) {
      return { kind: 'heap', availableMb: flagMb };
    }
    const heapLimit = Number(require('v8').getHeapStatistics().heap_size_limit) || 0;
    const free = Number(require('os').freemem()) || 0;
    if (heapLimit > 0 && heapLimit < RESTORE_MEMORY_HEADROOM_BYTES) {
      return { kind: 'heap', availableMb: Math.round(heapLimit / (1024 * 1024)) };
    }
    if (free > 0 && free < RESTORE_MEMORY_HEADROOM_BYTES) {
      return { kind: 'free', availableMb: Math.round(free / (1024 * 1024)) };
    }
    return null;
  } catch { return null; }
}

function restoreMemoryMessage(problem) {
  const nf = new Intl.NumberFormat('ar-EG');
  return 'الجهاز ده مش فيه ذاكرة كافية لاستعادة النسخة الآن (المتاح ' + nf.format(problem.availableMb) +
    ' ميجابايت والمطلوب 200). اقفل البرامج التانية وأعد المحاولة. لم تُمس أي بيانات.';
}

/**
 * AG-P1-س2 (قرار منتج): قبل الاستعادة، لو عدد فواتير النسخة يتخطى جدار فتح هذا الجهاز،
 * البيانات هتبقى على القرص كاملة لكن الشاشات مش هتفتحها. نقول الحقيقة مقدماً ونطلب تأكيداً
 * صريحاً بدل ما نرفض أو نستعيد في صمت.
 */
function openWallForDevice(invoiceCount) {
  try {
    const forced = Number(process.env.AGRI_OPEN_WALL_OVERRIDE || 0);
    if (forced > 0) return { count: invoiceCount, wall: forced };
    const os = require('os');
    const v8 = require('v8');
    const heap = Number(v8.getHeapStatistics().heap_size_limit) || 0;
    const mem = Number(os.totalmem()) || 0;
    const usableMb = Math.min((mem / (1024 * 1024)) * 0.5, heap > 0 ? heap / (1024 * 1024) : Infinity);
    const wall = usableMb > 20 ? Math.floor(((usableMb - 20) * 1024) / 1.9) : 0;
    return { count: invoiceCount, wall };
  } catch { return null; }
}

function openWallWarningMessage(count, wall) {
  const nf = new Intl.NumberFormat('ar-EG');
  return 'النسخة دي فيها ' + nf.format(count) + ' فاتورة، وجهازك ده بيفتح محل لحد ' + nf.format(wall) +
    ' فاتورة. البيانات هتترجع كاملة على القرص، لكن شاشات المحل مش هتفتح بالحجم ده على الجهاز ده. ' +
    'تقدر بعدها تاخد نسخة احتياطية وتنقلها لجهاز أكبر. تحب نكمل؟';
}

async function restoreBackupArchive(ctx, options = {}) {
  // AG-P1-س2: لا نحاول استعادة قد تقتل البرنامج بلا رسالة.
  const memProblem = restoreMemoryProblem();
  if (memProblem) return { success: false, memoryShort: true, error: restoreMemoryMessage(memProblem) };
  let archiveWasEncrypted = false;
  const { dbMod, licenseMod, userDataDir } = ctx;
  // let لا const: AG-P2-M12 بيحقن مفتاح نسخ الأمان المحلي في `password` لو الملف من مجلد البرنامج.
  let {
    filePath,
    password = '',
    ownArchiveConfirmed = false,
    openWallConfirmed = false,
    backupBeforeRestore = true,
    liveDbUnreadable = false,
    currentUiPreferences = {},
    currentBackupConfig = null,
    dateDecisions = {},
    onProgress = () => {}
  } = options;

  const pathCheck = validateBackupInputFilePath(filePath);
  if (!pathCheck.ok) {
    return { success: false, error: pathCheck.error };
  }
  const safeFilePath = pathCheck.normalizedPath;
  // AG-P2-M12: نسخة الأمان بتاعة البرنامج بتتفتح بمفتاحها المحلي
  password = resolveArchivePassword(ctx, safeFilePath, password);

  // AG-P2-M08: القفل وإنشاء مجلد العمل جوا الـtry — فشل إنشاء المجلد (أو انشغال القفل) ما
  // يسيبش قفل العملية التانية ممسوكاً على غير صاحبه.
  let lockToken = null;
  let stageDir = '';
  let safetyBackupPath = '';
  let rawPreRestoreDbBackupPath = '';
  let writeLockedSet = false;

  try {
    lockToken = acquireLock('restore');
    stageDir = createStageDir('agriplus-restore-');
    onProgress({ step: 'inspect', progress: 15, message: 'جارٍ فحص النسخة والتحقق من سلامتها في بيئة معزولة...' });
    const ext = path.extname(safeFilePath).toLowerCase();
    const looksLikeZip = fileHeadLooksLikeZip(safeFilePath);

    const stagedDbPath = path.join(stageDir, 'ready-to-swap.db');
    let expectedStats = null;
    let sanitizedJsonPayload = null;
    let sanitizedJsonAbsentTables = [];
    let jsonWarnings = [];
    // tip25-د8: المستندات بلا مندوب بعد الاستعادة — تُعدّ وتُسمّى في نتيجة الاستعادة
    let restoredRepLinks = null;
    // تقرير التفريغ اللي اتعمل على القاعدة المستعادة قبل الفحص (د8) — بيتقال في التحذيرات كمان
    let stagedRepLinkReport = null;
    let stagedLayerRepair = null;
    let stagedBackfillSummary = null;
    let restoredUiPreferences = null;
    let backupId = '';
    let sameMachine = true;
    let licenseNotice = '';

    if (!looksLikeZip && ext === '.json') {
      // Band A: باب JSON موحّد مع الاستيراد المتدفق — بصمة، غموض فلوس،
      // تكلفة مجهولة/FIFO، أقسام مجهولة مسمّاة، تطبيق ذري بقطع. لا ملف كامل
      // في الذاكرة. التوقع من معاينة متدفقة قبل الكتابة.
      const info = dbMod.inspectJsonFileStreaming(safeFilePath);
      if (!info.success) throw new Error(info.error || 'ملف JSON غير صالح');
      if (!info.validationOk) throw new Error(info.validationError || 'بنية ملف JSON غير صالحة');
      sanitizedJsonAbsentTables = info.absentSections || [];
      jsonWarnings = [...(info.warnings || [])];
      licenseNotice = info.licenseNotice
        ? 'تمت استعادة البيانات. ' + info.licenseNotice
        : 'تمت استعادة البيانات. الملف مفيهوش كود ترخيص، فتفعيل الجهاز الحالي فضل زي ما هو.';
      const preWriteStats = dbMod.inspectDatabaseIntegrityAndStats();
      const droppedInvalid = {};
      if (!dateDecisions || dateDecisions.dropInvalid !== false) {
        for (const issue of (info.dateReport && info.dateReport.invalid) || []) {
          droppedInvalid[issue.collection] = (droppedInvalid[issue.collection] || 0) + 1;
        }
      }
      const expectedCount = (table) => sanitizedJsonAbsentTables.includes(table)
        ? Number((preWriteStats.tableCounts || {})[table] || 0)
        : Math.max(0, Number(info.counts[table] || 0) - (droppedInvalid[table] || 0));
      expectedStats = {
        tableCounts: {
          customers: expectedCount('customers'),
          representatives: expectedCount('representatives'),
          products: expectedCount('products'),
          invoices: expectedCount('invoices'),
          collections: expectedCount('collections'),
          customerSettlements: expectedCount('customerSettlements'),
          returns: expectedCount('returns'),
          stockReceipts: expectedCount('stockReceipts'),
          representativeReturns: expectedCount('representativeReturns'),
          payments: expectedCount('payments'),
          stockMovements: expectedCount('stockMovements'),
          inventoryLayers: expectedCount('inventoryLayers'),
          auditLogs: expectedCount('auditLogs'),
          openingInventoryDocs: expectedCount('openingInventoryDocs'),
          openingInventoryAdjustments: expectedCount('openingInventoryAdjustments'),
          expenses: expectedCount('expenses')
        },
        financialSummary: null
      };
      backupId = `json-${info.fileSize}-${info.counts.invoices || 0}`;
    } else {
      const allowance = archiveAllowanceCeiling(true);
      const trustSizeField = !!ownArchiveConfirmed || trustedAllowanceForFile(userDataDir, safeFilePath, null) > 0;
      // AG-P1-س2 (الذاكرة): القاعدة تُفكّ إلى القرص بالتدفق؛ بقية المدخلات في الذاكرة.
      const streamedDbPath = path.join(stageDir, 'restore-streamed-db.tmp');
      // ١٢ ديسمبر: إعادة المحاولة بسقف مرفوع بعد تأكيد المحل جاية في باتش العنقود (05) — ما
      // اتحطتش هنا لأن مسار المعاينة في شجرتي لسه بيفكّ في الذاكرة، والحارس بيموت OOM عند
      // «بعد نعم» قبل ما يوصل لس2.١٠ اللي بيقيس الاستعادة. مفيش كود غير مقيس بيتسلّم.
      const decoded = await extractAndDecodeArchiveEntriesStreamingDb(safeFilePath, password, allowance, streamedDbPath, trustSizeField);
      if (!decoded.ok) {
        if (decoded.capHit) {
          return { success: false, capHit: true, error: 'حجم النسخة المفكوك أكبر من المساحة الحرة المتاحة على هذا الجهاز (مع احتياطي أمان). فرّغ مساحة ثم أعد المحاولة — لم تُمس أي بيانات.', deviceCeilingMb: Math.round(archiveAllowanceCeiling(true) / (1024 * 1024)) };
        }
        return {
          success: false,
          needsPassword: !!decoded.needsPassword,
          wrongPassword: !!decoded.wrongPassword,
          error: decoded.error
        };
      }
      archiveWasEncrypted = !!decoded.encrypted;
      const { manifest, entries } = decoded;
      // AG-P1-س2: تحذير جدار الفتح قبل أي كتابة — بتأكيد صريح من المحل.
      if (!openWallConfirmed) {
        const count = Number((manifest && manifest.tableCounts && manifest.tableCounts.invoices) || 0);
        const info = openWallForDevice(count);
        if (info && info.wall > 0 && count >= info.wall) {
          return {
            success: false,
            needsOpenWallConfirmation: true,
            openWall: { count, wall: info.wall },
            error: openWallWarningMessage(count, info.wall)
          };
        }
      }
      backupId = manifest.backupId;

      for (const [entryName, fileMeta] of Object.entries(manifest.files || {})) {
        // AG-P1-س2: بصمة القاعدة حُسبت أثناء تدفقها إلى القرص، لا من Buffer في الذاكرة.
        if (entryName === 'database/agri-plus.db' && decoded.streamedDb) {
          if (decoded.streamedDb.size !== fileMeta.size || decoded.streamedDb.sha256 !== fileMeta.sha256) {
            throw new Error(`فشل تطابق SHA-256 للملف ${entryName}`);
          }
          continue;
        }
        const buf = entries.get(entryName);
        if (!buf || buf.length !== fileMeta.size || sha256Buffer(buf) !== fileMeta.sha256) {
          throw new Error(`فشل تطابق SHA-256 للملف ${entryName}`);
        }
      }

      if (decoded.streamedDb) {
        fs.copyFileSync(decoded.streamedDb.path, stagedDbPath);
        try { fs.unlinkSync(decoded.streamedDb.path); } catch { /* ignore */ }
      } else {
        const dbBuf = entries.get('database/agri-plus.db');
        if (!dbBuf) throw new Error('قاعدة البيانات مفقودة من الأرشيف');
        fs.writeFileSync(stagedDbPath, dbBuf);
      }

      const stagedDb = new dbMod.Database(stagedDbPath);
      // tip25 (الجولة الثانية): توقّع ما بعد الترحيل = المانيفست + ما كتبه الترحيل نفسه،
      // محسوباً من البيانات لا مفترضاً. يُملأ داخل الـtry ويُقارن به بعدها.
      let migrationAdjustedManifest = manifest;
      let repLinkReport = null;
      try {
        // tip25 (الجولة الثانية): المانيفست يوصف النسخة كما كُتبت في الأرشيف، فتُقارن به
        // **قبل** الترحيل. الترحيل يكتب بنفسه — deduplicateLegacyInvoiceNumbers يعيد تسمية
        // الفاتورة المكرّرة ويكتب سطر تدقيق (db.cjs:361) — فكانت المقارنة بعده ترفض استعادة
        // أي نسخة قديمة فيها رقمان متساويان: «جدول auditLogs: متوقع 1، الفعلي 2»، والمحل يقف
        // على الباب. الترحيل ما بقاش صامتاً: أسطر تدقيقه تُكتب في القاعدة المستعادة زي ما هي.
        // tip25-د8: رابط مندوب مقطوع أو غائب لا يرفض النسخة — يُفرَّغ على القاعدة المستعادة **قبل**
        // أي فحص. كان الفحص الأول يقع قبل التفريغ، فنسخة فيها عميل لمندوب محذوف تُرفض كلها،
        // والرسالة بقت تسمّي الحقل بس الحكم لسه مخالف. التفريغ مش بيغيّر عدداً ولا مبلغاً.
        repLinkReport = dbMod.clearOrphanRepresentativeLinks(stagedDb);
        stagedRepLinkReport = repLinkReport;
        const asExtractedStats = dbMod.inspectDatabaseIntegrityAndStats(stagedDb);
        if (!asExtractedStats.integrityOk || relationsBlocker(asExtractedStats)) {
          throw new Error(integrityRefusalMessage(asExtractedStats));
        }
        const extractedMismatch = compareSummaryStats(manifest, asExtractedStats);
        if (extractedMismatch.length > 0) {
          throw new Error(`عدم تطابق البيانات في بيئة التحضير: ${extractedMismatch.join(' | ')}`);
        }
        // tip25 (الجولة الثانية): الترحيل وحساباته في دالة واحدة يشترك فيها الفحص المسبق
        // والاستعادة — لا نسختان تتباعدان. المقارنة القبلية، ثم تدقيق كتابات الترحيل،
        // ثم توقّع = المانيفست + الفرق الحقيقي، بمساواة تامة.
        const migration = migrateStagedWithAccounting(stagedDb, manifest, dbMod);
        stagedBackfillSummary = migration.backfillSummary || null;
        if (migration.preMismatches.length > 0) {
          throw new Error(`عدم تطابق البيانات في بيئة التحضير: ${migration.preMismatches.join(' | ')}`);
        }
        if (migration.problems.length > 0) {
          throw new Error(`ترحيل الاستعادة كتب ما لم يعلنه: ${migration.problems.join(' | ')}`);
        }
        migrationAdjustedManifest = migration.adjustedManifest;
        // الميجريشن ممكن يكون ضاف أعمدة (نسخة v1 ما فيهاش total_value) — فالتفريغ يتكرّر بعده
        // لو كان الأول ما لقيش حاجة، والأعداد تتجمع مرة واحدة بلا تكرار (اللي اتفضّى فوق مش هيتعدّ تاني)
        const postMigrationLinks = dbMod.clearOrphanRepresentativeLinks(stagedDb);
        stagedRepLinkReport = mergeLinkReports(stagedRepLinkReport, postMigrationLinks);
        stagedLayerRepair = dbMod.repairDamagedLayersInDb ? dbMod.repairDamagedLayersInDb(stagedDb) : null;

        // إعادة فحص الترخيص وفق بصمة الجهاز الحالي
        const currentMachineId = licenseMod?.getMachineId ? licenseMod.getMachineId() : '';
        const sourceHash = manifest.sourceMachineIdHash || '';
        // بند 6: أرشيف بلا بصمة بيان ما بيديش صف ترخيص — لا قديم ولا جديد (البيان مفتوح للتعديل،
        // فأي هاش يتضاف له يبقى بلا سند). الصف الحالي هو دليل الدفع، مش الأرشيف.
        const archiveMayGiveLicence = !manifest.noManifestDigest;
        // بند 8: البصمة المطابقة وحدها تأكد «نفس الجهاز». غيابها = جهاز مجهول = صف النسخة مش بيتاخد.
        const hashSaysSameMachine = archiveMayGiveLicence && sourceHashMatchesAnyCandidate(licenseMod, sourceHash, manifest);
        // AGP-005 (قرار المالك ١٥ ديسمبر): الهاش في البيان **ذاتي الحساب** — البيان مش موقّع، وأي حد
        // عنده النسخة يقدر يحسب sha256(bصمة أي جهاز) ويحطه، فيبقى البيان بيقول «من نفس الجهاز» وهو
        // مش كده. القرار: الهاش لوحده ما يمنحش ترخيص؛ لازم **مرساة جهاز** موجودة على الجهاز ده
        // ومطابقة للبصمة الحالية (نفس مبدأ PC-005). جهاز نضيف يستعيد بياناته، والترخيص ما ينتقلش،
        // والكود محفوظ في النسخة فيدخله تاني.
        const anchorCorroborates = anchorCorroboratesAnyCandidate(licenseMod);
        sameMachine = hashSaysSameMachine && anchorCorroborates;
        const liveRowForUnknown = () => {
          try { return typeof dbMod.readStoredLicense === 'function' ? dbMod.readStoredLicense() : null; } catch { return null; }
        };
        if (!archiveMayGiveLicence || !sourceHash) {
          const liveRow = liveRowForUnknown();
          writeLicenseRow(stagedDb, liveRow || {
            activated: false, type: 'trial', machineId: currentMachineId || '', expiresAt: null, activatedAt: null, licenseCode: ''
          });
          // الجملة بتوصف اللي حصل فعلاً: لو مفيش صف حالي، مفيش «صف بيفضل» — ده صف تجربة جديد.
          const why = !archiveMayGiveLicence
            ? 'النسخة دي أقدم من بصمة البيان، فبيانها مفتوح للتعديل'
            : 'النسخة مفيهاش بصمة جهاز، فمش معروف إن كانت من نفس الجهاز';
          licenseNotice = liveRow
            ? 'تمت استعادة البيانات. ' + why + ' — صف الترخيص اللي في النسخة مش هيتاخد، والصف الحالي على الجهاز ده بيفضل زي ما هو (هو دليل الدفع). صلاحيته تُراجع عند فتح البرنامج.'
            : 'تمت استعادة البيانات. ' + why + ' — صف الترخيص اللي في النسخة مش هيتاخد، ومفيش صف ترخيص حالي على الجهاز ده، فاتكتب صف تجربة بعد الاستعادة. لو عندك كود تفعيل، ادخله تاني.';
        } else if (hashSaysSameMachine && !anchorCorroborates && currentMachineId) {
          // الهاش بيقول «نفس الجهاز» بس مفيش مرساة جهاز مطابقة — ده إما جهاز نضيف أو بيان متعدّل.
          // صف الترخيص اللي في النسخة مش هيتاخد؛ الصف الحالي على الجهاز بيفضل زي ما هو.
          const liveRow = liveRowForUnknown();
          if (liveRow) {
            writeLicenseRow(stagedDb, liveRow);
          } else {
            writeLicenseRow(stagedDb, {
              activated: false, type: 'trial', machineId: currentMachineId || '', expiresAt: null, activatedAt: null, licenseCode: ''
            });
          }
          licenseNotice = 'تمت استعادة البيانات. النسخة بتقول إنها من نفس الجهاز، لكن مفيش مرساة جهاز على الجهاز ده تطابق بصمته الحالية — صف الترخيص اللي في النسخة مش هيتاخد (البيان مش موقّع، فأي هاش فيه مش دليل). '
            + (liveRow
              ? 'صف الترخيص الحالي على الجهاز ده بيفضل زي ما هو.'
              : 'مفيش صف ترخيص حالي، فاتكتب صف تجربة — ادخل كود التفعيل اللي في النسخة لو عندك.');
        } else if (!sameMachine && currentMachineId) {
          const liveRow = liveRowForUnknown();
          if (currentActivationPresentOf(licenseMod, liveRow)) writeLicenseRow(stagedDb, liveRow);
          else stagedDb.prepare("UPDATE license SET activated = 0, type = ?, machine_id = ?, expires_at = NULL, activated_at = NULL, license_code='' WHERE id = 1").run('trial', currentMachineId);
          // قرار المالك 2026-12-29: تفعيل حالي موجود يبقى كما هو؛ بلا تفعيل
          // حالي لا ينتقل تفعيل جهاز آخر ولا كوده، ويُكتب صف تجربة لهذا الجهاز.
          licenseNotice = currentActivationPresentOf(licenseMod, liveRow) ? 'تمت استعادة البيانات. النسخة من جهاز آخر، والتفعيل الحالي على هذا الجهاز بقى كما هو ولم يُستبدل.' : 'تمت استعادة البيانات. النسخة من جهاز آخر ولا يوجد تفعيل حالي، فلم ينتقل تفعيلها ويلزم كود لهذا الجهاز.';
        } else {
          // نفس الجهاز: دمج بالأقوى مش بالأحدث (حكم 19:50). الصف الرابح بيتكتب كوحدة كاملة،
          // والتعادل بيسيب الصف الحالي. النص بيقول أي صف كسب، مش «هيرجع كما كان» على العميان.
          let liveRow = liveRowForUnknown();
          const stagedLicenseRow = readLicenseRow(stagedDb);
          const licenseMerge = mergeLicenseRows(stagedLicenseRow, liveRow, { currentActivationPresent: currentActivationPresentOf(licenseMod, liveRow) });
          // R-005: صف النسخة لا يُدمج بلا إعادة تحقق Ed25519 من كوده لهذا الجهاز.
          const stagedCode = String((stagedLicenseRow && stagedLicenseRow.licenseCode) || '').trim();
          // R-005: صف مفعّل بلا كود، أو بكود لا يتحقق لهذا الجهاز، لا يُزرع من نسخة مصنوعة.
          const stagedActivated = !!(stagedLicenseRow && stagedLicenseRow.activated);
          const codeOk = !stagedActivated || (!!stagedCode && verifyCodeForAnyCandidate(licenseMod, stagedCode));
          if (!codeOk) {
            writeLicenseRow(stagedDb, liveRow || {
              activated: false, type: 'trial', machineId: currentMachineId || '', expiresAt: null, activatedAt: null, licenseCode: ''
            });
            licenseNotice = 'تمت استعادة البيانات. صف الترخيص اللي في النسخة مفعّل بكود لا يتحقق لهذا الجهاز فما اتاخدش — '
              + (liveRow ? 'صف الترخيص الحالي فضل زي ما هو.' : 'اتكتب صف تجربة، ادخل كود تفعيل صالح.');
          } else {
            if (licenseMerge.apply) writeLicenseRow(stagedDb, licenseMerge.row);
            licenseNotice = 'تمت استعادة البيانات. ' + licenseMergeNotice(licenseMerge);
          }
        }
        // A2: قرار التواريخ على القاعدة المرحلية قبل التبديل — مستقبلي بلا
        // تأكيد يرمي هنا، ومستحيل يُحذف من المرحلية ويُخصم من توقّع البيان.
        {
          const applied = importDates.applyDateDecisionsToDb(stagedDb, dateDecisions || {});
          const dropped = applied.droppedByCollection || {};
          if (Object.keys(dropped).length > 0) {
            const counts = { ...((migrationAdjustedManifest && migrationAdjustedManifest.tableCounts) || {}) };
            for (const [collection, n] of Object.entries(dropped)) {
              if (collection in counts) counts[collection] = Math.max(0, Number(counts[collection] || 0) - n);
            }
            // B1: المجاميع المالية تتخصم بنفس فلوس الصفوف المحذوفة — العدد
            // لوحده كان بيخلي المقارنة ترفض استعادة أكّدها المحل.
            const summary = { ...((migrationAdjustedManifest && migrationAdjustedManifest.financialSummary) || {}) };
            for (const [field, value] of Object.entries(applied.droppedMoney || {})) {
              if (field in summary) summary[field] = Number((Number(summary[field] || 0) - Number(value || 0)).toFixed(4));
            }
            migrationAdjustedManifest = { ...migrationAdjustedManifest, tableCounts: counts, financialSummary: summary };
          }
        }
        expectedStats = dbMod.inspectDatabaseIntegrityAndStats(stagedDb);
      } finally {
        stagedDb.close();
      }

      if (!expectedStats.integrityOk || relationsBlocker(expectedStats)) {
        throw new Error(integrityRefusalMessage(expectedStats));
      }
      const mismatch = compareSummaryStats(migrationAdjustedManifest, expectedStats);
      if (mismatch.length > 0) {
        throw new Error(`عدم تطابق البيانات في بيئة التحضير: ${mismatch.join(' | ')}`);
      }

      const prefBuf = entries.get('preferences/app-preferences.json');
      if (prefBuf) {
        try { restoredUiPreferences = JSON.parse(prefBuf.toString('utf8')); } catch { /* ignore */ }
      }
    }

    // 2) إنشاء نسخة أمان تلقائية قبل لمس القاعدة الحية
    const liveDbPath = dbMod.getDbPath();
    rawPreRestoreDbBackupPath = path.join(stageDir, 'rollback-live.db');
    // AG-P1-M06: القفل قبل لقطة التراجع نفسها، لا بعدها. حفظ يقع بين اللقطة والاستبدال كان يُقبل،
    // ويُقال للمحل «تم»، ثم يُمحى بالاستعادة ولا يوجد في أي نسخة. كل مسار خروج (بما فيه الرمي)
    // يُفلت القفل في finally عبر writeLockedSet.
    dbMod.setWriteLock(true);
    writeLockedSet = true;
    // AG-P1-ص2: من شاشة الاستعادة قد تكون القاعدة الحالية غير قابلة للفتح أصلاً، فلا لقطة منها.
    // نسختها التالفة تُحفظ قبل الوصول إلى هنا (corrupt-before-restore)، وهي طريق الرجوع.
    if (liveDbUnreadable) {
      rawPreRestoreDbBackupPath = '';
    } else {
      await dbMod.createConsistentSnapshot(rawPreRestoreDbBackupPath);
    }

    if (backupBeforeRestore && !liveDbUnreadable) {
      onProgress({ step: 'safety_backup', progress: 42, message: 'جارٍ إنشاء نسخة أمان تلقائية للبيانات الحالية قبل الاستبدال...' });
      const safetyDir = path.join(userDataDir, 'safety-backups');
      ensureDir(safetyDir);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      safetyBackupPath = path.join(safetyDir, `pre-restore-${stamp}-${crypto.randomBytes(3).toString('hex')}.agpbackup`);
      // AG-P1-M07: نسخة الأمان تُبنى والقفل ممسوك — لا نافذة تُفلت فيها عملية أخرى
      // AG-P2-M12: النسخة مشفّرة بمفتاح الجهاز المحلي (0600). كانت تُكتب خامًا، فقاعدة المحل
      // كلها تبقى مقروءة لأي حد يوصل للمجلد. الاستعادة بتحقن المفتاح من `main` لما الملف جوه
      // مجلد نسخ الأمان، فالمحل ما بيكتبش كلمة مرور لنسخته الأمان.
      const safetyRes = await createBackupArchive(ctx, {
        destFilePath: safetyBackupPath,
        password: ensureSafetyKey(userDataDir),
        uiPreferences: currentUiPreferences,
        backupConfig: currentBackupConfig,
        isAuto: false,
        reason: 'pre_restore_safety',
        keepLock: true
      });
      if (!safetyRes.success) {
        throw new Error('فشل إنشاء نسخة الأمان المسبقة — تم إيقاف الاستعادة حفاظاً على بياناتك');
      }
      // AG-P2-M11: بعد نجاح النسخة الجديدة فقط، الزايد عن الحد يتمسح (والجديدة محمية).
      pruneSafetyBackups(safetyDir, { keep: SAFETY_KEEP, protect: [safetyBackupPath] });
    }

    // AG-P1-restore (ج): إحصاء ما على الجهاز قبل الاستبدال، ليُقال بعدها ما حُذف فعلاً
    // القاعدة التي لا تُفتح لا تُحصى: «ما حُذف» يبقى غير معروف ويُقال ذلك، ولا يُدّعى رقم.
    const preRestoreStats = liveDbUnreadable ? null : dbMod.inspectDatabaseIntegrityAndStats();
    // `trial_start` حالة جهاز: نسخة من ٢٠٢٣ كانت بترجّعه لـ٢٠٢٣، فالمحل يستعيد بياناته ويطلع
    // للقراءة فقط. بيتقرا قبل الاستبدال ويترجع بعده — زي صف الترخيص.
    const deviceTrialStart = (() => { try { return dbMod.readTrialStart ? dbMod.readTrialStart() : null; } catch { return null; } })();
    // ١٢ ديسمبر: نفس الحكم لـ`first_seen_at` — مرجع بداية التجربة على الجهاز، مش بيانات محل.
    const deviceFirstSeenAt = (() => { try { return dbMod.readFirstSeenAt ? dbMod.readFirstSeenAt() : null; } catch { return null; } })();

    // 3) قفل الكتابة + إغلاق القاعدة الحية + الاستبدال الذري
    onProgress({ step: 'swap', progress: 70, message: 'جارٍ استبدال قاعدة البيانات بأمان والتحقق من المطابقة...' });
    dbMod.setWriteLock(true);
    writeLockedSet = true;
    // AG-P1-18: لا يُحذف -wal ولا يُستبدل ملف قبل أن يُثبت أن ذيل الـ-wal اندمج في الملف نفسه.
    // الرفض آمن: نسخة الأمان أُخذت قبل هذه اللحظة، والقاعدة الحيّة لم تُمسّ.
    const closedForRestore = dbMod.closeDb();
    if (closedForRestore && closedForRestore.ok === false) {
      try { dbMod.setWriteLock(false); writeLockedSet = false; } catch { /* ignore */ }
      return { success: false, error: closedForRestore.error };
    }

    try {
      if (!looksLikeZip && ext === '.json') {
        // ص1 (مسار JSON): هذا المسار يكتب على القاعدة الحيّة في مكانها، فلو فشلت الكتابة في نصّها
        // يبقى الملف نصف مكتوب. صورة من الملف قبل الكتابة، ولو رجع الرفض أو رمى استثناءً
        // نرجّع الملف القديم بتبديل ذري — بدل ما نسيب المحل بقاعدة ناقصة.
        const preJsonCopyPath = liveDbPath + '.pre-json-restore';
        try { fs.rmSync(preJsonCopyPath, { force: true }); } catch { /* ignore */ }
        try {
          // نسخ الملف وحده لا يكفي: الصفوف قد تكون في -wal (نفس درس ص3)، فاللقطة تُبنى بـbackup
          // من الاتصال نفسه، مش بنسخ ملف.
          dbMod.initDatabase();
          await dbMod.createConsistentSnapshot(preJsonCopyPath);
          fsyncPath(preJsonCopyPath);
        } catch { /* الصورة اختيارية: نسخة الأمان المسبقة موجودة */ }
        const rollbackJsonRestore = (reason) => {
          try { dbMod.closeDb(); } catch { /* ignore */ }
          let rolledBack = false;
          try {
            if (fs.existsSync(preJsonCopyPath)) {
              replaceFileAtomically(preJsonCopyPath, liveDbPath);
              removeStaleWalShm(liveDbPath);
              rolledBack = true;
            }
          } catch { /* ignore */ }
          try { dbMod.initDatabase(); } catch { /* ignore */ }
          // ١٥ ديسمبر (A2): التراجع بيرجّع ملف القاعدة، والختم بيفضل على الملف اللي اترجّع عنه —
          // فأول حفظ عادي بعده كان بيترفض «البيانات اتغيّرت من برّه»، والمحل ما يقدرش يحفظ.
          try { if (typeof dbMod.resignDbSeal === 'function') dbMod.resignDbSeal(dbMod.initDatabase(), { force: true }); } catch { /* ignore */ }
          try { fs.rmSync(preJsonCopyPath, { force: true }); } catch { /* ignore */ }
          const base = reason || 'رفض الحفظ بلا سبب مسمّى';
          return {
            success: false,
            rolledBack,
            error: rolledBack
              ? `فشل استيراد ملف JSON — رجّعنا قاعدة البيانات زي ما كانت قبل الاستيراد. السبب: ${base}`
              : `فشل استيراد ملف JSON ولم نقدر نرجّع القاعدة القديمة — استخدم نسخة الأمان المسبقة. السبب: ${base}`
          };
        };
        removeStaleWalShm(liveDbPath);
        dbMod.initDatabase();
        dbMod.setWriteLock(false); // مؤقتاً للسماح بالاستيراد المتدفق داخل المعاملة
        let jsonSaveRes;
        try {
          jsonSaveRes = dbMod.importJsonFromFile(safeFilePath, {
            fullRestore: true,
            // M2: «كل شيء» حرفياً — استعادة ملف JSON الكامل تطبّق كلمة سر
            // الأرباح والاسترداد والترخيص مثل باب الاستيراد (db.cjs يقيدها
            // بالملف الكامل وحده، والتحذيرات قائمة). كان false يناقض الاستيراد.
            applyImportedSecrets: true,
            // المعاينة والتأكيد تمّا في الواجهة قبل الاستعادة (U02/U11/U12)
            sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true,
            dateDecisions: dateDecisions || {},
            onProgress: (p) => onProgress({
              step: 'swap', progress: 70 + Math.round(20 * (p.chunk / Math.max(1, p.chunks))),
              message: 'جارٍ استيراد ملف JSON بالتدفق والتحقق من المطابقة...'
            })
          });
        } catch (e) {
          jsonSaveRes = { success: false, error: (e && e.message) || String(e) };
        }
        dbMod.setWriteLock(true);
        if (jsonSaveRes && jsonSaveRes.success === false) {
          // القفل يفضل ممسوكًا لحد finally — إفلاته هنا كان يسيب writeLock مقفولًا للأبد
          return rollbackJsonRestore(jsonSaveRes.error);
        }
        if (jsonSaveRes && Array.isArray(jsonSaveRes.warnings)) {
          jsonWarnings = [...jsonWarnings, ...jsonSaveRes.warnings];
        }
        // 1.7.67 (جذر tip25): التوقع كان أعداد **الملف** قبل الاستيراد، بينما
        // الاستيراد نفسه يرمّم/يبني شرعيًا وبإعلان مسمّى (طبقات FIFO من
        // الاستلامات لما القسم فارغ، دمج طبقات مكررة، ترحيل «مسدد» قديم لصف
        // دفعة، إسقاط تواريخ تالفة) — فاستعادة سليمة اترفضت واترجّعت:
        // «inventoryLayers: متوقع 0، الفعلي 1». التوقع الصحيح أعداد المرحلة
        // **بعد** الترميم (jsonSaveRes.counts = stage.counts، والاستيراد
        // نفسه يتحقق منها داخل المعاملة قبل الالتزام)؛ فحص ما بعد الاستعادة
        // يقيس أمانة الكتابة مرحلة→حية، لا يعاقب الترميم المعلن. قسم غائب
        // عن الملف يفضل بتوقع ما قبل الكتابة (محفوظ)، إلا لو الترميم أنشأ
        // فيه صفوفًا (دفعات قديمة) فتُضاف أعداده فوق المحفوظ.
        if (jsonSaveRes && jsonSaveRes.counts && expectedStats && expectedStats.tableCounts) {
          for (const tbl of Object.keys(expectedStats.tableCounts)) {
            if (!(tbl in jsonSaveRes.counts)) continue;
            const staged = Number(jsonSaveRes.counts[tbl] || 0);
            if (!sanitizedJsonAbsentTables.includes(tbl)) {
              expectedStats.tableCounts[tbl] = staged;
            } else if (staged > 0) {
              expectedStats.tableCounts[tbl] = Number(expectedStats.tableCounts[tbl] || 0) + staged;
            }
          }
        }
        if (jsonSaveRes && jsonSaveRes.uiPreferences) restoredUiPreferences = jsonSaveRes.uiPreferences;
        try { fs.rmSync(preJsonCopyPath, { force: true }); } catch { /* ignore */ }
        // لا يُستبدل التوقّع بإحصاء القاعدة الحية: مقارنة القاعدة بنفسها لا يمكن أن تفشل (A2).
      } else {
        removeStaleWalShm(liveDbPath);
        // AG-P1-ص1: لا كتابة مباشرة على الملف الحيّ
        replaceFileAtomically(stagedDbPath, liveDbPath);
        removeStaleWalShm(liveDbPath);
        dbMod.initDatabase();
        // ١٥ ديسمبر (جرد الختم — الحالة الرابعة): الاستعادة الناجحة بتبدّل ملف القاعدة، والختم بيفضل
        // على الملف القديم ⇒ أول حفظ عادي بعد استعادة ناجحة يترفض «اتغيّرت من برّه».
        try { if (typeof dbMod.resignDbSeal === 'function') dbMod.resignDbSeal(dbMod.initDatabase(), { force: true }); } catch { /* ignore */ }
      }

      // `trial_start` مش من الباكاب: القيمة اللي على الجهاز هي اللي تفضل، والفرق **بيتقال**.
      let trialStartNotice = null;
      const backupTrialStart = (() => { try { return dbMod.readTrialStart ? dbMod.readTrialStart() : null; } catch { return null; } })();
      if (deviceTrialStart && dbMod.writeTrialStart) {
        try { dbMod.writeTrialStart(deviceTrialStart); } catch { /* لو فشل، الفحص بعده هو اللي يحكم */ }
      }
      // القيمة على الجهاز تفضل، والأقدم بس هو اللي بيتكتب (`writeFirstSeenAt` ما بيمدّدش تجربة).
      // ١٢ ديسمبر (قارئ D): القيمة اللي على الجهاز تفوز بالحرف — النسخة المستعادة ما تغذّيش
      // `first_seen_at`. لو النسخة كانت جايباه، الفرق بيتقال في تقرير الاستعادة.
      if (deviceFirstSeenAt && dbMod.writeFirstSeenAt) {
        try { dbMod.writeFirstSeenAt(deviceFirstSeenAt); } catch { /* لو فشل، الفحص بعده هو اللي يحكم */ }
      }
      if (backupTrialStart && deviceTrialStart && String(backupTrialStart) !== String(deviceTrialStart)) {
        trialStartNotice = `تاريخ بداية التجربة في النسخة (${backupTrialStart}) مختلف عن اللي على الجهاز — `
          + 'القيمة على الجهاز فضلت زي ما هي، لأن التجربة حالة تركيب على الجهاز مش بيانات محل.';
      }

      // tip25-د8 (حكم المالك): رابط مندوب مقطوع أو غائب لا يرفض النسخة — يُفرَّغ إلى «بلا مندوب»
      // على القاعدة المستعادة قبل فحص العلاقات، ويُعدّ ويُسمّى في التحذيرات.
      restoredRepLinks = dbMod.clearOrphanRepresentativeLinks();

      // 4) التحقق الإلزامي بعد الاستعادة (Integrity + Foreign Keys + Counts & Totals 1:1)
      const liveStats = dbMod.inspectDatabaseIntegrityAndStats();
      if (!liveStats.integrityOk || relationsBlocker(liveStats)) {
        // tip25: كانت الرسالة تطبع نص فحص السلامة وحده («ok») وهي رافضة بسبب علاقة مكسورة —
        // فالسبب الحقيقي ما كانش مذكوراً أصلاً. نفس الرسالة المسماة، بنفس الحقول والأعداد.
        throw new Error(`فشل فحص سلامة القاعدة بعد الاستبدال — ${integrityRefusalMessage(liveStats)}`);
      }
      const postMismatches = compareSummaryStats(expectedStats, liveStats);
      if (postMismatches.length > 0) {
        throw new Error(`عدم تطابق البيانات بعد الاستعادة: ${postMismatches.join(' | ')}`);
      }

      const restoredData = dbMod.loadAllData();
      // D3: تفضيلات برّه القاعدة (إعداد النسخ الاحتياطي + التحديث التلقائي) تُطبَّق
      // بعد نجاح الاستعادة والتحقق — كانت تُحمل في الأرشيف ولا ترجع أبدًا.
      const prefsWarnings = applyRestoredPreferences(userDataDir, restoredUiPreferences);
      recordImportedBackup(userDataDir, {
        backupId,
        restoredAt: new Date().toISOString(),
        sourceFile: path.basename(safeFilePath),
        companyName: liveStats.companyName
      });

      // ما كان على الجهاز ولم يكن داخل النسخة: يُقال للمحل بعد الاستعادة بالأسماء والأعداد
      const removedByTable = {};
      for (const [table, before] of Object.entries((preRestoreStats && preRestoreStats.tableCounts) || {})) {
        const after = Number((liveStats.tableCounts || {})[table] || 0);
        const diff = Number(before || 0) - after;
        if (diff > 0) removedByTable[table] = diff;
      }

      onProgress({ step: 'done', progress: 100, message: '✓ نجح الاستيراد: تمت الاستعادة والتحقق الكامل' });
      return {
        success: true,
        // AG-P1-س2: المتصل يحتاج أن يعرف أن النسخة كانت مشفّرة (نفس ما يرجّعه create).
        encrypted: archiveWasEncrypted,
        removedByTable,
        restoredData,
        restoredStats: liveStats,
        restoredUiPreferences,
        safetyBackupPath,
        sameMachine,
        // tip25: التحذيرات التي تحملها النسخة نفسها (مثل غياب طبقات التكلفة) تصل للمحل
        // تقرير واحد: تفضية القاعدة المستعادة + حالة الاستلامات على الحية — بلا رسالة مكرّرة
        // tip25 (خطوة 4): قيمة مستندات قديمة اتحسبت من السطور تُقال نصاً في نتيجة الاستعادة —
        // الرقم اللي بيدخل جيب المحل ما يفضلش في JSON بس، والأرشيف يفضل يقول اللي كان جواه.
        warnings: [
          ...jsonWarnings,
          ...prefsWarnings,
          ...(dbMod.moneyBackfillWarning && dbMod.moneyBackfillWarning(stagedBackfillSummary)
            ? [dbMod.moneyBackfillWarning(stagedBackfillSummary)]
            : []),
          ...(dbMod.unknownDocumentValuesWarning && dbMod.unknownDocumentValuesWarning(liveStats, (dbMod.liveDatabaseForWarnings ? dbMod.liveDatabaseForWarnings() : null))
            ? [dbMod.unknownDocumentValuesWarning(liveStats, (dbMod.liveDatabaseForWarnings ? dbMod.liveDatabaseForWarnings() : null))]
            : []),
          // tip30-علاقات (٣): الحالة اللي جوه النسخة تُقال بعد الاستعادة كمان.
          ...(relationsUnmeasuredWarning(liveStats) ? [relationsUnmeasuredWarning(liveStats)] : []),
          ...(orphanRowsWarning(liveStats) ? [orphanRowsWarning(liveStats)] : []),
          ...dbMod.restoreLinkWarnings(mergeLinkReports(stagedRepLinkReport, restoredRepLinks)),
          ...(stagedLayerRepair ? stagedLayerRepair.warnings : []),
          ...(trialStartNotice ? [trialStartNotice] : [])
        ],
        licenseNotice: licenseNotice || 'تمت الاستعادة. حالة الترخيص تُراجع عند فتح البرنامج.'
      };
    } catch (swapErr) {
      // Rollback تلقائي فوري عند أي فشل بعد لمس القاعدة الحية
      onProgress({ step: 'rollback', progress: 85, message: 'حدث خلل — جارٍ التراجع التلقائي واسترجاع بياناتك الأصلية...' });
      // AG-P1-18: التراجع لا يحذف -wal/-shm حذفاً صامتاً. إن لم يندمج الذيل عند الإغلاق، تُنقل
      // ملفات الـ-wal جانباً (لا تُحذف) قبل الاستبدال، فيبقى ما فيها قابلاً للاسترجاع.
      let rollbackFolded = true;
      try { const c = dbMod.closeDb(); rollbackFolded = !(c && c.ok === false); } catch { rollbackFolded = true; }
      if (!rollbackFolded) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        for (const suffix of ['-wal', '-shm']) {
          const src = liveDbPath + suffix;
          if (fs.existsSync(src)) {
            try { fs.renameSync(src, src + '.kept-' + stamp); } catch { /* يبقى في مكانه */ }
          }
        }
      }
      try {
        if (rollbackFolded) removeStaleWalShm(liveDbPath);
        if (fs.existsSync(rawPreRestoreDbBackupPath)) {
          // التراجع نفسه ذري: انقطاع أثناءه لا يترك نصف ملف
          replaceFileAtomically(rawPreRestoreDbBackupPath, liveDbPath);
          removeStaleWalShm(liveDbPath);
        }
        dbMod.initDatabase();
        try { if (typeof dbMod.resignDbSeal === 'function') dbMod.resignDbSeal(dbMod.initDatabase(), { force: true }); } catch { /* ignore */ }
      } catch (rollbackErr) {
        return {
          success: false,
          rolledBack: false,
          safetyBackupPath,
          error: `فشل الاستبدال (${swapErr.message}) وفشل التراجع المباشر (${rollbackErr.message}) — نسخة الأمان محفوظة في: ${safetyBackupPath}`
        };
      }
      return {
        success: false,
        rolledBack: true,
        safetyBackupPath,
        error: `فشلت الاستعادة وتم التراجع تلقائياً لوضعك السابق دون أي فقدان بيانات: ${swapErr.message}`
      };
    }
  } catch (err) {
    return {
      success: false,
      rolledBack: false,
      error: formatFsError(err)
    };
  } finally {
    if (writeLockedSet) dbMod.setWriteLock(false);
    if (stageDir) safeRmDir(stageDir);
    // AG-P2-M07: فك برمز المالك. لو الاستعادة فشلت قبل ما تأخذ القفل، مفيش رمز ومفيش فك.
    if (lockToken) releaseLock(lockToken);
  }
}

/**
 * AG-P1-س2: مجلدات العمل المؤقتة التي خلّفها تشغيل سابق (انقطاع كهرباء، إغلاق بالقوة، موت العملية).
 *
 * كل عملية تُنشئ مجلداً باسم agriplus-* ولا تعود إليه إن ماتت في منتصفها، فتتراكم: عند المراجع
 * 83 مجلداً بـ3.8 جيجابايت. التنظيف هنا يقع مرة عند الإقلاع، قبل أن يبدأ أي عمل، ويحذف ما تجاوز
 * عمره ساعتين فقط — العملية الجارية الآن أحدث من ذلك، والبرنامج لا يبدأ عمليتين معاً.
 * لا يرمي أبداً: فشل التنظيف لا يمنع البرنامج من الفتح.
 */
/** مجلد عمل مؤقت باسم البرنامج، يحمل رقم العملية المالكة له، فالتنظيف يعرف الحي من الميت. */
function createStageDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try { fs.writeFileSync(path.join(dir, '.owner-pid'), String(process.pid), 'utf8'); } catch { /* لا يمنع العمل */ }
  return dir;
}

/** العملية صاحبة المجلد ما زالت حيّة؟ EPERM تعني حيّة بلا صلاحية إشارة، فتُعدّ حيّة. */
function ownerPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return !!(e && e.code === 'EPERM'); }
}

function cleanupStaleStageDirs(tmpRoot = os.tmpdir(), minAgeMs = 2 * 60 * 60 * 1000) {
  const result = { removedDirs: 0, freedBytes: 0 };
  let names = [];
  try { names = fs.readdirSync(tmpRoot); } catch { return result; }
  const now = Date.now();
  for (const name of names) {
    if (!/^agriplus-/.test(name)) continue;
    const full = path.join(tmpRoot, name);
    try {
      const st = fs.lstatSync(full);
      if (!st.isDirectory()) continue;
      // AG-P1-س2: صاحب المجلد هو الحكم. مالك ميّت = بقايا قتل أو انقطاع، ويُمحى فوراً مهما كان عمره:
      // بقاء مجلد استرجاع لثانيتين يعني بقاء نسخة غير مشفّرة من قاعدة المحل على القرص.
      let hasOwner = false;
      try {
        const owner = Number(fs.readFileSync(path.join(full, '.owner-pid'), 'utf8').trim());
        hasOwner = Number.isInteger(owner) && owner > 0;
        if (hasOwner && ownerPidAlive(owner)) continue;
      } catch { /* لا ملف مالك: يُحكم بالعمر */ }
      if (!hasOwner && now - st.mtimeMs < minAgeMs) continue;
      let bytes = 0;
      const stack = [full];
      while (stack.length > 0) {
        const cur = stack.pop();
        let inner = [];
        try { inner = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
        for (const item of inner) {
          const child = path.join(cur, item.name);
          if (item.isDirectory()) stack.push(child);
          else { try { bytes += fs.lstatSync(child).size; } catch { /* ignore */ } }
        }
      }
      fs.rmSync(full, { recursive: true, force: true });
      result.removedDirs += 1;
      result.freedBytes += bytes;
    } catch { /* مجلد قيد الاستخدام أو بلا صلاحية: يُترك */ }
  }
  return result;
}

// `compareSummaryStats` مُصدَّرة للحارس (`guard-restore-json-after-activity`): القاعدة اللي
// بتفرّق بين جدول بيزيد لوحده وجدول فيه شغل المستخدم لازم تتقاس على الدالة نفسها.
module.exports = { deriveAesKey, sanitizeKdfParams, compareSummaryStats, mergeLicenseRows, rowLooksCurrentlyActivated, licenseRowStrength, licenseMergeNotice, licenseRowLabel, readLicenseRow, manifestDigestOf, verifyManifestDigest,
  integrityRefusalMessage,
  orphanRowsWarning,
  validateBackupInputFilePath,
  cleanupStaleStageDirs,
  createStageDir,
  ARCHIVE_FORMAT,
  ARCHIVE_FORMAT_VERSION,
  isOperationInProgress,
  // AG-P2-M07: القفل بيتسلّم من العملية الرئيسية، وكل نسخة من الموديول بتستخدم نفس الحالة.
  configureProcessLock,
  // AGP-073: سقف ملف الاستعادة مقاس في الحارس — دالة نقية على مساحة معلنة
  restoreInputCeiling,
  // AG-P2-M07: تشخيص القفل للحراس — مين ماسكه وكام محاولة فك اترفضت.
  lockDiagnostics,
  // AG-P2-M11/M12: تقليم نسخ الأمان والمفتاح المحلي اللي بيشفّرها.
  pruneSafetyBackups,
  SAFETY_KEEP,
  ensureSafetyKey,
  readSafetyKey,
  isOwnSafetyBackupFile,
  sha256Buffer,
  sha256String,
  isPathInsideDir,
  formatFsError,
  encryptPayloadBuffer,
  decryptPayloadBuffer,
  decryptFileToFile,
  encryptFileStream,
  createBackupArchive,
  extractArchiveDatabaseForInspection,
  rememberOwnArchive,
  trustedAllowanceForFile,
  archiveAllowanceCeiling,
  verifyBackupArchiveFile,
  inspectBackupArchive,
  restoreBackupArchive
};
