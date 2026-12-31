const { app, BrowserWindow, ipcMain, dialog, shell, session, Menu } = require('electron');
const { unsavedCloseDialogOptions, closeDecision } = require('./closeGuard.cjs');
const path = require('path');
const { pdfPageSize } = require('./printPageSize.cjs');
const fs = require('fs');
const crypto = require('crypto');
const licenseMod = require('./license.cjs');
const licenseStateMod = require('./licenseState.cjs');
// المدة من تاريخ التفعيل (حكم 11 ديسمبر): الصف الأبعد هو الحكم عند الإقلاع كمان.
const activationExpiry = require('./activationExpiry.cjs');
const aiVoiceMod = require('./aiVoice.cjs');
const integrityMod = require('./integrity.cjs');
const backupMod = require('./backup.cjs');
const backupArchive = require('./backupArchive.cjs');
// AG-P2-M07: القفل بيتولد هنا مرة واحدة على مستوى العملية، وكل نسخة من موديول النسخ/الاستعادة
// بتستخدمه — فنسختين من الموديول ما يقدروش يشتغلوا في نفس الوقت على نفس ملف النسخة.
backupArchive.configureProcessLock({ activeOperation: null, refusedReleases: 0, lastRefusal: null });
const { createSyncManager } = require('./sync/syncManager.cjs');

// تعطيل ميزة الإكمال التلقائي/الاقتراحات المدمجة في Chromium على مستوى التطبيق
// بالكامل — قبل جاهزية أي نافذة. سبب إضافته: خاصية autocomplete="off" على مستوى
// كل حقل بمفردها لم تعد كافية في إصدارات Chromium الحديثة لمنع ظهور صندوق
// اقتراحات أبيض فوق حقول البحث. هذا تعطيل شامل على مستوى العملية نفسها.
app.commandLine.appendSwitch('disable-features', 'Autofill,AutofillServerCommunication,AutocompleteHistoryManager');

// ١٢ ديسمبر (M-51): وضع التطوير ما يتفعّلش بمتغير بيئة. كان `NODE_ENV=development` في أي بيئة
// بيخلّي النسخة المبنية تفتح `http://localhost:5173` وdevtools. القرار بقى على حقيقة التغليف:
// النسخة المبنية (`app.isPackaged`) عمرها ما تفتح localhost ولا devtools، مهما كانت المتغيرات.
const isDev = !app.isPackaged;
/**
 * ١٢ ديسمبر (قارئ H): التشغيل غير المغلَّف كان بيفتح `http://localhost:5173` على طول — لو مفيش
 * سيرفر تطوير شغّال (أو نسي حد يشغّله) الشاشة بتفضل فاضية بلا رسالة. بقى يفتح سيرفر التطوير
 * **بس** لما السكربت يقول إنه موجود، وغير كده بيفتح `dist` زي المبنى. وDevTools ما بتتفتحش لوحدها.
 */

let mainWindow = null;
const startupStartedAt = Date.now();
const startupTimings = {};
function markStartup(name) { startupTimings[name] = Date.now() - startupStartedAt; }
function persistStartupTimings() {
  try { fs.writeFileSync(path.join(app.getPath('userData'), 'startup-timings.json'), JSON.stringify({ at: new Date().toISOString(), timingsMs: startupTimings }), 'utf8'); } catch { /* تشخيص فقط */ }
}
let dbModule = null;
let dbInitError = null;
let allowWindowClose = false;
let pendingCloseFlush = null;

// منع تشغيل أكثر من نسخة واحدة من البرنامج في الوقت نفسه لحماية SQLite والنسخ الاحتياطي.
// قفل Electron مربوط بمجلد userData وحده: نسخة بحساب تاني أو مجلد تاني
// تقدر توصل لنفس ملف القاعدة. لذلك قفل ثانٍ على مجلد القاعدة نفسه
// (instanceLease.cjs): الثانية تُرفض برسالة عربية وتقفل قبل أي كتابة.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
let instanceLease = null;
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  try {
    const dbDir = path.join(app.getPath('userData'), 'data');
    instanceLease = require('./instanceLease.cjs').acquireInstanceLease(dbDir);
  } catch (e) {
    instanceLease = { acquired: false, message: 'تعذّر التحقق إن البرنامج مش مفتوح أصلًا على نفس قاعدة البيانات: ' + String(e && e.message || e) + ' — النسخة دي هتقفل عشان ما تحفظش فوق نسخة تانية.' };
  }
  if (!instanceLease.acquired) {
    try { dialog.showErrorBox('أجري بلس مفتوح أصلًا', instanceLease.message); } catch { /* الحوار مش شرط للإغلاق */ }
    app.quit();
  }
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.focus();
      // إشعار صريح في النافذة المفتوحة: حد حاول يفتح نسخة تانية واتقفلت.
      try {
        mainWindow.webContents.send('second-instance-notice', {
          message: 'اتفتحت نسخة تانية من البرنامج واتقفلت تلقائيًا — الشغل بيكمل هنا على نفس قاعدة البيانات، ومفيش حاجة اتحفظت من النسخة التانية.'
        });
      } catch { /* الإشعار مش شرط لسلامة البيانات */ }
    }
  });
}
const gotInstanceLease = !!(instanceLease && instanceLease.acquired);

// فحص سلامة ملفات التفعيل عند الإقلاع — راجع electron/integrity.cjs للتفاصيل.
// سياسة الفشل متدرجة (البند 36): ثلاث محاولات قراءة، وآخر حالة موثوقة محفوظة في مجلد
// بيانات المستخدم، والفشل يُعلن فقط عند عدم تطابق فعلي — خطأ قراءة عابر ما يُسقطش الترخيص.
integrityMod.configure({
  packaged: app.isPackaged,
  statePath: path.join(app.getPath('userData'), 'integrity-state.json')
});
// boot:true — ده الإقلاع الوحيد: عدّاد البيان التالف بيزيد هنا بس، مش في نداءات الحفظ والتحميل.
// ب(2): النسخة الثانية (اللي هتقفل بعد حارس النسخة الواحدة) ما تعدّش إقلاعاً: العدّاد للإقلاع الحقيقي بس.
// الإقلاع بيحسب الفحص مرة واحدة ويحفظه في كاش العملية؛ كل loadAllData بعد كده بيقرا نفس النتيجة
// (بند 2) — كان بيشغّل دورة المحاولات/النوم (241ms مع مانيفست مقفول) على كل تحميل.
integrityMod.invalidateIntegrityCache();
// 1.7.47: فحص السلامة بعد ظهور نافذة التحميل، مش قبلها. القيمة الأولية محافظة
// لحد ما الفحص الحقيقي يخلص في runBootSteps قبل أي حكم ترخيص أو تحميل بيانات.
let integrityResult = { checked: false, ok: false, degraded: true, mismatches: [], message: 'pending' };
function runBootIntegrityCheck() {
  const t = Date.now();
  integrityResult = integrityMod.checkIntegrityCached({ boot: gotSingleInstanceLock && gotInstanceLease });
  startupTimings.integrityMs = Date.now() - t;
  if (integrityResult.checked && !integrityResult.ok) {
    console.error('⚠️ فشل فحص سلامة الملفات! الملفات المتأثرة:', integrityResult.mismatches.join(', '));
  } else if (integrityResult.degraded) {
    console.warn('⚠️ تعذّر التحقق من سلامة الملفات هذه المرة؛ الترخيص مبني على آخر حالة موثوقة.', integrityResult.message);
  }
  return integrityResult;
}
// W4: نفس الفحص بيتنادى عند الطلب بذاكرة قصيرة، مش لقطة إقلاع أبدية.
const integrityProbe = integrityMod.createIntegrityProbe(undefined, 1500);
function currentIntegrity() {
  return integrityProbe.get();
}
// ── سجل الترخيص المخزَّن (W1) ──────────────────────────────────────────────
// آلة الحالة كانت بتتنادى بـpreviousState:'valid' نصًّا وبصمة {status:'same'} نصًّا،
// ففرع needs_reactivation ما كانش قابل للوصول من أي تشغيل. السجل ده هو اللي بيحمل
// آخر حالة موثوقة وبصمة الجهاز وبداية الاختلاف وقبول البصمة القديمة.
// قارئ واحد للسجل (بند 10): electron/licenseRecord.cjs — main.cjs وdb.cjs بيقروا بنفس القاعدة.
// كان فيه قارئين: main بيدمج الذاكرة فوق الملف، وdb.cjs بيقرا الملف لوحده.
const licenseRecord = require('./licenseRecord.cjs');
const { sharedStateDir } = require('./sharedStateDir.cjs');
// ساعة التجربة على الجهاز (حكم 11 ديسمبر): ملف الشخصية لكل يوزر، فالتجربة كانت بتتجدد
// مع كل حساب ويندوز على نفس الجهاز. المحل هو الوحدة، مش الحساب.
const trialClock = require('./trialClock.cjs');

// فشل كتابة السجل (مجلد بيانات غير قابل للكتابة) ما يضيّعش العدّ بصمت: الذاكرة تكمل على الملف،
// والنتيجة بتسمّى (recordPersisted:false + ملاحظة في الرسالة) — حكم المالك 19:32، نقطة 4.
const RECORD_WRITE_FAILED_NOTE = ' تعذّر حفظ سجل الترخيص في مجلد بيانات البرنامج (غير قابل للكتابة)، فالعدّ محفوظ في ذاكرة هذه الجلسة فقط.';
const OLD_FINGERPRINT_ACCEPTED_NOTE = ' واتقبلت بصمة الجهاز القديمة مرة واحدة (الكود كان متصدَّر لها)، والترخيص اتثبّت على البصمة الحالية.';

// قبول البصمة القديمة مرة واحدة (حكم 11 ديسمبر): الكود اللي اتصدر للبصمة المحفوظة في السجل
// يتقبل مرة واحدة، والصف ينتقل للبصمة الحالية. تعريف البصمة نفسه ما بيتغيّرش هنا.
// AGP-073: علامة «محزَّم» للوحدات اللي مش بتستورد electron (مثل backupArchive) — التجاوزات
// التشخيصية بتتقفل في النسخة المسلّمة.
process.env.AGRI_PACKAGED = app.isPackaged ? '1' : '0';
const oldFingerprint = require('./oldFingerprint.cjs');
const deviceAnchorMod = require('./deviceAnchor.cjs');
const sharedStateDirMod = require('./sharedStateDir.cjs');

function readLicenseRecord() {
  // ١٢ ديسمبر: قبل أي قراءة — ترحيل/مزامنة مع المكان المشترك (المصدر الوحيد للحقيقة).
  // المحاولة بتتكرر في كل إقلاع، فحالة «اتكتب في ملف الحساب بس» بتتقفل أول ما الصلاحيات تسمح.
  try {
    const sync = licenseRecord.syncAcrossDirs(app.getPath('userData'), sharedTrialDir());
    if (sync && sync.log && sync.log.length) console.log('سجل الترخيص: ' + JSON.stringify(sync.log));
  } catch (e) { console.warn('سجل الترخيص: مزامنة المكان المشترك فشلت: ' + (e && e.message)); }
  return licenseRecord.read(app.getPath('userData'), sharedTrialDir());
}

function writeLicenseRecord(record) {
  return licenseRecord.write(app.getPath('userData'), record, sharedTrialDir());
}

function persistLicenseRecord(record) {
  const written = writeLicenseRecord(record);
  if (!written) console.warn(RECORD_WRITE_FAILED_NOTE.trim());
  return written;
}

// إعادة بناء صف الترخيص من السجل لو القاعدة اتبدلت أو الصف ضاع (حكم 11 ديسمبر).
const licenseRowRestore = require('./licenseRowRestore.cjs');

function machineIdHashOf(machineId) {
  return crypto.createHash('sha256').update(String(machineId || '')).digest('hex');
}

// بصمة الجهاز تُقاس فعلاً عند الإقلاع: نقارنها بالبصمة المخزَّنة، مش بنحط 'same' بالنص.
function measuredFingerprint(record) {
  // أول تشغيل = خط أساس (same)، مش unknown — وإلا canWrite=false من أول إقلاع.
  return licenseStateMod.fingerprintStatusFor(record, machineIdHashOf(licenseMod.getMachineId()));
}

let bootLicenseState = null;
let bootTrialSync = null;

/**
 * مجلد الحالة المشتركة بين كل حسابات ويندوز على الجهاز.
 * `%PROGRAMDATA%` على ويندوز؛ على أي نظام تاني مفيش مكان مشترك معروف، فبيرجع null
 * وساعتها السلوك هو سلوك ملف الشخصية زي قبل التغيير (مافيش مسار جديد بيتهيأ).
 */
function sharedTrialDir() {
  // مجلد التطبيق جوه %PROGRAMDATA% — نفس اللي المثبّت بيجهّزه. التجاوز مقفول في النسخة المسلّمة.
  return sharedStateDir({ platform: process.platform, env: process.env, packaged: app.isPackaged === true });
}

/**
 * تصحيح بداية التجربة من مخزن الجهاز قبل أي حكم ترخيص، عشان الإقلاع والواجهة يقراوا
 * نفس الرقم. بيكتب في `meta.trial_start` بالقيمة **الأقدم** بس؛ ومفيش طريق يزوّد التجربة.
 * فشل الصلاحيات مش سبب لتجربة جديدة: اللي مقروء هو اللي بيحكم، والفشل بيتسمّى في اللوج.
 */
function syncDeviceTrialStart() {
  // ١٢ ديسمبر (LIC-09): `getDb()` بترجّع الوحدة مش الاتصال — `database.prepare` كانت بترمي،
  // فالقراءة ترجع null والكتابة تفشل. الاتصال الحي من `liveDatabase()`.
  const database = getDb().liveDatabase();
  let localStart = null;
  try { localStart = database.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value || null; } catch { localStart = null; }
  const result = trialClock.syncDeviceTrial({
    commonDir: sharedTrialDir(),
    machineId: licenseMod.getMachineId(),
    localStart,
    now: Date.now()
  });
  if (result.changed) {
    try {
      // ١٥ ديسمبر: الكتابة المباشرة كانت بتسيب ختم القاعدة قديم، فأول حفظ بعد بداية تجربة
      // جديدة يترفض «البيانات اتغيّرت من برّه». بقت من مسار مختوم.
      getDb().writeMetaValueSealed('trial_start', result.trialStart);
    } catch (e) {
      console.warn('ساعة التجربة: اتقرأت بداية أقدم للجهاز لكن كتابتها في القاعدة فشلت:', e && e.message);
    }
  }
  if (!result.sharedReadable) {
    console.warn('ساعة التجربة: مخزن الجهاز مش مقروء (' + (result.sharedReason || 'unknown') + ') — التجربة محسوبة من ملف هذا الحساب، ومافيش تجربة جديدة اتعملت بسبب الفشل.');
  }
  bootTrialSync = result;
  return result;
}

// الحالة عند الإقلاع: تاريخ الانتهاء يُقرأ من قاعدة الترخيص نفسها (مصدر الحقيقة)، مش من
// السجل — السجل ما بيتكتبش غير لما حد يدخل كود، فترخيص انتهى كان بيطلع valid عند الإقلاع.
function evaluateBootLicenseState() {
  const record = readLicenseRecord();
  let storedLicense = null;
  try {
    getDb();
    // قبل أي حكم: لو الصف مش مفعّل والسجل معاه كود بيتحقق للجهاز ده، اكتب الصف منه.
    // بيغطي «القاعدة اتبدلت أو الصف ضاع»، مش «مجلد التعريف اتمسح».
    const restored = licenseRowRestore.restoreRowFromRecord({
      db: require('./db.cjs'),
      record,
      machineId: licenseMod.getMachineId(),
      verify: (storedCode) => licenseMod.verifyLicenseCodeForDevice(storedCode)
    });
    if (restored.restored) console.log('الترخيص اتعاد بناؤه من السجل (license-record.json) بعد فقد صف القاعدة.');
    else if (restored.reason && restored.reason !== 'row_present' && restored.reason !== 'no_stored_code') {
      console.warn('مفيش إعادة بناء لصف الترخيص من السجل: ' + restored.reason);
    }
    storedLicense = require('./db.cjs').readStoredLicense();
  } catch (e) {
    console.warn('تعذّرت قراءة صف الترخيص عند الإقلاع:', e && e.message);
  }
  // دليل واحد (بند 17): الصف المخزَّن + تحقق كوده. مكان واحد للختم — هنا، لأن firstDifferedAt
  // بيتكتب في السجل تحت. مسار القراءة في db.cjs بيقرا نفس الحكم بدالة licenseStateInput نفسها،
  // مش بيحسبه لوحده: لو حساب الـ14 يوم كان في التحميل بس، كل تحميل كان بيبدأ المهلة من الصفر.
  const stateMachineId = licenseMod.getMachineId();
  let storedVerification = null;
  if (storedLicense && storedLicense.activated) {
    const storedCode = String(storedLicense.licenseCode || '').trim();
    // ١٦ ديسمبر: الكود المخزَّن بيتحقق على أي بصمة محسوبة من الجهاز ده (بصمة العتاد أولاً،
    // وبعدها هوية DPAPI القديمة) — العميل اللي لسه ما فرمتش يفضل شغال بكوده القديم.
    storedVerification = storedCode
      ? licenseMod.isStoredLicenseValidForDevice(storedCode)
      : { valid: false, reason: 'code_missing' };
    // المدة من تاريخ التفعيل: الصف اللي حمل تاريخ التفعيل + المدة ما بيتقصّرش بكود موقَّع أقدم منه.
    storedVerification = activationExpiry.rowGoverns(storedVerification, storedLicense.expiresAt, Date.now());
  }
  // tip30-تجربة: تاريخ بدء التجربة من القاعدة نفسها (مصدر الحقيقة) — نفس الرقم اللي
  // حارس الكتابة في db.cjs بيقراه، فالشاشة والحارس ما يختلفوش.
  let bootTrialStart = null;
  // ١٢ ديسمبر (نفس عيب LIC-09): `getDb()` وحدة مش اتصال، فـ`prepare` كانت بترمي وبداية التجربة
  // كانت بتوصل null هنا كمان. الاتصال الحي من `liveDatabase()`.
  try { const r = getDb().liveDatabase().prepare("SELECT value FROM meta WHERE key = 'trial_start'").get(); bootTrialStart = r ? r.value : null; } catch { bootTrialStart = null; }
  // ١٢ ديسمبر (قارئ K، يمنع التسليم): `currentMachineId` كان بيتقرا هنا وبيتعرف بعد ~١٢ سطراً
  // ⇒ `ReferenceError: Cannot access before initialization` في **كل إقلاع**، مبلوع في
  // `console.warn`. الأثر: `touchLicenseLastSeen` ما بيتنفّذش عند الإقلاع (فترخيص سنوي لعميل
  // رجّع ساعته ما بيتكشفش)، وختم `firstDifferedAt` وخط الأساس ما بيتكتبوش. التعريف فوق الاستخدام.
  const currentMachineId = licenseMod.getMachineId();
  // ترحيل الصف القديم المدفوع بلا كود: العلامة في صف القاعدة، مرة واحدة، قبل الحكم.
  try { require('./db.cjs').markLegacyPaidRow(machineIdHashOf(stateMachineId), Date.now()); } catch (e) {
    console.warn('تعذّر وسم صف الترخيص القديم:', e && e.message);
  }
  let storedLicenseForState = storedLicense;
  try {
    const refreshed = require('./db.cjs').readStoredLicense();
    if (refreshed) storedLicenseForState = { ...storedLicense, ...refreshed };
  } catch { /* نكمل بالصف اللي عندنا */ }
  const recordForState = record;
  const bootBuilt = licenseStateMod.licenseStateInput({
    trialStart: bootTrialStart,
    integrityResult,
    record: recordForState,
    machineIdHash: machineIdHashOf(stateMachineId),
    storedLicense: storedLicenseForState
      ? { activated: !!storedLicenseForState.activated, type: storedLicenseForState.type || 'trial', expiresAt: storedLicenseForState.expiresAt || null, machineId: storedLicenseForState.machineId || '', hwFingerprint: storedLicenseForState.hwFingerprint || null, legacyPaidAt: storedLicenseForState.legacyPaidAt || null, machineIdHash: storedLicenseForState.machineIdHash || null, lastSeenAt: require('./db.cjs').readLicenseLastSeen() }
      : null,
    // نفس علامة أعلى ساعة اللي حارس الكتابة بيستخدمها (مصدر واحد: db.cjs:trialHighWaterNow).
    now: require('./db.cjs').trialHighWaterNow(),
    currentMachineId: currentMachineId,
    currentHwFingerprint: licenseMod.getHardwareFingerprint(),
    verification: storedVerification
  });
  try {
    const hw = require('./hardwareId.cjs').diagnostics();
    console.log('بصمة الجهاز: ' + (hw.source ? hw.source : 'لا مصدر عتاد مقروء') +
      (hw.rejected && hw.rejected.length ? ' · مصادر مرفوضة: ' + hw.rejected.map((r) => r.source + '=' + r.reason).join(', ') : ''));
  } catch { /* تشخيص بس */ }
  bootLicenseState = licenseStateMod.evaluateLicenseState(bootBuilt.input);
  bootLicenseState.codeStatus = bootBuilt.codeStatus;
  // M-43/LIC-05: بعد الحكم نسجّل آخر وقت متشوف (max مع المخزَّن — ما بينزلش أبداً).
  try { require('./db.cjs').touchLicenseLastSeen(Date.now()); } catch (e) { console.warn('تعذّر تسجيل آخر وقت للترخيص:', e && e.message); }
  if (bootLicenseState.state !== 'valid') {
    console.warn('حالة الترخيص عند الإقلاع:', bootLicenseState.state, '—', bootLicenseState.message);
  }
  const nextRecord = { ...recordForState, ...(bootLicenseState.recordPatch || {}) };
  if (nextRecord.machineIdHash && storedVerification && storedVerification.valid && storedVerification.isPrimary === false) {
    // الكود المخزَّن طابق بصمة قديمة (هوية DPAPI) — الكود نفسه هو الدليل إن ده نفس الجهاز،
    // فالسجل بينتقل لبصمة العتاد عشان أول فورمات بعد كده ما يطلبش كود جديد.
    nextRecord.machineId = currentMachineId;
    nextRecord.machineIdHash = machineIdHashOf(currentMachineId);
    nextRecord.firstDifferedAt = null;
  }
  if (!nextRecord.machineIdHash) {
    // خط الأساس: البصمة الخام والمهشورة. الخام ضروري عشان كود قديم اتصدر لها يتقبل مرة واحدة.
    nextRecord.machineId = currentMachineId;
    nextRecord.machineIdHash = machineIdHashOf(currentMachineId);
  }
  const bootRecordWritten = persistLicenseRecord(nextRecord);
  bootLicenseState.recordPersisted = bootRecordWritten;
  if (!bootRecordWritten) bootLicenseState.message = (bootLicenseState.message || '') + RECORD_WRITE_FAILED_NOTE;
  return bootLicenseState;
}

function getDb() {
  if (!dbModule) {
    const mod = require('./db.cjs');
    mod.setBeforeSchemaMigrateHook((database, dbPath, prevSchema, targetSchema) => {
      return backupMod.runPreMigrationSafetyCopy(database, dbPath, prevSchema, targetSchema, app.getPath('userData'));
    });
    try {
      mod.initDatabase();
    } catch (e) {
      dbInitError = e?.message || 'فشل فتح قاعدة البيانات';
      throw e;
    }
    dbModule = mod;
    dbInitError = null;
  }
  return dbModule;
}

/**
 * مزامنة الشاشة قبل النسخ المجدول: نطلب من الواجهة تفريغ طابور الحفظ
 * وننتظر نتيجتها الصريحة (success + drained). لا نافذة/لا رد في المهلة
 * = غير متاحة بالاسم، لا نجاح مفترض — وحكم «قديمة/وضع آمن» في backup.cjs.
 */
let autoBackupFlushSeq = 0;
function requestRendererFlush(timeoutMs = 20000) {
  return new Promise((resolve) => {
    if (!mainWindow || mainWindow.isDestroyed()
      || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
      resolve({ success: false, drained: false, unavailable: true,
        error: 'واجهة البرنامج غير متاحة لمزامنة آخر التغييرات' });
      return;
    }
    const token = 'auto-backup-flush-' + (++autoBackupFlushSeq) + '-' + Date.now();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ipcMain.removeListener('agri-auto-backup:flush-result', onResult);
      resolve(result);
    };
    const onResult = (event, gotToken, result) => {
      if (gotToken !== token) return;
      if (event && event.sender && !ipcSenderIsTrusted(event)) return;
      const r = result && typeof result === 'object' ? result : {};
      finish({
        success: r.success === true,
        drained: r.drained === true,
        safeMode: r.safeMode === true,
        ...(r.error ? { error: String(r.error) } : {})
      });
    };
    const timer = setTimeout(() => finish({
      success: false, drained: false, unavailable: true, timedOut: true,
      error: 'واجهة البرنامج لم ترد على طلب مزامنة آخر التغييرات في المهلة'
    }), Math.max(1000, Number(timeoutMs) || 20000));
    ipcMain.on('agri-auto-backup:flush-result', onResult);
    try {
      mainWindow.webContents.send('agri-auto-backup:flush', token);
    } catch {
      finish({ success: false, drained: false, unavailable: true,
        error: 'واجهة البرنامج غير متاحة لمزامنة آخر التغييرات' });
    }
  });
}

function getBackupContext() {
  let appInstallDir = '';
  try {
    appInstallDir = app.isPackaged ? path.dirname(app.getPath('exe')) : path.resolve(__dirname, '..');
  } catch { appInstallDir = ''; }
  return {
    dbMod: getDb(),
    licenseMod,
    userDataDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    appInstallDir,
    requestRendererFlush
  };
}

function sendBackupProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('backup-progress', payload);
  }
}

// نافذة الاستعادة: صفحة ثابتة لا تحتاج قاعدة بيانات ولا React، تُفتح حين يفشل الإقلاع.
function createRecoveryWindow() {
  const win = new BrowserWindow({
    width: 720,
    height: 640,
    backgroundColor: '#0F172A',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: isDev
    }
  });
  win.__agriRecoveryWindow = true;
  win.loadFile(path.join(__dirname, 'recovery.html')).catch(err => console.error('recovery loadFile error', err));
  win.once('ready-to-show', () => win.show());
  return win;
}

// ── ربط الموبايل: مدير واحد لكل عمر البرنامج، والسيرفر مقفول افتراضيًا ──
let syncManager = null;
function getSyncManager() {
  if (!syncManager) {
    syncManager = createSyncManager({
      // ١١ ديسمبر (بلوكر في تشغيل حقيقي): `getDb()` بترجّع **موديول** db.cjs (كائن فيه الدوال)
      // مش اتصال sqlite — فكل `db().prepare(...)` في syncStore/syncManager كان بيرمي
      // «database.prepare is not a function» والسيرفر ما بيفتحش. الاتصال الحقيقي هو
      // `initDatabase()` (نفس اللي بيستخدمه liveDatabaseForWarnings).
      getDb: () => getDb().initDatabase(),
      userData: app.getPath('userData'),
      getWindow: () => mainWindow
    });
  }
  return syncManager;
}

async function passesCloseDraftGate(win, updating) {
  if (!win || win.isDestroyed()) return false;
  const verdict = await require('./closeProbe.cjs').probeUnsavedWork({
    probe: () => win.webContents.executeJavaScript('window.__AGRI_UNSAVED_WORK__ === true', true)
  });
  const unsaved = verdict === 'unsaved';
  if (!unsaved) return verdict === 'clean';
  if (updating) return false; // An update can never choose to discard a draft.
  const choice = dialog.showMessageBoxSync(win, unsavedCloseDialogOptions());
  return closeDecision(true, choice) !== 'stay';
}

function createWindow() {
  allowWindowClose = false;
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: true,
    backgroundColor: '#0F172A',
    // Band B: الشعار من dist المشحون مرة واحدة (public لم يعد يُشحن مكرراً).
    icon: (() => { const d = path.join(__dirname, '../dist/logo.png'); return require('fs').existsSync(d) ? d : path.join(__dirname, '../public/logo.png'); })(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // ١٢ ديسمبر (قارئ H): النسخة المبنية كانت بتفتح DevTools (Alt ← View ← Toggle Developer
      // Tools) ⇒ أي موظف يشوف تكلفة كل سطر بيع عبر `dbLoad` ويكتب بـ`dbSave`، وقفل الأرباح
      // بيتلغي بالكامل. devTools مقفولة في المبنى، ومفتوحة في التطوير بس.
      devTools: isDev
    },
    autoHideMenuBar: true
  });

  // ١٢ ديسمبر (قارئ H): قائمة التطبيق كانت موجودة في المبنى. بتتشال خالص في المبنى.
  try { if (!isDev) Menu.setApplicationMenu(null); } catch { /* بلا قائمة لو مش مدعومة */ }

  // تحميل المبنى: واحد للنسخة المغلَّفة وللتشغيل غير المغلَّف اللي بلا سيرفر تطوير.
  const loadBuiltApp = () => {
    const indexPath = path.join(__dirname, '../dist/index.html');
    mainWindow.loadFile(indexPath).catch(err => console.error('loadFile error', err));
    mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.error('did-fail-load', code, desc, url);
    });
    mainWindow.webContents.on('render-process-gone', (_e, details) => {
      console.error('render-process-gone', details);
    });
  };

  // فشل تحميل سيرفر التطوير ما بيسيبش نافذة فاضية (واحد للفرعين، مرة واحدة).
  let fellBackToBuild = false;
  const fallBackToBuild = () => {
    if (fellBackToBuild) return;
    fellBackToBuild = true;
    console.error('dev server unreachable — loading dist instead');
    loadBuiltApp();
  };

  // 1.7.47: شاشة تحميل فورية؛ التطبيق نفسه يتحمّل بعد خطوات الإقلاع.
  mainWindow.loadFile(path.join(__dirname, 'loading.html')).catch(() => {});
  mainWindow.__agriLoadApp = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (isDev) {
      mainWindow.loadURL('http://localhost:5173').catch(fallBackToBuild);
      if (process.env.AGRI_DEVTOOLS === '1') mainWindow.webContents.openDevTools({ mode: 'detach' });
      mainWindow.webContents.on('did-fail-load', fallBackToBuild);
    } else {
      loadBuiltApp();
    }
  };

  // ٢٠ ديسمبر (بطء الفتح): النافذة ما تفضلش مخفية لو أول رسم اتأخر لأي سبب —
  // تظهر بعد ٤ ثوانٍ بشاشة «جاري تحميل البيانات...» بدل لا شيء، فالمالك يشوف
  // إن البرنامج بيفتح ومش محتاج يقفله ويعيد فتحه.
  const showFallback = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.isVisible === 'function' && !mainWindow.isVisible()) mainWindow.show();
  }, 4000); markStartup('windowCreatedMs');
  mainWindow.once('ready-to-show', () => { clearTimeout(showFallback); mainWindow.show(); });

  // انتظار تفريغ الكتابة المعلقة إلى SQLite قبل إغلاق النافذة وقاعدة البيانات
  mainWindow.on('close', (e) => {
    if (allowWindowClose || !mainWindow || mainWindow.isDestroyed()) return;
    e.preventDefault();
    if (pendingCloseFlush) return;

    const finalizeClose = (event) => {
      if (event && event.sender && !ipcSenderIsTrusted(event)) return; // R-035
      if (pendingCloseFlush) {
        clearTimeout(pendingCloseFlush);
        pendingCloseFlush = null;
      }
      allowWindowClose = true;
      try { if (dbModule) dbModule.closeDb(); } catch (_) {}
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close();
      }
    };

    const askThenFlush = async () => {
      if (!(await passesCloseDraftGate(mainWindow, false))) return;
      // PC-084 (قرار ١٤ ديسمبر): الإغلاق القسري بعد ٢٫٥ ثانية كان بيقطع استيراداً/نسخة/مسحاً في
      // نصّه ويسيب قاعدة نصف مكتوبة. المهلة بقت **مرنة**: طول ما فيه عملية كتابة شغالة
      // (`isOperationInProgress`) بنستنى ونمدّد، وبعد ما تخلص بنسيب هامش قصير للتفريغ.
      const armForceClose = (delayMs) => {
        if (pendingCloseFlush) clearTimeout(pendingCloseFlush);
        pendingCloseFlush = setTimeout(() => {
          let busy = activeDbSaves > 0;
          try { busy = busy || require('./backupArchive.cjs').isOperationInProgress() === true; } catch { /* */ }
          if (busy) { armForceClose(2000); return; }
          ipcMain.removeListener('app-flush-complete', finalizeClose);
          finalizeClose();
        }, delayMs);
      };
      armForceClose(2500);
      ipcMain.once('app-flush-complete', finalizeClose);
      try {
        mainWindow.webContents.send('app-request-flush-before-close');
      } catch {
        finalizeClose();
      }
    };
    askThenFlush();
  });

  mainWindow.on('closed', () => {
    if (pendingCloseFlush) {
      clearTimeout(pendingCloseFlush);
      pendingCloseFlush = null;
    }
    mainWindow = null;
  });
}

app.on('before-quit', (event) => {
  // PC-084 (قرار ١٤ ديسمبر): `before-quit` كان بيفتح البوابة فوراً، فأي إغلاق من نظام التشغيل
  // أو `app.quit()` بيتخطى بوابة الحفظ. القاعدة: لو فيه عملية كتابة شغالة، **نمنع الخروج**
  // ونستنى (بنعيد المحاولة)، والبوابة ما تتفتحش غير لما الكتابة تخلص.
  let busy = false;
  try { busy = require('./backupArchive.cjs').isOperationInProgress() === true; } catch { busy = false; }
  if (busy && !allowWindowClose) {
    try { event.preventDefault(); } catch { /* ignore */ }
    setTimeout(() => { try { app.quit(); } catch { /* ignore */ } }, 1500);
    return;
  }
  allowWindowClose = true;
  try { if (syncManager) syncManager.stop(); } catch { /* الإغلاق مش محتاج انتظار */ }
  try {
    if (typeof aiVoiceMod.cleanupTempFiles === 'function') aiVoiceMod.cleanupTempFiles();
  } catch { /* ignore */ }
});

function isAllowedAppUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (isDev) { try { return new URL(rawUrl).origin === 'http://localhost:5173'; } catch { return false; } }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'file:') return false;
    const distDir = path.resolve(__dirname, '../dist');
    let targetPath = path.resolve(decodeURIComponent(parsed.pathname.replace(/^\/([A-Za-z]:)/, '$1')));
    try { targetPath = fs.realpathSync(targetPath); } catch { /* غير موجود: الحكم المعجمي */ }
    let realDist = distDir;
    try { realDist = fs.realpathSync(distDir); } catch { /* dist غير مبني */ }
    return targetPath === realDist || targetPath.startsWith(realDist + path.sep);
  } catch {
    return false;
  }
}

app.on('web-contents-created', (_event, contents) => {
  // tip30-طباعة: الطباعة **مش** بتفتح نافذة من الصفحة. `window.open` مرفوض بالكامل:
  // نافذة `about:blank` المفتوحة من الصفحة بتاخد أصل الصفحة الأم، فسكربت جوه HTML التقرير
  // بيوصل لـ`window.opener.document` — وده بيرجّع ثغرة حقن الشعار اللي قفلناها.
  // الطباعة بتروح للعملية الرئيسية عبر IPC، وبتتنفّذ في نافذة مخفية بـ`javascript:false`.
  contents.setWindowOpenHandler(({ url }) => {
    console.warn('Blocked window.open popup attempt:', url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedAppUrl(navigationUrl)) {
      console.warn('Blocked external navigation inside app window:', navigationUrl);
      event.preventDefault();
    }
  });

  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
});

if (gotSingleInstanceLock && gotInstanceLease) {
  app.whenReady().then(async () => {
   try {
    try { if (!isDev) Menu.setApplicationMenu(null); } catch { /* بلا قائمة */ }
    // 1.7.47: النافذة أولًا بشاشة تحميل، ثم كل الشغل التقيل.
    createWindow();
    markStartup('loadingShownMs');
    await new Promise((r) => setImmediate(r));
    runBootIntegrityCheck();
    try { require('./hardwareId.cjs').configureCachePath(path.join(app.getPath('userData'), 'hardware-id-cache.json')); } catch { /* */ }
    { const t = Date.now(); try { await require('./hardwareId.cjs').resolveAsync(); } catch { /* بديل الهوية موجود */ } startupTimings.hardwareMs = Date.now() - t; }
    // PC-004 (قرار المالك ١٥ ديسمبر): هوية الجهاز العشوائية **قبل** أي قراءة بصمة — كل حسابات
    // الترخيص بتقرأ من `licenseMod.getMachineId()`.
    //
    // مسار الترحيل (مقيس في guard-legacy-install-stays-legacy): تثبيت اتحمّل قبل وجود الهوية
    // صفّه فيه بصمة العتاد القديمة. لو مفيش ملف هوية **و** الصف المفعّل بيطابق البصمة القديمة
    // ⇒ `keepLegacy`: البصمة تفضل بصمة العتاد، **وملف الهوية ما بيتكتبش**، والكود المدفوع يفضل
    // شغال زي ما هو. ده مقصود: كود مدفوع شايل البصمة القديمة، فتحويل التثبيت ده لهوية جديدة
    // كان هيقفله. التثبيتات الجديدة (بلا صف) بس هي اللي بتاخد الهوية العشوائية.
    try {
      const identityStore = require('./deviceIdentity.cjs').makeStore(app.getPath('userData'));
      let keepLegacy = false;
      try {
        if (!identityStore.read()) {
          const dbMod = require('./db.cjs');
          const row = typeof dbMod.readStoredLicense === 'function' ? dbMod.readStoredLicense() : null;
          const legacyId = licenseMod.legacyMachineId();
          keepLegacy = !!(row && row.activated && String(row.machineId || '') === legacyId);
        }
      } catch { keepLegacy = false; }
      licenseMod.configureDeviceIdentity(identityStore, { keepLegacy });
    } catch (e) { console.warn('device identity store failed:', e && e.message); }
    // ساعة التجربة على الجهاز قبل أي حكم ترخيص: القاعدة مفتوحة هنا (getDb) فالتصحيح
    // بيسبق قراءة الحالة وقراءة الواجهة، وإلا كل حساب ويندوز كان بيبدأ من تاريخه.
    try { syncDeviceTrialStart(); } catch (e) { console.warn('syncDeviceTrialStart failed:', e && e.message); }
    try { evaluateBootLicenseState(); } catch (e) { console.warn('evaluateBootLicenseState failed:', e && e.message); }
    // ربط الموبايل: لو المحل فعّله قبل كده بيفتح مع البرنامج؛ غير كده ما بيفتحش ولا بيلمس منفذ.
    try { getSyncManager().init().catch((e) => console.warn('sync init failed:', e && e.message)); }
    catch (e) { console.warn('sync init failed:', e && e.message); }
    // AG-P1-س2: مجلدات العمل المؤقتة التي خلّفها إغلاق غير مكتمل تُنظّف مرة عند الإقلاع، قبل أي عمل،
    // ويُترك للمحل سطر واحد يقول ماذا نُظّف. فشل التنظيف لا يمنع الفتح.
    try {
      const cleaned = backupArchive.cleanupStaleStageDirs();
      if (cleaned.removedDirs > 0) {
        const noticePath = path.join(app.getPath('userData'), 'temp-cleanup-notice.json');
        fs.mkdirSync(path.dirname(noticePath), { recursive: true });
        fs.writeFileSync(noticePath, JSON.stringify({ at: new Date().toISOString(), count: cleaned.removedDirs, bytes: cleaned.freedBytes }), 'utf8');
      }
    } catch (e) {
      console.warn('cleanupStaleStageDirs failed:', e && e.message);
    }
    // PC-031 (قرار ١٤ ديسمبر): مفيش نسخة قاعدة خام دائمة. أي نسخة «ما قبل استيراد» خلّفها تشغيل
    // سابق (ومعاها -wal/-shm يتيمة) تتمسح عند الإقلاع قبل أي عمل. فشل التنظيف ما يمنعش الفتح.
    try {
      const purged = getDb().purgeStalePreImportBackups();
      if (purged && purged.removed > 0) console.log('[startup] اتمسحت', purged.removed, 'نسخة قاعدة مؤقتة قديمة');
    } catch (e) {
      console.warn('purgeStalePreImportBackups failed:', e && e.message);
    }
    const isMediaPermissionAllowed = (originUrl, permission, details) => {
      if (permission !== 'media') return false;
      const reqUrl = details?.requestingUrl || originUrl || '';
      if (!isAllowedAppUrl(reqUrl)) return false;
      if (Array.isArray(details?.mediaTypes) && details.mediaTypes.length > 0) {
        if (details.mediaTypes.includes('video')) return false;
        if (!details.mediaTypes.includes('audio')) return false;
      }
      return true;
    };

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const origin = webContents?.getURL?.() || '';
      const allowed = isMediaPermissionAllowed(origin, permission, details);
      if (!allowed) {
        console.warn('Denied permission request:', permission, details?.requestingUrl || origin, details?.mediaTypes);
      }
      callback(allowed);
    });

    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const origin = details?.requestingUrl || requestingOrigin || webContents?.getURL?.() || '';
      if (permission !== 'media') return false;
      return isAllowedAppUrl(origin);
    });

    // Init SQLite early
    try {
      getDb();
    } catch (e) {
      dbInitError = e?.message || 'فشل فتح قاعدة البيانات';
      console.error('DB init error:', e);
    }

    if (dbInitError) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
      createRecoveryWindow();
    } else if (mainWindow && mainWindow.__agriLoadApp) {
      markStartup('bootStepsMs'); persistStartupTimings();
      mainWindow.__agriLoadApp();
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) { createWindow(); if (mainWindow && mainWindow.__agriLoadApp) mainWindow.__agriLoadApp(); }
    });
    try {
      const trustedUpdateBoot = integrityResult.checked && integrityResult.ok && !integrityResult.degraded;
      require('./updates/desktop.cjs').startDesktopUpdates(() => mainWindow, () => passesCloseDraftGate(mainWindow, true), trustedUpdateBoot, async () => {
        const dbMod = getDb();
        const dest = require('node:path').join(app.getPath('userData'), 'pre-update-backup.db');
        await dbMod.createConsistentSnapshot(dest);
        return true;
      });
    }
    catch (e) { console.error('Desktop updater disabled:', e?.message); }

    const runAutoBackupCheck = async () => {
      if (dbInitError) return;
      try {
        const result = await backupMod.maybeRunAutoBackupAsync(getBackupContext(), {
          onProgress: sendBackupProgress,
          // A8: تفضيلات الواجهة الحقيقية المحفوظة من الشاشة، لا افتراضيات.
          uiPreferences: backupMod.readCachedUiPreferences(app.getPath('userData'))
        });
        if (result.ran && result.success) {
          console.log('✔ نسخة احتياطية تلقائية (فحص تلف SHA-256):', result.filePath);
          try { backupMod.recordAutoBackupSuccess(app.getPath('userData')); } catch { /* ignore */ }
        } else if (result.error) {
          console.warn('⚠️ تنبيه النسخ الاحتياطي التلقائي:', result.error);
          // ص8: فشل النسخ التلقائي كان بيتكتب في اللوج وبس — مفيش شاشة بتقراه. المحل يمشي
          // شهور من غير نسخة وهو فاكر إن فيه. الحالة بتتخزَّن في إعداد النسخ نفسه، والداشبورد بيقراها.
          // حالة «قديمة» من فشل مزامنة الشاشة مكتوبة أصلًا باسمها وتاريخها — لا تُطمس.
          if (!result.stale) {
            try { backupMod.recordAutoBackupFailure(app.getPath('userData'), result.error); } catch { /* الحالة مش حرجة زي الفشل نفسه */ }
          }
        }
      } catch (e) {
        console.error('خطأ في النسخ الاحتياطي التلقائي:', e.message);
        try { backupMod.recordAutoBackupFailure(app.getPath('userData'), e && e.message ? e.message : 'خطأ غير معروف'); } catch { /* ignore */ }
      }
    };
    setTimeout(runAutoBackupCheck, 15000);
    setInterval(runAutoBackupCheck, 30 * 60 * 1000);
   } catch (bootError) {
    // أي رمي في خطوات الإقلاع يفتح نافذة الاسترداد — مش خروج صامت ولا تعليق
    // على شاشة تحميل للأبد.
    console.error('Boot failed, opening recovery window:', bootError);
    dbInitError = (bootError && bootError.message) || 'فشل إقلاع البرنامج';
    try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); } catch { /* */ }
    try { createRecoveryWindow(); } catch (e) { console.error('recovery window failed:', e); }
   }
  });
}

app.on('window-all-closed', () => {
  try { if (dbModule) dbModule.closeDb(); } catch (_) {}
  try { if (instanceLease && instanceLease.release) instanceLease.release(); } catch (_) {}
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  try { if (instanceLease && instanceLease.release) instanceLease.release(); } catch (_) {}
});

// ── IPC: System ──
ipcMain.on('show-message-sync', (event, message) => {
  if (!ipcSenderIsTrusted(event)) { event.returnValue = false; return; } // R-035
  dialog.showMessageBoxSync(mainWindow || undefined, {
    type: 'info',
    title: 'Agri Plus',
    message: String(message || ''),
    buttons: ['حسناً'],
    noLink: true
  });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    mainWindow.webContents.focus();
  }
  event.returnValue = true;
});

ipcMain.on('show-confirm-sync', (event, payload) => {
  if (!ipcSenderIsTrusted(event)) { event.returnValue = false; return; } // R-035
  // tip30-٧ (حكم المالك، 11 ديسمبر): كان defaultId: 0 يعني Enter = «نعم» = حذف استلام بضاعة.
  // دلوقتي الافتراضي هو الآمن في أي حوار: Enter وEsc بيلغوا. وأزرار الخطر بتقول اللي هيحصل
  // («احذف»/«إلغاء») بدل «نعم»/«لا»، والنوع warning مش question.
  const p = payload && typeof payload === 'object' ? payload : { message: payload };
  const danger = p.danger === true;
  const result = dialog.showMessageBoxSync(mainWindow || undefined, {
    type: danger ? 'warning' : 'question',
    title: 'Agri Plus',
    message: String(p.message || ''),
    detail: p.detail ? String(p.detail) : undefined,
    buttons: danger ? ['احذف', 'إلغاء'] : ['تأكيد', 'إلغاء'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    mainWindow.webContents.focus();
  }
  event.returnValue = result === 0;
});

/**
 * بوابة التصدير (A2/A11، سياسة المالك المعتمدة ١٨ ديسمبر): بيانات العميل مش مقفولة —
 * التصدير مفتوح بعد انتهاء الترخيص في كل المسارات (Excel/CSV في الواجهة، JSON، الأرشيف،
 * PDF/الطباعة، النسخة الاحتياطية) والحكم الواحد هو `canBackupExport` من آلة الحالة.
 * قفل الاستخدام (`locked`/`canWrite`) حكم مستقل ولسه شغال على الكتابة والمساعد.
 */

/** XLSX33-23: رسالة الخطأ للمحل عربية دائمًا — النص الخام (إنجليزي/تقني/مسارات)
 * يروح للسجل بس. الرسائل العربية المقصودة من طبقة البيانات تمر كما هي. */
function safeErrorMessage(err, fallback) {
  const raw = String((err && err.message) || err || '').trim();
  try { if (raw) console.error('[ipc]', raw, (err && err.code) || ''); } catch { /* */ }
  if (raw && /[\u0600-\u06FF]/.test(raw)) {
    // XLSX33-23: رسالة عربية حاملة رمزًا تقنيًا (ERR_OSSL_BAD_DECRYPT
    // وأخواته) أو مسار ملف — الرمز/المسار يتشال والرسالة العربية تفضل،
    // والتفاصيل الكاملة في السجل وحده.
    const cleaned = raw
      .replace(/\bERR_[A-Z0-9_]+\b/g, '')
      .replace(/\bSQLITE_[A-Z0-9_]+\b/g, '')
      .replace(/\bE(?:NOENT|ACCES|PERM|NOSPC|INVAL|ISDIR|NOTDIR|PIPE|CONNREFUSED|CONNRESET|TIMEDOUT|AGAIN|BUSY|EXIST|FBIG|IO|LOOP|NAMETOOLONG|NOMEM|ROFS|SRCH|TXTBSY|XDEV)\b/g, '')
      .replace(/[A-Za-z]:\\[^\s'"]*/g, '')
      .replace(/\/(?:home|Users|tmp|var|etc)\/[^\s'"]*/g, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([،.:؛])/g, '$1')
      .trim();
    if (cleaned && /[\u0600-\u06FF]/.test(cleaned)) return cleaned;
  }
  return fallback || 'حصل خطأ غير متوقع — لم يُنفَّذ الطلب ولم تُمس بياناتك. أعد المحاولة.';
}

function licenseExportRefusal() {
  let gate = null;
  try { gate = getDb().licenseGate ? getDb().licenseGate() : null; } catch (e) { gate = null; }
  if (!gate || gate.canBackupExport !== false) return null;
  return {
    success: false,
    canceled: false,
    licenseReadOnly: true,
    licenseState: gate.state,
    error: 'التصدير متوقف مؤقتاً — ادخل كود التفعيل من صفحة الإعدادات.'
  };
}

/** قفل الاستخدام للمساعد: قراءة بيانات الشغل من المساعد استعمال، مش تصدير ملف للعميل. */
function licenseUseRefusal() {
  let gate = null;
  try { gate = getDb().licenseGate ? getDb().licenseGate() : null; } catch (e) { gate = null; }
  if (!gate || !gate.locked) return null;
  return {
    success: false,
    canceled: false,
    licenseReadOnly: true,
    licenseState: gate.state,
    error: 'الترخيص مقفول — الاستخدام متوقف لحد ما يتفعّل البرنامج من صفحة الإعدادات. التصدير والنسخة الاحتياطية شغالين.'
  };
}

/**
 * AGP-157 (مقاس المشرف ١١:٣١): ٦٠ `ipcMain.handle` وصفر تحقق من `event.senderFrame`.
 * أي إطار محمَّل في النافذة (إعلان، رابط، iframe، محتوى جاي من ملف مستورد) كان يقدر ينادي
 * `dbSave` و`authClearAllData` و`dbImportJson`. القاعدة: كل قناة IPC بتتحقق من مصدر النداء
 * قبل أي شغل — الإطار لازم يكون إطار التطبيق نفسه (ملف داخل مجلد البرنامج، أو سيرفر التطوير
 * على localhost وقت التطوير غير المحزَّم). غير كده النداء بيترفض برسالة مسمّاة.
 *
 * ملاحظة مقصودة: نداء مباشر بدون `senderFrame` (اختبارات بتستدعي المعالج بنفسها) بيمرّ —
 * الـElectron دايماً بيبعت `senderFrame` في النداء الحقيقي، فالحالة دي مش موجودة في التشغيل.
 */
function ipcSenderIsTrusted(event) {
  try {
    if (mainWindow && !mainWindow.isDestroyed() && event && event.sender && event.sender !== mainWindow.webContents) return false;
    const frame = event && (event.senderFrame || null);
    if (!frame) {
      // نداء غير ناتج عن IPC (اختبار/تشخيص داخلي) — مفيش إطار يتحقق منه
      return !(event && event.sender);
    }
    const url = String(frame.url || '');
    if (!url) return false;
    if (url.startsWith('file://')) {
      const filePath = path.resolve(require('url').fileURLToPath(url));
      const allowed = [path.resolve(__dirname, '../dist/index.html'), path.resolve(__dirname, 'recovery.html')];
      return allowed.includes(filePath);
    }
    // سيرفر التطوير وقت التطوير بس — النسخة المحزَّمة ما بتقبلش غير ملفاتها
    if (!app.isPackaged && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) return true;
    return false;
  } catch { return false; }
}

const RECOVERY_CHANNELS = new Set(['db-recovery-options', 'db-recover-from-file', 'db-recovery-pick-file', 'db-recovery-inspect-file', 'db-recover-from-archive', 'db-init-status']);
function handle(channel, fn) {
  // البوابة **متزامنة** زي المعالجات الأصلية: الرد بيتحول Promise كان بيخلّي أي معالج بيرجّع
  // قيمة متزامنة (مثل `license-validate`) يرجع Promise، والواجهة تقرا `undefined`.
  ipcMain.handle(channel, (event, ...args) => {
    const senderUrl = String(event && event.senderFrame && event.senderFrame.url || '');
    if (!ipcSenderIsTrusted(event) || (senderUrl.includes('recovery.html') && !RECOVERY_CHANNELS.has(channel))) {
      return {
        success: false,
        error: 'طلب من إطار غير موثوق — اترفض. القنوات بتتقبل النداء من شاشة البرنامج بس.',
        message: 'طلب من إطار غير موثوق — اترفض. القنوات بتتقبل النداء من شاشة البرنامج بس.'
      };
    }
    return fn(event, ...args);
  });
}

handle('print-to-pdf', async (_event, pageSpec) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  if (!mainWindow || mainWindow.isDestroyed()) return { success: false };
  try {
    const pdf = await mainWindow.webContents.printToPDF({
      printBackground: true,
      landscape: !!(pageSpec && pageSpec.orientation === 'landscape'),
      pageSize: 'A4'
    });
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: 'report.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };
    fs.writeFileSync(filePath, pdf);
    const verified = verifyWrittenReportFile(filePath, 'pdf');
    if (!verified.ok) return { success: false, message: verified.error };
    return { success: true, path: filePath, fileSize: verified.fileSize, verified: true };
  } catch (e) {
    return { success: false, error: safeErrorMessage(e) };
  }
});

// تصدير محتوى تقرير HTML مُجهَّز مسبقاً (كشوف الحساب والتقارير) إلى ملف PDF حقيقي
// على القرص، مع مربع حوار "اختر مكان الحفظ" الأصلي لنظام التشغيل. منفصل عمداً عن
// print-to-pdf أعلاه (الذي يطبع محتوى النافذة الرئيسية نفسها فقط).
// ص15: نفس تنضيف `sanitizeReportFileName` في src/lib/pdf.ts — نسخة العملية الرئيسية، عشان
// أي مصدر تاني يقدر يبعت اسم فيه شرطة مائلة. الاسم اللي في الحوار = اللي على القرص.
const REPORT_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
function sanitizeReportFileName(raw, fallback = 'تقرير') {
  let base = String(raw == null ? '' : raw);
  base = base.replace(/[\u0000-\u001f\u007f]/g, '');
  base = base.replace(/[\\/:*?"<>|]/g, '-');
  base = base.replace(/\s+/g, ' ').replace(/-{2,}/g, '-').trim();
  base = base.replace(/[.\s]+$/g, '');
  if (/\.pdf$/i.test(base)) base = base.slice(0, -4).replace(/[.\s]+$/g, '');
  if (REPORT_RESERVED_NAMES.test(base)) base = '_' + base;
  if (!base) base = fallback;
  if (Array.from(base).length + 4 > 80) base = Array.from(base).slice(0, 76).join('').replace(/[.\s]+$/g, '');
  if (!base) base = fallback;
  return base + '.pdf';
}

function withReportCsp(html) {
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; font-src data:">';
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + csp) : csp + html;
}
// متوسط ٢٢: تحقق بنيوي حقيقي من ملف تقرير مكتوب على القرص (PDF: ترويسة/
// EOF/startxref/كتالوج/صفحة — Excel: دليل ZIP ومصنف وورقة مقروءة)،
// لا بصمة صيغة فقط. بلا هذا لا علامة نجاح ولا واتساب.
const { verifyWrittenReportFile } = require('./reportFileVerify.cjs');
// حفظ ملف تقرير ثنائي (Excel) بحوار نظام + كتابة + تحقق قبل النجاح.
handle('save-report-binary', async (_event, base64, suggestedFileName) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  try {
    const name = String(suggestedFileName || 'تقرير.xlsx').replace(/[\\/:*?"<>|]/g, '-');
    if (!/\.xlsx$/i.test(name)) return { success: false, message: 'صيغة ملف غير مسموحة — Excel فقط.' };
    const buf = Buffer.from(String(base64 || ''), 'base64');
    if (!buf.length || buf.length > 64 * 1024 * 1024) {
      return { success: false, message: 'حجم ملف الإكسل غير صالح — لم يُصدَّر شيء.' };
    }
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: name,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };
    fs.writeFileSync(filePath, buf);
    const verified = verifyWrittenReportFile(filePath, 'xlsx');
    if (!verified.ok) return { success: false, message: verified.error };
    return { success: true, path: filePath, fileSize: verified.fileSize, verified: true };
  } catch (e) {
    return { success: false, message: safeErrorMessage(e) };
  }
});
handle('reveal-file', async (_event, filePath) => {
  try {
    const target = String(filePath || '');
    if (!target || !fs.existsSync(target)) return { success: false, error: 'الملف مش موجود.' };
    shell.showItemInFolder(target);
    return { success: true };
  } catch (e) { return { success: false, error: safeErrorMessage(e) }; }
});
handle('export-html-to-pdf', async (_event, htmlContent, suggestedFileName, pageSpec) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  let hiddenWin = null;
  let tmpFilePath = null;
  try {
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: sanitizeReportFileName(suggestedFileName || 'report.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };

    if (typeof htmlContent !== 'string' || htmlContent.length > 20 * 1024 * 1024) return { success: false, error: 'محتوى التقرير أكبر من 20 ميجا — قلّل الفترة أو صدّر على دفعات. لم يُطبع ولم يُصدَّر شيء.', message: 'محتوى التقرير أكبر من 20 ميجا — قلّل الفترة أو صدّر على دفعات. لم يُطبع ولم يُصدَّر شيء.' };
    tmpFilePath = path.join(app.getPath('temp'), `agriplus-export-${require('node:crypto').randomUUID()}.html`);
    fs.writeFileSync(tmpFilePath, withReportCsp(htmlContent), { encoding: 'utf8', flag: 'wx' });

    hiddenWin = new BrowserWindow({
      show: false,
      // tip30-طباعة: `javascript:false` بيمنع المحرّك من تشغيل أي سكربت في HTML التقرير خالص.
      // `sandbox` بيمنع الوصول لـNode، **مش تنفيذ السكربت** — مقيس: onerror كان بيغيّر document.title.
      // التهريب في pdf.ts خط دفاع تاني، مش الأول.
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false, devTools: false }
    });
    await hiddenWin.loadFile(tmpFilePath);

    const pdfBuffer = await hiddenWin.webContents.printToPDF({
      printBackground: true,
      landscape: !!(pageSpec && pageSpec.orientation === 'landscape'),
      // بند 14: ورقة الفاتورة بتبعت مقاسها بالميكرون (A4 · A5 · رول ٨٠ مم بطول محسوب).
      // أي تقرير تاني ما بيبعتش `pageSpec`، فبياخد 'A4' زي الأول بالظبط.
      // **مش بنستخدم `preferCSSPageSize`**: مقيس على الشجرة إنه بيضيف هامش `@page`
      // فوق هامش الـbody، فكل التقارير كانت هتطلع بهامش ٢٢ مم بدل ١٠ (شوف README الملف).
      // ١١ ديسمبر: الميكرون بيتحوّل لبوصة **هنا**، لأن `printToPDF` بياخد بوصة. كان بيتبعت
      // ميكرون فالصفحة تطلع ٢١٠٬٠٠٠ بوصة والملف مش قابل للطباعة.
      pageSize: pdfPageSize(pageSpec),
      margins: { top: 0, bottom: 0, left: 0, right: 0 }
    });
    fs.writeFileSync(filePath, pdfBuffer);
    // متوسط ٢٢: لا نجاح قبل إعادة قراءة الملف من القرص (%PDF + حجم).
    const verified = verifyWrittenReportFile(filePath, 'pdf');
    if (!verified.ok) return { success: false, message: verified.error };
    return { success: true, path: filePath, fileSize: verified.fileSize, verified: true };
  } catch (e) {
    return { success: false, message: e.message };
  } finally {
    if (hiddenWin && !hiddenWin.isDestroyed()) hiddenWin.destroy();
    if (tmpFilePath) { try { fs.unlinkSync(tmpFilePath); } catch { /* ignore */ } }
  }
});

// tip30-طباعة: الطباعة تمرّ من هنا بنفس مسار التصدير (نافذة مخفية، javascript:false)،
// بدل `window.open` من الصفحة — اللي كان مرفوضاً في النسخة المغلّفة فزرار الطباعة ما كانش بيطبع.
handle('print-html-report', async (_event, htmlContent, pageSpec) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  let hiddenWin = null;
  let tmpFilePath = null;
  try {
    if (typeof htmlContent !== 'string' || htmlContent.length > 20 * 1024 * 1024) return { success: false, error: 'محتوى التقرير أكبر من 20 ميجا — قلّل الفترة أو صدّر على دفعات. لم يُطبع ولم يُصدَّر شيء.', message: 'محتوى التقرير أكبر من 20 ميجا — قلّل الفترة أو صدّر على دفعات. لم يُطبع ولم يُصدَّر شيء.' };
    tmpFilePath = path.join(app.getPath('temp'), `agriplus-print-${require('node:crypto').randomUUID()}.html`);
    fs.writeFileSync(tmpFilePath, withReportCsp(htmlContent), { encoding: 'utf8', flag: 'wx' });
    hiddenWin = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false, devTools: false }
    });
    // M21: المستمع قبل التحميل، وبلا تأخير ثابت — جاهزية الخطوط بمهلة قصوى فقط.
    const loaded = new Promise((resolve) => hiddenWin.webContents.once('did-finish-load', resolve));
    await hiddenWin.loadFile(tmpFilePath);
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 3000))]);
    try {
      await Promise.race([
        hiddenWin.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(() => true) : true'),
        new Promise((r) => setTimeout(r, 1500))
      ]);
    } catch { /* الخطوط لا تمنع الطباعة */ }
    const printed = await new Promise((resolve) => {
      // M19: مقاس الورقة نفسه في الطباعة المباشرة كما في PDF (ميكرون).
      const size = pageSpec && Number(pageSpec.widthMicrons) > 0 && Number(pageSpec.heightMicrons) > 0
        ? { width: Math.round(Number(pageSpec.widthMicrons)), height: Math.round(Number(pageSpec.heightMicrons)) }
        : 'A4';
      hiddenWin.webContents.print({ silent: false, printBackground: true, landscape: !!(pageSpec && pageSpec.orientation === 'landscape'), pageSize: size }, (success, failureReason) => {
        // M20: نجاح/إلغاء/خطأ حالات مميزة.
        const canceled = !success && /cancel/i.test(String(failureReason || ''));
        resolve({ success, canceled, failureReason: failureReason || null, message: success ? null : (canceled ? 'أُلغيت الطباعة — لم يُطبع شيء.' : ('تعذّرت الطباعة: ' + (failureReason || 'سبب غير معروف'))) });
      });
    });
    return printed;
  } catch (e) {
    return { success: false, message: e.message };
  } finally {
    if (hiddenWin && !hiddenWin.isDestroyed()) setTimeout(() => { try { hiddenWin.destroy(); } catch { /* ignore */ } }, 1500);
    if (tmpFilePath) { try { fs.unlinkSync(tmpFilePath); } catch { /* ignore */ } }
  }
});

handle('focus-window', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    mainWindow.webContents.focus();
  }
  return true;
});

handle('get-machine-id', () => licenseMod.getMachineId());

// ١٢ ديسمبر (مراجعة 1.7.33): الحافظة — قراءة بس، وبترجّع نص فاضي لو مفيش حاجة (مش خطأ).
handle('read-clipboard-text', () => {
  try {
    const { clipboard } = require('electron');
    return { ok: true, text: String(clipboard.readText() || '') };
  } catch (e) {
    return { ok: false, text: '', error: safeErrorMessage(e) };
  }
});

// نسخ معرّف الجهاز ورسالة التفعيل من العملية الرئيسية أيضًا؛ navigator.clipboard
// غير مضمونة داخل Electron/file:// وكانت تجعل زري «نسخ» و«تجهيز الرسالة» صامتين.
handle('write-clipboard-text', (_event, text) => {
  try {
    const value = String(text || '');
    if (!value) return { ok: false, error: 'empty' };
    const { clipboard } = require('electron');
    clipboard.writeText(value);
    return { ok: clipboard.readText() === value };
  } catch (e) {
    return { ok: false, error: safeErrorMessage(e) };
  }
});

/**
 * A5: حكم الصف المخزَّن وحده (نفس حساب الإقلاع) — محاولة كود غلط ما تمسّش
 * `licenseValid`/شارة التجربة لمحل دافع. الرد على الرفض بيحمل الحكم ده، مش حكم المحاولة.
 */
function storedLicenseState(record, liveIntegrity) {
  let storedLicense = null;
  try { storedLicense = getDb().readStoredLicense(); } catch { storedLicense = null; }
  let storedVerification = null;
  if (storedLicense && storedLicense.activated) {
    const storedCode = String(storedLicense.licenseCode || '').trim();
    storedVerification = storedCode
      ? licenseMod.isStoredLicenseValidForDevice(storedCode)
      : { valid: false, reason: 'code_missing' };
    storedVerification = activationExpiry.rowGoverns(storedVerification, storedLicense.expiresAt, Date.now());
  }
  let trialStart = null;
  try {
    const r = getDb().liveDatabase().prepare("SELECT value FROM meta WHERE key = 'trial_start'").get();
    trialStart = r ? r.value : null;
  } catch { trialStart = null; }
  let firstSeenAt = null;
  try {
    const r = getDb().liveDatabase().prepare("SELECT value FROM meta WHERE key = 'first_seen_at'").get();
    firstSeenAt = r ? r.value : null;
  } catch { firstSeenAt = null; }
  const currentMachineId = licenseMod.getMachineId();
  const built = licenseStateMod.licenseStateInput({
    trialStart,
    firstSeenAt,
    integrityResult: liveIntegrity,
    record,
    machineIdHash: machineIdHashOf(currentMachineId),
    storedLicense: storedLicense
      ? { activated: !!storedLicense.activated, type: storedLicense.type || 'trial', expiresAt: storedLicense.expiresAt || null, machineId: storedLicense.machineId || '', hwFingerprint: storedLicense.hwFingerprint || null, legacyPaidAt: storedLicense.legacyPaidAt || null, machineIdHash: storedLicense.machineIdHash || null, lastSeenAt: (() => { try { return require('./db.cjs').readLicenseLastSeen(); } catch { return (record && record.lastSeenAt) || null; } })() }
      : null,
    now: (() => { try { return require('./db.cjs').trialHighWaterNow(); } catch { return Date.now(); } })(),
    currentMachineId,
    currentHwFingerprint: licenseMod.getHardwareFingerprint(),
    verification: storedVerification
  });
  return licenseStateMod.evaluateLicenseState(built.input);
}

handle('license-validate', (_, code, machineId) => {
  // M-43/LIC-05: كل تحقق بيسجّل آخر وقت متشوف — ده اللي بيكشف رجوع الساعة في الإقلاع الجاي.
  try { require('./db.cjs').touchLicenseLastSeen(Date.now()); } catch { /* الحكم مش متوقف على التسجيل */ }
  // W3: بصمة العملية الرئيسية دايماً؛ أي بصمة جاية من الواجهة تتجاهل صراحةً.
  const idRes = licenseStateMod.resolveValidationMachineId(machineId, licenseMod.getMachineId());
  // ١٦ ديسمبر: البصمة الأساسية بقت بصمة العتاد (بتفضل بعد الفورمات)، والتحقق بيمشي على كل
  // بصمة **محسوبة من الجهاز ده** — فالكود القديم اللي على هوية DPAPI لسه بيتقبل على نفس الجهاز.
  let verified = licenseMod.verifyLicenseCodeForDevice(code);
  const record = readLicenseRecord();
  // M-41: اسم الجهاز اتغيّر على نفس العتاد ⇒ الكود مش «لجهاز تاني»، ده نفس الجهاز باسم جديد.
  // بنقبله ونربط الصف بالاسم الحالي (والحالة تفضل `needs_reactivation` بمهلة 14 يوم، مش رفض قاطع).
  let storedHwFingerprint = null;
  try { storedHwFingerprint = (getDb().readStoredLicense() || {}).hwFingerprint || null; } catch { storedHwFingerprint = null; }
  const nameChange = licenseStateMod.deviceNameChangeVerdict({
    verification: verified,
    storedHwFingerprint,
    currentHwFingerprint: licenseMod.getHardwareFingerprint()
  });
  if (nameChange.applied) {
    verified = { ...verified, valid: true, reason: 'code_valid', deviceNameChanged: true };
  }
  // قبول البصمة القديمة مرة واحدة: الفرع اللي في آلة الحالة (`acceptOldFingerprint`) كان موجود
  // ومش موصول. بنوصّله هنا: البصمة الخام القديمة محفوظة في السجل، والكود بيتحقق لها هي، ومرة واحدة
  // بس (`oldAcceptedAt`). التفرقة بسبب مسمّى من verifyLicenseCode، مش بنص عربي.
  // PC-005 (قرار ١٤ ديسمبر): السجل المنسوخ ما يقبلش على جهاز تاني ولا مرة. المرساة في مجلد
  // الحالة المشترك على مستوى الجهاز (مش جوه مجلد المستخدم)، فما بتتنسخش مع الشخصية.
  let anchorVerdict = { allow: false, reason: 'anchor_error', writeAnchor: null, keepAnchor: true };
  try {
    const anchorDir = sharedStateDirMod.sharedStateDir({ packaged: app.isPackaged });
    const anchor = deviceAnchorMod.readAnchor(anchorDir);
    anchorVerdict = deviceAnchorMod.anchorDecision({
      anchor,
      record,
      currentMachineId: idRes.machineId
    });
    if (anchorVerdict.writeAnchor) deviceAnchorMod.writeAnchor(anchorDir, anchorVerdict.writeAnchor);
  } catch { /* المرساة مش قارئة: القبول القديم يفضل مرفوض (أأمن ناحية) */ }
  const oldAccepted = oldFingerprint.acceptOnce({
    verify: licenseMod.verifyLicenseCode,
    code,
    record,
    verification: verified,
    anchor: (() => { try { return deviceAnchorMod.readAnchor(sharedStateDirMod.sharedStateDir({ packaged: app.isPackaged })); } catch { return null; } })(),
    currentMachineId: idRes.machineId
  });
  if (oldAccepted.accepted) verified = oldAccepted.verification;
  // بند 19: الكود مش بيموت بتاريخ توليده، فالدليل اللي بيمنع إعادة استعماله هو الصف: نفس الكود
  // على نفس الجهاز ومدته خلصت ⇒ مرفوض بالاسم، برسالة بتقول السبب مش بتتهم العميل.
  if (verified.valid) {
    try {
      const storedRow = getDb().readStoredLicense(); // شكل camelCase: activated/expiresAt/licenseCode/activatedAt
      // القاعدة في `licenseReuse.cjs` عشان تتقاس لوحدها: المنع بس لما الصف موثوق (تاريخ التفعيل
      // مسجَّل). صف قديم بلا تاريخ تفعيل تاريخه من الحمولة ⇒ ما يمنعش العميل من كوده المدفوع.
      const verdict = require('./licenseReuse.cjs').reuseVerdict({ storedRow, incomingCode: code, durationDays: verified.durationDays, nowMs: Date.now() });
      // ترحيل ناقص (صف انتهاؤه من تاريخ الإصدار وعميل فعّله مؤخراً): الكود بيتقبل **مرة واحدة**،
      // والصف بيتكتب عليه أساس 'activation' بانتهاء محسوب من التفعيل — بعدها القاعدة العادية بتحكم.
      if (verdict.migrateToActivation) {
        try {
          const raw = getDb().initDatabase();
          raw.prepare("UPDATE license SET expiry_basis='activation', expires_at=? WHERE id=1 AND (expiry_basis IS NULL OR expiry_basis <> 'activation')")
            .run(verdict.reanchoredExpiresAt);
          // ١٥ ديسمبر: الكتابة دي SQL خام على جدول مختوم — بتسيب الختم على الملف القديم، وأول
          // حفظ بعدها يترفض «البيانات اتغيّرت من برّه البرنامج» (نفس عيب صف الترخيص). بنجدّد
          // الختم بعدها فوراً.
          try { getDb().resignDbSeal(); } catch { /* الختم هيتجدد في الحفظ الجاي */ }
        } catch (e) { console.warn('تعذّر ترحيل أساس الانتهاء:', e && e.message); }
      }
      if (verdict.blocked) {
        verified = {
          ...verified,
          valid: false,
          reason: 'code_already_used',
          message: 'الكود ده اتفعّل قبل كده على الجهاز ده وانتهت مدته. محتاج كود جديد من المورّد.'
        };
      }
    } catch (e) { /* صف مش مقروء: التحقق زي ما هو */ }
  }
  const codeStatus = licenseStateMod.codeStatusFrom(verified);
  const expiryStatus = (verified.reason === 'code_expired' || verified.reason === 'code_already_used') ? 'expired' : (verified.valid ? 'valid' : 'unknown');
  const liveIntegrity = currentIntegrity();
  // A5: كود صالح = حكم المحاولة؛ كود مرفوض = حكم الصف المخزَّن زي ما هو (محل دافع يفضل valid،
  // ومحل منتهي يفضل expired، وتجربة شغالة تفضل شغالة) — المحاولة ما بتغيّرش حالة الجهاز.
  const state = verified.valid
    ? licenseStateMod.evaluateLicenseState({
      integrity: licenseStateMod.integrityInput(liveIntegrity),
      fingerprint: measuredFingerprint(record),
      expiry: { status: 'valid' },
      record,
      acceptOldFingerprint: oldAccepted.accepted
    })
    : storedLicenseState(record, liveIntegrity);
  // إذا فشل فحص سلامة الملفات، نرفض أي تفعيل بشكل حازم (fail-closed).
  if (state.state === 'tampered') {
    return { valid: false, state: state.state, canRead: state.canRead, canWrite: state.canWrite, canBackupExport: state.canBackupExport, message: state.message };
  }
  // حالة الجهاز (state) مفصولة عن حالة الكود (codeStatus) — بند 9. قبل كده كان المفتاح
  // state بيتكتب مرتين بلغتين مختلفتين في نفس الكائن، فآخر واحد بيكسب.
  const reportedState = state.state;
  const recordPatch = { ...(state.recordPatch || {}) };
  if (expiryStatus === 'expired') recordPatch.lastExpiryStatus = 'expired';
  else if (verified.valid) recordPatch.lastExpiryStatus = 'valid';
  if (verified.valid) {
    // كود صالح للجهاز الحالي = البصمة المقبولة بقت هي الحالية، والمهلة والقبول القديم بيتنضفوا.
    const currentMachineId = licenseMod.getMachineId();
    if (record.machineIdHash !== machineIdHashOf(currentMachineId)) {
      recordPatch.machineId = currentMachineId;
      recordPatch.machineIdHash = machineIdHashOf(currentMachineId);
      recordPatch.firstDifferedAt = null;
    }
    // دليل الصف بيتحفظ في السجل كمان (حكم 11 ديسمبر): لو القاعدة اتبدلت أو الصف ضاع،
    // الإقلاع بيعيد بناءه من هنا. نفس مجلد التعريف (0600)، والكود مربوط بالجهاز.
    recordPatch.licenseCode = String(code || '').replace(/\s+/g, '');
    recordPatch.licenseType = verified.type || 'permanent';
    // مؤقت — بيتصحّح من الصف بعد كتابته تحت. تاريخ الحمولة بيبقى ماضي لكود اتولّد قبل أيام
    // (باتش 19 خلّى المدة تبدأ من التفعيل)، وكتابة تاريخ ماضي في السجل فخّ لأي قارئ جاي.
    recordPatch.licenseExpiresAt = verified.expiresAt || null;
    recordPatch.licenseActivatedAt = new Date().toISOString();
  }
  // صف الترخيص بيتكتب من هنا كمان، مش بس من حفظ الواجهة (حكم 19:41): الكود اتحقق لنفس الجهاز،
  // فالدفع لازم يتسجّل حتى لو حفظ الواجهة فشل. فشل الكتابة بيتسمّى وما بيتقالش نجاح.
  let licenseRowPersisted = true;
  if (verified.valid) {
    try {
      const liveDb = getDb();
      licenseRowPersisted = typeof liveDb.writeVerifiedLicenseRow === 'function'
        ? liveDb.writeVerifiedLicenseRow(verified, verified.matchedMachineId || idRes.machineId, String(code || '').replace(/\s+/g, ''), recordPatch.licenseActivatedAt || null)
        : false;
    } catch (e) {
      console.warn('تعذّر حفظ صف الترخيص بعد التحقق:', e && e.message);
      licenseRowPersisted = false;
    }
  }
  // بند 23: تاريخ الانتهاء في السجل لازم يطابق الصف — الصف هو اللي بيحكم، والحمولة بتحمل مدة
  // الكود مش تاريخ الترخيص. من غير كده السجل بيقول «منتهي 2026-12-09» والصف «ساري 2026-12-19»،
  // وأي قارئ جاي بعد كده هيبني على الغلط. PERM صفه بلا تاريخ، فالسجل بيسجّل null زي الصف.
  if (verified.valid && licenseRowPersisted) {
    try {
      const rowAfterWrite = getDb().readStoredLicense();
      recordPatch.licenseExpiresAt = rowAfterWrite ? (rowAfterWrite.expiresAt || null) : recordPatch.licenseExpiresAt;
    } catch (e) { console.warn('تعذّرت قراءة صف الترخيص بعد كتابته:', e && e.message); }
  }
  const recordWritten = Object.keys(recordPatch).length
    ? persistLicenseRecord({ ...record, ...recordPatch })
    : true;
  // بند HPQW: الرد لازم يقول تاريخ الصف، مش تاريخ الحمولة. الواجهة بتخزّن اللي في الرد وبتعرضه،
  // فكانت بتقول «صالح حتى 2026-12-08» والصف 2026-12-19، وبتخزّن تاريخ ماضي فالشاشة تقول
  // «منتهي» بعد تفعيل ناجح. مصدر واحد: الصف.
  if (verified.valid && licenseRowPersisted) {
    try {
      const rowNow = getDb().readStoredLicense();
      if (rowNow && rowNow.expiresAt) {
        const d = new Date(rowNow.expiresAt);
        const rowYmd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        verified = {
          ...verified,
          payloadExpiresAt: verified.expiresAt,
          expiresAt: rowNow.expiresAt,
          message: verified.type === 'yearly'
            ? 'ترخيص سنوي صالح حتى ' + rowYmd
            : verified.type === 'temporary'
              ? 'تم التفعيل المؤقت بنجاح (صالح حتى ' + rowYmd + ')'
              : verified.message
        };
      }
    } catch (e) { console.warn('تعذّرت قراءة تاريخ الصف بعد التفعيل:', e && e.message); }
  }
  // لو الصف مش اتكتب، الرسالة تبدأ بالفشل — مش «ترخيص دائم صالح» وبعدها ملاحظة.
  const validateMessage = licenseRowPersisted
    ? licenseStateMod.licenseValidateMessage(verified, state) + (oldAccepted.accepted ? OLD_FINGERPRINT_ACCEPTED_NOTE : '') + (recordWritten ? '' : RECORD_WRITE_FAILED_NOTE)
    : 'تعذّر حفظ التفعيل في قاعدة البيانات، فالتفعيل مش مسجّل — أعد المحاولة.' + (recordWritten ? '' : RECORD_WRITE_FAILED_NOTE);
  return {
    ...verified,
    // النجاح معناه إن الدفع اتسجّل فعلاً: كود صحيح + صف مكتوب.
    valid: verified.valid && licenseRowPersisted,
    persisted: licenseRowPersisted,
    state: reportedState,
    deviceState: state.state,
    codeStatus,
    reason: verified.reason || (state.reasons && state.reasons[0]) || null,
    stateMessage: state.message,
    canRead: state.canRead,
    // A5: canWrite من حكم الصف المخزَّن — كود غلط ما يقفلش كتابة محل دافع ولا يفتح منتهياً.
    canWrite: state.canWrite,
    canBackupExport: state.canBackupExport,
    machineIdIgnored: idRes.ignoredProvided,
    recordPersisted: recordWritten,
    message: validateMessage
  };
});
// ملاحظة: لا يوجد أي معالج "license-generate" هنا عمداً — توليد الأكواد يحتاج
// المفتاح الخاص الذي لا يوجد إطلاقاً داخل برنامج العميل (فقط لدى البائع عبر
// أداة license-generator المنفصلة). هذا هو جوهر الحماية الجديدة.

handle('get-app-path', () => app.getPath('userData'));
handle('get-user-data-path', () => app.getPath('userData'));
handle('open-external', async (_, rawUrl) => {
  try {
    // AGP-049 (مقاس المشرف ١١:٣١ ثم ٣:٣٧): https لوحده مكانش كفاية — `https://localhost:5173/admin`
    // و`https://127.0.0.1:9000/` و`https://user:pass@evil.example/x` كانوا بيتفتحوا. القرار كله
    // في `externalLinkPolicy.cjs` (دالة نقية تتقاس)، وهنا بننفّذه.
    const verdict = require('./externalLinkPolicy.cjs').linkDecision(rawUrl);
    if (!verdict.allow) return { success: false, error: verdict.message, reason: verdict.reason };
    await shell.openExternal(verdict.url);
    return { success: true };
  } catch (e) {
    return { success: false, error: safeErrorMessage(e, 'رابط غير صالح') };
  }
});

// AGP-049 (وجه الحوارات): الحوارات كانت بتاخد `options` من الـrenderer كما هي — `defaultPath`
// على `C:\Windows\System32` وخصائص غير مدعومة كانت بتمر. التنقية في `dialogOptions.cjs`.
function dialogRoots() {
  const roots = [];
  for (const key of ['documents', 'downloads', 'desktop', 'home', 'temp', 'userData']) {
    try { roots.push(app.getPath(key)); } catch { /* المجلد مش موجود على النظام ده */ }
  }
  return roots.filter(Boolean);
}
handle('save-file-dialog', async (_, options) => {
  const { options: clean } = require('./dialogOptions.cjs').sanitizeDialogOptions('save', options, dialogRoots());
  return dialog.showSaveDialog(mainWindow, clean);
});
handle('open-file-dialog', async (_, options) => {
  const { options: clean } = require('./dialogOptions.cjs').sanitizeDialogOptions('open', options, dialogRoots());
  return dialog.showOpenDialog(mainWindow, clean);
});

// ── IPC: Database (SQLite) ──
handle('db-init-status', () => {
  if (dbInitError) return { ok: false, error: dbInitError };
  try {
    getDb();
    return { ok: true, error: null };
  } catch (err) {
    dbInitError = err?.message || 'فشل فتح قاعدة البيانات';
    return { ok: false, error: dbInitError };
  }
});

// ── AG-P1-ص2: مدخل الاستعادة حين لا تُفتح قاعدة البيانات ──
// لا يفتح القاعدة الحيّة: يفحص المرشّحين فقط، والاستعادة تمرّ بملف مؤقت + fsync + rename.
handle('db-recovery-options', () => {
  try {
    const mod = require('./db.cjs');
    return { success: true, ...mod.listRecoveryCandidates() };
  } catch (err) {
    return { success: false, error: safeErrorMessage(err, 'تعذّر قراءة قائمة النسخ') };
  }
});

function closeRecoveryWindowsAndOpenMain() {
  // dbModule يُعاد بناؤه عبر getDb ليثبت خطاف نسخة ما قبل الترقية على القاعدة المستعادة.
  dbModule = null;
  dbInitError = null;
  for (const w of BrowserWindow.getAllWindows()) {
    if (w && !w.isDestroyed() && w.__agriRecoveryWindow) w.close();
  }
  try { getDb(); } catch (e) { dbInitError = e?.message || 'فشل فتح قاعدة البيانات بعد الاستعادة'; }
  createWindow();
}

handle('db-recover-from-file', (_, filePath) => {
  try {
    const mod = require('./db.cjs');
    const res = mod.recoverDatabaseFrom(String(filePath || ''));
    if (res.success) closeRecoveryWindowsAndOpenMain();
    return res;
  } catch (err) {
    return { success: false, error: safeErrorMessage(err, 'تعذّرت الاستعادة') };
  }
});

// AG-P1-ص2: اختيار ملف نسخة من أي مجلد، وفحص نسخ .agpbackup التي يأخذها البرنامج نفسه.
handle('db-recovery-pick-file', async () => {
  const recoveryWin = BrowserWindow.getAllWindows().find((w) => w && !w.isDestroyed() && w.__agriRecoveryWindow);
  const parentWin = recoveryWin || (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);
  try {
    const result = await dialog.showOpenDialog(parentWin, {
      title: 'اختر ملف نسخة',
      properties: ['openFile'],
      filters: [
        { name: 'نسخ أجري بلس', extensions: ['agpbackup', 'db'] },
        { name: 'كل الملفات', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) return { canceled: true };
    return { canceled: false, filePath: result.filePaths[0] };
  } catch (err) {
    return { canceled: true, error: safeErrorMessage(err, 'تعذّر فتح نافذة اختيار الملف') };
  }
});

handle('db-recovery-inspect-file', async (_, filePath, password) => {
  try {
    const mod = require('./db.cjs');
    const target = String(filePath || '');
    const isArchive = target.toLowerCase().endsWith('.agpbackup');
    const candidate = isArchive
      ? await mod.inspectRecoveryArchive(target, String(password || ''))
      : mod.inspectRecoveryFile(target, { kind: 'chosen', label: 'النسخة المختارة' });
    return { success: true, candidate };
  } catch (err) {
    return { success: false, error: safeErrorMessage(err, 'تعذّر فحص الملف') };
  }
});

handle('db-recover-from-archive', async (_, filePath, password) => {
  try {
    const mod = require('./db.cjs');
    let cfg = null;
    try { cfg = backupMod.loadConfig(app.getPath('userData')); } catch { cfg = null; }
    const res = await mod.recoverDatabaseFromArchive(String(filePath || ''), String(password || ''), {
      appVersion: app.getVersion(),
      backupConfig: cfg
    });
    if (res.success) closeRecoveryWindowsAndOpenMain();
    return res;
  } catch (err) {
    return { success: false, error: safeErrorMessage(err, 'تعذّرت الاستعادة') };
  }
});

handle('db-load', () => {
  if (dbInitError) {
    return { success: false, error: dbInitError };
  }
  try {
    return { success: true, data: getDb().loadAllData({ invoiceHeadersOnly: true }) };
  } catch (err) {
    console.error(err);
    dbInitError = err?.message || 'فشل تحميل قاعدة البيانات';
    return { success: false, error: dbInitError };
  }
});

handle('db-invoice-items', (_, ids) => {
  try {
    const r = getDb().getInvoiceItemsDetailed(ids);
    return { success: true, items: r.items, missing: r.missing, damaged: r.damaged };
  }
  catch (err) { return { success: false, error: safeErrorMessage(err, 'تعذّرت قراءة بنود الفواتير') }; }
});
handle('db-resolve-money-mark', (_, table, id, field, value) => {
  try { return require('./db.cjs').resolveMoneyMark(table, id, field, value); }
  catch (e) { return { success: false, error: safeErrorMessage(e) }; }
});

// AG-P2-ص9ب: فحص العلاقات المرجعية كما تراه القاعدة الآن (يتامى مستندات أول المدة مثلًا)،
// وإصلاح واحد على نتيجته: إعادة المندوب من سطر حذفه. الفحص للقراءة فقط، والإصلاح بيكتب صف المندوب
// وسطر تدقيقه — وبلا أي رصيد من السطر (راجع electron/db.cjs).
handle('db-integrity-report', () => {
  try {
    const stats = getDb().inspectDatabaseIntegrityAndStats();
    return {
      success: true,
      integrityOk: stats.integrityOk,
      integrityMessage: stats.integrityMessage,
      foreignKeysOk: stats.foreignKeysOk,
      foreignKeyOrphans: stats.foreignKeyOrphans || [],
      relationsCheckedDocs: stats.relationsCheckedDocs,
      relationsUnmeasured: stats.relationsUnmeasured || [],
      tableCounts: stats.tableCounts,
      startupTimingsMs: startupTimings
    };
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

let activeDbSaves = 0;
handle('db-save', (event, data, options) => {
  activeDbSaves += 1;
  try { return dbSaveInner(event, data, options); } finally { activeDbSaves -= 1; }
});
function dbSaveInner(event, data, options) {
  if (dbInitError) {
    return { success: false, error: dbInitError };
  }
  try {
    // الإقرار بحذف واسع يأتي من الشاشة بعد سؤال المحل — يُمرَّر كما هو، والقاعدة تقرر.
    // ف١ (١١ ديسمبر): `fullRestore` مش إقرار من المحل — هو تصريح «دي استعادة أرشيف كاملة،
    // واقفز على حارس المراجع». الشاشة ما بتمرّش باستعادة أرشيف، فلو الحمولة جابت العلم ده
    // يبقى نداء بيحاول يعدّي الحارس. بيتشال هنا، والمصدر الوحيد له هو مسار الاستعادة في
    // العملية الرئيسية (`backupArchive.cjs` بينده `saveAllData` مباشرةً بـ`fullRestore:true`).
    const safeOptions = options && typeof options === 'object' ? { ...options } : {};
    delete safeOptions.fullRestore;
    // ١٢ ديسمبر: `internal` علم داخلي بيتخطى حارس الترخيص بالكامل (db.cjs:2552). الشاشة ما
    // بتبعتهوش، فلو وصل من الحمولة يبقى نداء بيحاول يعدّي الحارس — بيتشال هنا. المسارات
    // الداخلية (importJson، الاستعادة) بتنده `saveAllData` مباشرةً مش عن طريق الـIPC.
    delete safeOptions.internal;
    delete safeOptions.replaceAll;
    delete safeOptions.preserveSecrets;
    delete safeOptions.intent;
    const result = (data && data.__delta) ? getDb().saveDeltaData(data, safeOptions) : getDb().saveAllData(data, safeOptions);
    // ١٢ ديسمبر (قارئ L): التاب التاني كان بيفضل على الرقم القديم للأبد — البيانات بتتحمّل مرة
    // واحدة عند فتح الشاشة، ومفيش أي إشعار بين النوافذ ⇒ إدخال مزدوج في محل بأكتر من نافذة.
    // كل حفظ ناجح بيبلّغ باقي النوافذ (النافذة اللي حفظت مش محتاجة: عندها الحالة أصلاً).
    if (result && result.success) {
      try {
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w || w.isDestroyed()) continue;
          if (event && event.sender && w.webContents === event.sender) continue;
          w.webContents.send('db-changed-external', { at: Date.now() });
        }
      } catch { /* إشعار النوافذ مش حرج: الحفظ نفسه تم */ }
    }
    return result;
  } catch (err) {
    console.error(err);
    return { success: false, error: safeErrorMessage(err) };
  }
}

handle('db-next-invoice-number', () => {
  try {
    return { success: true, number: getDb().allocateNextInvoiceNumber() };
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

handle('auth-verify-profit-password', (_, password) => {
  try {
    return { success: true, ...getDb().verifyProfitPassword(String(password || '')) };
  } catch (err) {
    return { success: false, valid: false, hasPassword: false, error: safeErrorMessage(err) };
  }
});


// M4: تغيير كلمة سر الأرباح يزامن كلمة النسخ التلقائي فوراً إن كان مفعّلاً؛
// فشل المزامنة تحذير صريح، ورفض النسخ عند عدم التزامن شبكة الأمان.
function syncAutoBackupPasswordAfterProfitChange(result, newPassword) {
  if (!result || result.success === false) return result;
  try {
    const cfg = backupMod.loadConfig(app.getPath('userData'));
    if (cfg && cfg.encryptAutoBackup && cfg.autoBackupPasswordEnc) {
      const upd = backupMod.setAutoBackupPassword(String(newPassword || ''), true, app.getPath('userData'));
      if (!upd || upd.success === false) {
        return { ...result, warning: 'كلمة سر الأرباح اتغيّرت لكن تعذّر تحديث كلمة النسخ التلقائي — النسخ التلقائي هيرفض لحد ما تعيد تفعيل تشفيره بالكلمة الجديدة.' };
      }
    }
  } catch {
    return { ...result, warning: 'كلمة سر الأرباح اتغيّرت لكن تعذّر تحديث كلمة النسخ التلقائي — النسخ التلقائي هيرفض لحد ما تعيد تفعيل تشفيره بالكلمة الجديدة.' };
  }
  return result;
}

handle('auth-set-profit-password', (_, oldPassword, newPassword) => {
  try {
    return syncAutoBackupPasswordAfterProfitChange(getDb().setProfitPassword(String(oldPassword || ''), String(newPassword || '')), newPassword);
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

handle('auth-regenerate-profit-recovery', (_, password) => {
  try { return getDb().regenerateProfitRecoveryCode(String(password || '')); }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('auth-reset-profit-recovery-code', (_, code, newPassword) => {
  try { return syncAutoBackupPasswordAfterProfitChange(getDb().resetProfitPasswordWithRecoveryCode(String(code || ''), String(newPassword || '')), newPassword); }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('auth-reset-profit-developer-token', (_, token, newPassword) => {
  try { return syncAutoBackupPasswordAfterProfitChange(getDb().resetProfitPasswordWithDeveloperCode(String(token || ''), String(newPassword || '')), newPassword); }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('auth-profit-recovery-device', () => {
  try { return { success: true, ...getDb().getProfitRecoveryDeviceCode() }; }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('auth-clear-all-data', (_, password, opts) => {
  try {
    return getDb().clearAllDataVerified(String(password || ''), opts || {});
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

// D2: إقرار الختم المعلّق — القاعدة تتحقق من كلمة سر الأرباح وتاخد لقطة وتدقّق قبل إعادة الختم.
handle('db-acknowledge-pending-seal', async (_, password) => {
  try {
    return await getDb().acknowledgePendingSeal(String(password || ''));
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

handle('db-export-json', (_, opts) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  try {
    return { success: true, data: getDb().exportJson({ mode: opts && opts.mode === 'sanitized' ? 'sanitized' : 'full', uiPreferences: opts && opts.uiPreferences, backupConfig: (() => { try { return backupMod.loadConfig(app.getPath('userData')); } catch { return undefined; } })() }) };
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

// Band A: تصدير/استيراد JSON بمسار ملف في العملية الرئيسية — الواجهة لا
// تحمل محتوى الملف أبدًا (لا Blob ولا نص يعبر IPC)، مهما كبر عدد الفواتير.
handle('db-export-json-file', async (_, opts) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  try {
    const mode = opts && opts.mode === 'sanitized' ? 'sanitized' : 'full';
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      title: mode === 'full' ? 'حفظ ملف JSON الكامل' : 'حفظ ملف JSON المنقّح',
      defaultPath: (opts && typeof opts.defaultName === 'string' && opts.defaultName) || 'agri-plus.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };
    return getDb().exportJsonToFile(filePath, {
      mode,
      onProgress: (info) => sendBackupProgress(info),
      uiPreferences: opts && opts.uiPreferences,
      backupConfig: (() => { try { return backupMod.loadConfig(app.getPath('userData')); } catch { return undefined; } })()
    });
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

handle('db-archive-preview', async (_, year) => {
  try { return getDb().archivePreview(year); } catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('db-archive-old-years', async (_, opts) => {
  try { return getDb().archiveOldYears(opts && opts.cutoffYear, { confirmed: !!(opts && opts.confirmed), password: String((opts && opts.password) || '') }); }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('db-archive-paid-old', async (_, opts) => {
  try { return getDb().archivePaidOldInvoices({ confirmed: !!(opts && opts.confirmed), password: String((opts && opts.password) || '') }); }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('db-merge-archive-file', async (_, opts) => {
  try {
    let filePath = opts && typeof opts.filePath === 'string' ? opts.filePath : '';
    if (!filePath) {
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: 'اختر ملف أرشيف للدمج (إدخال الناقص فقط)',
        properties: ['openFile'],
        filters: [{ name: 'ملف أرشيف', extensions: ['json', 'enc'] }]
      });
      if (picked.canceled || !picked.filePaths[0]) return { success: false, canceled: true };
      filePath = picked.filePaths[0];
    }
    const res = getDb().mergeArchiveFile(filePath, { password: String((opts && opts.password) || '') });
    return { ...res, filePath };
  } catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});
handle('db-import-json-file', async (_, opts) => {
  try {
    let filePath = opts && typeof opts.filePath === 'string' ? opts.filePath : '';
    if (!filePath) {
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: 'اختر ملف JSON للاستيراد',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }]
      });
      if (picked.canceled || !picked.filePaths[0]) return { success: false, canceled: true };
      filePath = picked.filePaths[0];
    }
    return getDb().importJsonFromFile(filePath, {
      destructiveConfirmed: !!(opts && opts.destructiveConfirmed),
      sanitizedConfirmed: !!(opts && opts.sanitizedConfirmed),
      noFingerprintConfirmed: !!(opts && opts.noFingerprintConfirmed),
      differencesConfirmed: !!(opts && opts.differencesConfirmed),
      dateDecisions: opts && opts.dateDecisions ? opts.dateDecisions : undefined,
      onProgress: (info) => sendBackupProgress(info)
    });
  } catch (err) {
    return { success: false, error: safeErrorMessage(err), message: safeErrorMessage(err) };
  }
});

handle('db-import-json', (_, jsonStr, absentFromFile, opts) => {
  try {
    // PC-001 (توصيل): الوسيط إلزامي. أي مسار بينده بدون قايمة الجداول الغايبة كان بيرجع
    // لسلوك «امسح كل حاجة» — فبنرفض النداء بدل ما نمسح بيانات المستخدم بصمت.
    if (!Array.isArray(absentFromFile)) {
      return { success: false, error: 'استيراد مرفوض: قايمة الجداول الغايبة من الملف مطلوبة (المسار ده بينده بدونها)', message: 'استيراد مرفوض: قايمة الجداول الغايبة من الملف مطلوبة' };
    }
    // PC-001 (مقاس ١٤ ديسمبر): الواجهة بتطبّع الملف قبل الإرسال (بتحوّل الجداول الغايبة لقوائم
    // فاضية)، فالعملية الرئيسية ما كانتش شايفة الغياب أبداً — والاستيراد كان بيمسح مرتجعات
    // المندوبين والدفعات والطبقات والتحصيلات بصمت. الواجهة بقت تبعت أسماء الجداول الغايبة.
    return getDb().importJson(jsonStr, absentFromFile, {
      ...(opts && opts.preparedInternal === true ? { preparedInternal: true } : {}),
      sanitizedConfirmed: !!(opts && opts.sanitizedConfirmed),
      noFingerprintConfirmed: !!(opts && opts.noFingerprintConfirmed),
      differencesConfirmed: !!(opts && opts.differencesConfirmed)
    });
  } catch (err) {
    return { success: false, message: safeErrorMessage(err) };
  }
});

// (ب-٢) قرار المالك ١٤ ديسمبر: تحضير الاستيراد **بلا كتابة**. الواجهة بتعيد تخصيص التكلفة من
// الطبقات في الذاكرة (`reallocateProductFifo` — مصدر واحد لمنطق FIFO) وبعدها بتحفظ حفظة واحدة.
handle('db-prepare-import-json', (_, jsonStr, absentFromFile) => {
  try {
    if (!Array.isArray(absentFromFile)) {
      return { success: false, error: 'استيراد مرفوض: قايمة الجداول الغايبة من الملف مطلوبة (المسار ده بينده بدونها)', message: 'استيراد مرفوض: قايمة الجداول الغايبة من الملف مطلوبة' };
    }
    return getDb().importJson(jsonStr, absentFromFile, { prepareOnly: true });
  } catch (err) {
    return { success: false, message: safeErrorMessage(err) };
  }
});

// ── IPC: النسخ الاحتياطي التلقائي والاستعادة الآمنة ──
function buildBackupConfigResponse() {
  const cfg = backupMod.loadConfig(app.getPath('userData'));
  const nextScheduled = backupMod.getNextScheduledBackupInfo(cfg);
  const folderInfo = cfg.backupPath ? backupMod.listBackupsInFolder(cfg.backupPath) : { exists: false, files: [], totalSizeBytes: 0, count: 0 };
  const { autoBackupPasswordEnc: _stripEnc, ...safeCfg } = cfg;
  const autoState = backupMod.getAutoBackupState(cfg);
  return {
    ...safeCfg,
    safeStorageAvailable: backupMod.canUseSafeStorage(),
    // 41: الحالة المحسوبة — الشاشة بتقرا منها، مش من `enabled` لوحده.
    autoBackupState: autoState.state,
    autoBackupLabel: autoState.label,
    autoBackupHint: autoState.hint,
    nextScheduledText: nextScheduled.nextDateText,
    folderCount: folderInfo.count,
    folderTotalSizeBytes: folderInfo.totalSizeBytes
  };
}

handle('backup-config-get', () => buildBackupConfigResponse());

handle('backup-set-auto-password', (_, password, enableEncryption) => {
  try {
    if (enableEncryption) {
      const check = getDb().verifyProfitPassword(String(password || ''));
      if (!check || check.hasPassword === false) return { success: false, error: 'عيّن كلمة سر البرنامج (الأرباح) أولاً — النسخ التلقائي يتشفر بها.', config: buildBackupConfigResponse() };
      if (!check.valid) return { success: false, error: 'كلمة سر النسخ التلقائي لازم تكون كلمة سر البرنامج نفسها.', config: buildBackupConfigResponse() };
    }
    const res = backupMod.setAutoBackupPassword(password, !!enableEncryption, app.getPath('userData'));
    if (!res.success) {
      return { success: false, error: res.error, config: buildBackupConfigResponse() };
    }
    return { success: true, config: buildBackupConfigResponse() };
  } catch (e) {
    return { success: false, error: safeErrorMessage(e), config: buildBackupConfigResponse() };
  }
});

handle('backup-config-choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
    title: 'اختر مجلد حفظ النسخ الاحتياطية الآمنة'
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true, config: buildBackupConfigResponse() };
  }
  const chosenPath = result.filePaths[0];
  const ctx = getBackupContext();
  if (ctx.appInstallDir && backupArchive.isPathInsideDir(chosenPath, ctx.appInstallDir)) {
    return {
      canceled: false,
      rejected: true,
      error: 'لا يمكن اختيار مجلد تثبيت البرنامج كمكان للنسخ الاحتياطي — اختر مجلداً خارجياً آمناً (مثل Documents أو قرص آخر) حتى لا تُفقد النسخ عند التحديث.',
      config: buildBackupConfigResponse()
    };
  }
  const cfg = backupMod.loadConfig(app.getPath('userData'));
  if (cfg.__configUnreadable) {
    return { success: false, rejected: true, error: 'ملف إعداد النسخ غير مقروء — لم يُكتب فوقه شيء. راجع مجلد بيانات البرنامج أو رجّع نسخة من ملف الإعداد.', config: buildBackupConfigResponse() };
  }
  cfg.backupPath = chosenPath;
  backupMod.saveConfig(cfg, app.getPath('userData'));
  return { canceled: false, config: buildBackupConfigResponse() };
});

handle('backup-config-set-enabled', (_, enabled) => {
  const cfg = backupMod.loadConfig(app.getPath('userData'));
  if (cfg.__configUnreadable) {
    return { success: false, rejected: true, error: 'ملف إعداد النسخ غير مقروء — لم يُكتب فوقه شيء. راجع مجلد بيانات البرنامج أو رجّع نسخة من ملف الإعداد.', config: buildBackupConfigResponse() };
  }
  cfg.enabled = !!enabled;
  backupMod.saveConfig(cfg, app.getPath('userData'));
  return buildBackupConfigResponse();
});

handle('backup-config-update', (_, patch) => {
  const cfg = backupMod.loadConfig(app.getPath('userData'));
  // M-14: نفس فحص المنتقي والنسخ التلقائي — كان المسار هنا يدخل بلا فحص.
  const patchPath = patch && typeof patch === 'object' ? patch.backupPath : null;
  if (patchPath) {
    const ctx = getBackupContext();
    const refusal = require('./backupPathGuard.cjs').backupPathRefusal(patchPath, ctx.appInstallDir, backupArchive.isPathInsideDir);
    if (refusal) return { success: false, rejected: true, error: refusal, config: buildBackupConfigResponse() };
  }
  if (cfg.__configUnreadable) {
    return { success: false, rejected: true, error: 'ملف إعداد النسخ غير مقروء — لم يُكتب فوقه شيء. راجع مجلد بيانات البرنامج أو رجّع نسخة من ملف الإعداد.', config: buildBackupConfigResponse() };
  }
  const merged = backupMod.normalizeConfig({ ...cfg, ...(patch || {}) });
  backupMod.saveConfig(merged, app.getPath('userData'));
  return buildBackupConfigResponse();
});

handle('ui-preferences-sync', async (_, uiPreferences) => {
  try { return { success: backupMod.cacheUiPreferences(app.getPath('userData'), uiPreferences || {}) }; }
  catch { return { success: false }; }
});
handle('backup-run-now', async (_, uiPreferences) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  try {
    const result = await backupMod.runAutoBackupNow(getBackupContext(), {
      uiPreferences: uiPreferences || {},
      manualTrigger: true,
      onProgress: sendBackupProgress
    });
    return { ...result, config: buildBackupConfigResponse() };
  } catch (e) {
    return { success: false, error: safeErrorMessage(e), config: buildBackupConfigResponse() };
  }
});

handle('backup-list-folder', () => {
  const cfg = backupMod.loadConfig(app.getPath('userData'));
  const folderInfo = cfg.backupPath ? backupMod.listBackupsInFolder(cfg.backupPath) : { exists: false, files: [], totalSizeBytes: 0, count: 0 };
  const safetyDir = path.join(app.getPath('userData'), 'safety-backups');
  const safetyInfo = backupMod.listBackupsInFolder(safetyDir);
  return {
    backupFolder: folderInfo,
    safetyFolder: safetyInfo
  };
});

handle('backup-export-archive', async (_, options = {}) => {
  const refusal = licenseExportRefusal();
  if (refusal) return refusal;
  try {
    const today = backupMod.todayStr();
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      title: 'حفظ نسخة احتياطية كاملة',
      defaultPath: options.defaultFileName || `agri-plus-backup-${today}.agpbackup`,
      filters: [{ name: 'نسخة Agri Plus (.agpbackup)', extensions: ['agpbackup'] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };

    if (options.password) {
      const check = getDb().verifyProfitPassword(String(options.password));
      if (!check || check.hasPassword === false) return { success: false, error: 'عيّن كلمة سر البرنامج (الأرباح) أولاً — التصدير المشفر يتشفر بها.' };
      if (!check.valid) return { success: false, error: 'كلمة سر التصدير المشفر لازم تكون كلمة سر البرنامج نفسها.' };
    }
    const cfg = backupMod.loadConfig(app.getPath('userData'));
    const res = await backupArchive.createBackupArchive(getBackupContext(), {
      destFilePath: filePath,
      password: options.password || '',
      uiPreferences: options.uiPreferences || {},
      backupConfig: cfg,
      isAuto: false,
      reason: 'manual_export',
      mode: options.mode === 'sanitized' ? 'sanitized' : 'full',
      onProgress: sendBackupProgress
    });
    return res;
  } catch (e) {
    return { success: false, error: safeErrorMessage(e) };
  }
});

handle('backup-pick-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'اختر ملف النسخة الاحتياطية للاستعادة',
    properties: ['openFile'],
    filters: [
      { name: 'نسخ Agri Plus الاحتياطية (.agpbackup, .json)', extensions: ['agpbackup', 'json'] }
    ]
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  return { canceled: false, filePath: result.filePaths[0] };
});

// AG-P2-M12: نسخ الأمان قبل الاستعادة بتتكتب مشفّرة بمفتاح الجهاز المحلي. لما المحل يختار
// ملفاً من مجلد نسخ الأمان بتاع البرنامج، المفتاح بيتحقن هنا — فالنسخة تفضل محمية وما بيسألش
// عن كلمة مرور لنسخة هو نفسه ما كتبهاش.
function passwordForArchive(filePath, password) {
  if (password) return password;
  try {
    const userData = app.getPath('userData');
    if (backupArchive.isOwnSafetyBackupFile(userData, filePath)) return backupArchive.readSafetyKey(userData);
  } catch { /* لا مفتاح — الطلب هيرجع «مشفّر ويحتاج كلمة مرور» */ }
  return '';
}

handle('backup-inspect-archive', async (_, filePath, password, ownArchiveConfirmed) => {
  try {
    void ownArchiveConfirmed; // R-079: لا ثقة بعلم من الواجهة
    const own = (() => { try { return backupArchive.isOwnSafetyBackupFile(app.getPath('userData'), filePath); } catch { return false; } })();
    return await backupArchive.inspectBackupArchive(getBackupContext(), filePath, passwordForArchive(filePath, password), own);
  } catch (e) {
    return { success: false, error: safeErrorMessage(e) };
  }
});

handle('backup-restore-archive', async (_, options = {}) => {
  try {
    const cfg = backupMod.loadConfig(app.getPath('userData'));
    // حكم رقم الفاتورة: العدّاد يُقرأ من القاعدة الحيّة قبل الاستبدال، ويُرفع في المستعادة بعده.
    let liveSeq = null;
    try { liveSeq = getDb().readLiveInvoiceSeq(); } catch { liveSeq = null; }
    const res = await backupArchive.restoreBackupArchive(getBackupContext(), {
      filePath: options.filePath,
      // AG-P2-M12: نسخة الأمان المحلية بتتفتح بمفتاحها، من غير ما المحل يكتب كلمة مرور.
      password: passwordForArchive(options.filePath, options.password || ''),
      backupBeforeRestore: options.backupBeforeRestore !== undefined ? !!options.backupBeforeRestore : cfg.backupBeforeRestore !== false,
      currentUiPreferences: options.currentUiPreferences || {},
      currentBackupConfig: cfg,
      openWallConfirmed: options.openWallConfirmed === true,
      ownArchiveConfirmed: options.ownArchiveConfirmed === true,
      onProgress: sendBackupProgress
    });
    if (res && res.success && liveSeq !== null) {
      try { res.invoiceSeq = getDb().raiseRestoredInvoiceSeq(liveSeq); } catch { /* الاستعادة نجحت؛ العدّاد يُسجَّل في السجل */ }
    }
    return res;
  } catch (e) {
    return { success: false, error: safeErrorMessage(e) };
  }
});

// AG-P1-2: الإشعار يُمحى بعد أن يُعرض في الشريط، لا عند قراءته.
handle('db-ack-invoice-seq-warning', () => {
  try { return getDb().ackInvoiceSeqWarning(); } catch (e) { return { ok: false, error: safeErrorMessage(e) }; }
});

handle('db-path', () => {
  try {
    return getDb().getDbPath();
  } catch {
    return null;
  }
});

// ── IPC: الإدخال الصوتي للمساعد الذكي (whisper.cpp محلي) ──
// ── ربط الموبايل (IPC) ──
handle('sync-status', () => {
  try { return { success: true, ...getSyncManager().status() }; }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});

handle('sync-enable', async (_event, value) => {
  try { return await getSyncManager().enable(value === true); }
  catch (err) { return { success: false, ok: false, error: safeErrorMessage(err) }; }
});

handle('sync-pairing-code', () => {
  try { return getSyncManager().pairing(); }
  catch (err) { return { ok: false, error: safeErrorMessage(err) }; }
});

handle('sync-revoke-device', (_event, deviceId) => {
  try { return { success: true, ...getSyncManager().revoke(String(deviceId || '')) }; }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});

handle('sync-pending-ops', () => {
  try { return { success: true, ...getSyncManager().pending(100) }; }
  catch (err) { return { success: false, ops: [], error: safeErrorMessage(err) }; }
});

handle('sync-mark-applied', (_event, ids, failure) => {
  try { return { success: true, ...getSyncManager().markApplied(ids, failure || null) }; }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});

handle('sync-failed-ops', () => {
  try { return { success: true, ...getSyncManager().failed(100) }; }
  catch (err) { return { success: false, ops: [], error: safeErrorMessage(err) }; }
});

handle('sync-retry-failed', (_event, ids) => {
  try { return { success: true, ...getSyncManager().retryFailed(ids) }; }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});

handle('sync-conflicts', () => {
  try { return { success: true, conflicts: getSyncManager().conflicts() }; }
  catch (err) { return { success: false, conflicts: [], error: safeErrorMessage(err) }; }
});

handle('sync-review-conflict', (_event, id) => {
  try { return { success: true, ...getSyncManager().reviewConflict(String(id || '')) }; }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});

handle('sync-ledger-consistency', () => {
  try { return { success: true, ...getDb().stockLedgerConsistency() }; }
  catch (err) { return { success: false, error: safeErrorMessage(err) }; }
});

handle('ai-voice-status', () => {
  try {
    return aiVoiceMod.getStatus();
  } catch (e) {
    return { modelReady: false, binaryReady: false, voiceDir: '', modelSizeApprox: 0, error: safeErrorMessage(e) };
  }
});

handle('ai-voice-download-model', async () => {
  const refusal = licenseUseRefusal();
  if (refusal) return refusal;
  try {
    const result = await aiVoiceMod.downloadModel((received, total) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('ai-voice-download-progress', received, total);
      }
    });
    return result;
  } catch (e) {
    return { success: false, error: safeErrorMessage(e) };
  }
});

handle('ai-transcribe-audio', async (_event, wavBase64) => {
  const refusal = licenseUseRefusal();
  if (refusal) return refusal;
  try {
    if (typeof wavBase64 !== 'string' || !wavBase64.trim()) {
      throw new Error('لم يتم استلام بيانات صوتية صالحة');
    }
    if (wavBase64.length > 14 * 1024 * 1024) {
      throw new Error('التسجيل الصوتي يتجاوز الحد الأقصى المسموح به');
    }
    return await aiVoiceMod.transcribeAudio(wavBase64);
  } catch (err) {
    throw new Error(safeErrorMessage(err, 'تعذّر تحويل الصوت إلى نص'));
  }
});

handle('ai-voice-available', () => {
  try {
    return aiVoiceMod.isVoiceReady();
  } catch {
    return false;
  }
});

handle('ai-query-stock-movements', (_event, params) => {
  const refusal = licenseUseRefusal();
  if (refusal) return refusal;
  try {
    if (!params || typeof params !== 'object') {
      return { success: false, error: 'معاملات غير صالحة' };
    }
    const result = getDb().queryStockMovementsReadOnly(params);
    return { success: true, ...result };
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

handle('ai-query-audit-logs', (_event, params) => {
  const refusal = licenseUseRefusal();
  if (refusal) return refusal;
  try {
    if (!params || typeof params !== 'object') {
      return { success: false, error: 'معاملات غير صالحة' };
    }
    const result = getDb().queryAuditLogsReadOnly(params);
    return { success: true, ...result };
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});

handle('db-dismiss-migration-notice', () => {
  try {
    return getDb().dismissMigrationNotice();
  } catch (err) {
    return { success: false, error: safeErrorMessage(err) };
  }
});
