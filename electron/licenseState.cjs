/**
 * آلة حالات الترخيص — حكم المالك (10 ديسمبر 2026)
 * ================================================
 * جدول واحد يقول أي حالة تفوز عند التعارض. القارئان اليوم: `license-validate` وحساب حالة الإقلاع
 * في main.cjs (والأخيرة محفوظة في ذاكرة العملية بلا مستهلك). باقي الأسطح (27، ص5، د2، د5) لم تُوصَّل بعد.
 *
 * الحالات:
 *   valid                → قراءة وكتابة.
 *   needs_reactivation   → بصمة متغيّرة: قراءة كاملة وكتابة 14 يوماً ثم قراءة فقط،
 *                          والبيانات لا تُقفل أبداً، والنسخ والتصدير مسموحان،
 *                          وقبول البصمة القديمة مرة واحدة فقط.
 *   expired              → قراءة فقط فوراً بلا مهلة، والنسخ والتصدير مسموحان.
 *   tampered             → فشل صريح برسالة، قراءة فقط، التصدير مسموح.
 *   unknown              → لا دليل كافٍ على الحالة (مدخلات ناقصة أو ملف سلامة مقفول — موجود وغير مقروء): لا ندّعي
 *                          صلاحية. بحكم R3 تكتب (canWrite:true) ويُسمّى السبب، وتتحول لقراءة فقط بعد
 *                          7 أيام متواصلة (firstUnknownAt/unknownDays) — إلا السببين not_activated (صف تجربة)
 *                          وcode_rejected (محاولة كود)، بحكم المالك 10 ديسمبر 18:31.
 *
 * الترتيب عند التعارض: tampered > expired > needs_reactivation > valid > unknown.
 * الخطأ العابر في فحص السلامة ليس حالة: لا يغيّر الحالة إطلاقاً — إلا أن دليل
 * الانتهاء الحقيقي (expiry: expired) يقدم على آخر حالة موثوقة، لأن «آخر حالة
 * موثوقة» بتقول إن الترخيص كان سليماً وقتها، مش إنه لسه سليم.
 *
 * حدود هذا الملف: دالة نقية بلا Electron وبلا قاعدة بيانات، عشان تتقيس مباشرة.
 * من يمنع الكتابة فعلاً هو البند 27 — لم يُنفَّذ هنا، والحقول canRead/canWrite/
 * canBackupExport بترجع للاستهلاك هناك.
 */
'use strict';

// تعريف «دائم» الواحد (حكم المالك 11 ديسمبر): «PERM» وحدها بلا تاريخ نهاية.
// الملف ده مصدر واحد بيقراه المحرّك (licenseState / backupArchive) والواجهة (src/db/storage.ts)،
// فمافيش تعريفين لـ«دائم» في نفس النسخة.
const { permanentTypes: PERMANENT_TYPES } = require('./licenseTypes.json');

const GRACE_DAYS = 14;
// فترة التجربة: ٣٠ يوماً من `trial_start`. الشاشة (`App.tsx`) بتوعد بالرقم ده، فالوعد هو المرجع.
const TRIAL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const UNKNOWN_ESCALATION_DAYS = 7;
// ١٢ ديسمبر: رجعت زي ما كانت — حارس `item36-i6-evidence` (حكم المالك ١٠ ديسمبر ١٩:٤٩/٢٠:٥١)
// بيقيس إن `code_missing` بيتصعّد بعد ٧ أيام، والحارس مش بتاعي أعدّله. قارئ J (صف قديم مفعَّل
// بلا كود) بيتحل من طبقة القفل (`licenseLock.paidRowWithoutCode`) ومحتاج الترحيل — مفتوح ومبلَّغ.
const UNKNOWN_NO_ESCALATION = new Set(['not_activated', 'code_rejected']);
const STATES = ['unknown', 'valid', 'needs_reactivation', 'expired', 'tampered'];
const PRIORITY = { unknown: 0, valid: 1, needs_reactivation: 2, expired: 3, tampered: 4 };

function toMs(value) {
  if (value == null) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? t : null;
}

/** تاريخ ماضٍ صالح فقط — المستقبل والغير مقروء يترفضان (ما يعيدوش بدء المهلة) */
function pastMs(value, now) {
  const t = toMs(value);
  if (t == null || t > now) return null;
  return t;
}

function clampGrace(days, fallback) {
  const d = Number.isFinite(days) ? days : fallback;
  return Math.min(GRACE_DAYS, Math.max(0, d));
}

// M-43/LIC-05: رجوع ساعة الجهاز. الصف كان ٨ أعمدة وصفر فيهم وقت مرجعي، فإرجاع الساعة ١٠ أيام كان
// بيرجّع ترخيصاً منتهياً إلى `valid` (مقيس بكود ٧ أيام موقَّع حقيقي). المرجع بقى `last_seen_at`
// في صف الترخيص، والهامش ساعتين (تصحيح ساعة/توقيت صيفي مش هجوم).
const CLOCK_ROLLBACK_MARGIN_MS = 2 * 60 * 60 * 1000;

function clockStatusFor(lastSeenAt, now, marginMs) {
  const seen = toMs(lastSeenAt);
  const n = toMs(now) != null ? toMs(now) : Date.now();
  if (seen == null) return { status: 'unknown', lastSeenAt: null };
  const margin = Number.isFinite(marginMs) ? marginMs : CLOCK_ROLLBACK_MARGIN_MS;
  if (n < seen - margin) {
    return { status: 'rolled_back', lastSeenAt: new Date(seen).toISOString(), rolledBackByMs: seen - n };
  }
  return { status: 'ok', lastSeenAt: new Date(seen).toISOString() };
}

/**
 * @param {object} input
 *   integrity:   { status: 'ok'|'mismatch'|'error', files?: string[], reason?: string }
 *   fingerprint: { status: 'same'|'changed'|'unknown', changedAt?: date }
 *   expiry:      { status: 'valid'|'expired', expiresAt?: date }
 *   record:      { machineIdHash?, firstVerifiedAt?, firstDifferedAt?, oldAcceptedAt?, lastTrustedIntegrityAt?, lastState? }
 *   acceptOldFingerprint?: boolean   قبول البصمة القديمة مرة واحدة (تُستهلك بالكتابة في السجل).
 *                                    **بلا مستدعٍ حتى بند 30** بحكم المستخدم 18:28 — الفرع موجود
 *                                    ومقيس كدالة، ومفيش مسار تشغيل بيبعته true.
 *   now?, graceDays?
 */
/**
 * هوك مقصود للاختبار (طلب المشرف ١٤ ديسمبر — PC-002): تحويل حالة الترخيص لوضع «قراءة فقط»
 * عشان حارس «ترخيص فقط ما يعلنش نجاح حفظ» يتقاس على البوابة الحقيقية. مش بيتفعّل في التشغيل
 * العادي (مفيش نداء ليه في كود البرنامج)، وموثّق في tests/README.md.
 */
let forcedReadOnly = null;
function setLicenseReadOnly(value) {
  forcedReadOnly = value === true ? true : (value === false ? false : null);
  return forcedReadOnly;
}
function isLicenseReadOnlyForced() { return forcedReadOnly === true; }

function evaluateLicenseState(input) {
  const i = input || {};
  const now = toMs(i.now) != null ? toMs(i.now) : Date.now();
  const graceDays = clampGrace(i.graceDays, GRACE_DAYS);
  const record = (i.record && typeof i.record === 'object') ? i.record : {};
  const integrity = i.integrity && i.integrity.status ? i.integrity : { status: 'unknown' };
  const fingerprint = i.fingerprint && i.fingerprint.status ? i.fingerprint : { status: 'unknown' };
  const expiry = i.expiry && i.expiry.status ? i.expiry : { status: 'unknown' };

  const candidates = [];
  const unknownReasons = [];
  if (integrity.status === 'mismatch') candidates.push('tampered');
  if (expiry.status === 'expired') candidates.push('expired');
  if (expiry.status !== 'valid' && expiry.status !== 'expired') {
    candidates.push('unknown');
    unknownReasons.push(expiry.reason || 'expiry_unknown');
  }
  // ملف سلامة مقفول/مفقود ثابت عبر الإقلاعات: حالة مسمّاة، مش tampered ومش «صالح».
  if (integrity.status === 'unverified') {
    candidates.push('unknown');
    unknownReasons.push(integrity.kind || 'integrity_unreadable');
  }

  let graceDaysLeft = null;
  let firstDifferedAt = null;
  let oldAcceptedNow = false;
  const clock = (i.clock && i.clock.status) ? i.clock : { status: 'unknown' };
  // الساعة رجعت لورا عن آخر وقت متشوف ⇒ الحالة `needs_reactivation` (قابلة للعلاج بكود تفعيل)،
  // مش `valid`. حكم المالك: مش `tampered` عشان العميل اللي ساعته اتظبطت ما يتقفلش عليه بالكامل.
  if (clock.status === 'rolled_back') candidates.push('needs_reactivation');

  if (fingerprint.status === 'changed') {
    const recordStart = pastMs(record.firstDifferedAt, now);
    const inputStart = pastMs(fingerprint.changedAt, now);
    // changedAt في المستقبل أو غير مقروءة ما بتبدأش مهلة جديدة: نستخدم بداية السجل، وإلا الآن.
    firstDifferedAt = recordStart != null ? recordStart : (inputStart != null ? inputStart : now);
    const elapsedDays = Math.floor((now - firstDifferedAt) / DAY_MS);
    graceDaysLeft = clampGrace(graceDays - elapsedDays, 0);

    const alreadyUsedOnce = !!record.oldAcceptedAt;
    if (i.acceptOldFingerprint === true && !alreadyUsedOnce) {
      oldAcceptedNow = true; // المرة الوحيدة: الحالة ترجع valid والسجل يتختم
    } else {
      candidates.push('needs_reactivation');
    }
  } else if (fingerprint.status !== 'same') {
    candidates.push('unknown');
    unknownReasons.push('fingerprint_unknown');
  }

  // خطأ عابر: ليس حالة. تبني من دليل الانتهاء/البصمة إن وُجد، وإلا آخر حالة موثوقة.
  const transient = integrity.status === 'error';
  let state;
  if (candidates.length > 0) {
    state = candidates.reduce((best, c) => (PRIORITY[c] > PRIORITY[best] ? c : best), 'unknown');
  } else if (transient) {
    state = STATES.includes(record.lastState) ? record.lastState : 'unknown';
  } else {
    state = integrity.status === 'ok' ? 'valid' : 'unknown';
  }

  const out = shapeFor(state, graceDays, i);
  if (state === 'unknown') {
    out.reasons = unknownReasons.slice();
    out.message = unknownMessage(unknownReasons, integrity);
  }
  if (state === 'needs_reactivation') {
    out.graceDaysLeft = graceDaysLeft;
    if (clock.status === 'rolled_back') {
      const days = Math.round((clock.rolledBackByMs || 0) / DAY_MS);
      out.clockRolledBack = true;
      out.message = 'ساعة الجهاز رجعت لورا عن آخر وقت مسجّل (فرق ' + days + ' يوم). الترخيص مش ساري للكتابة لحد ما يتأكد. ' +
        'ظبط ساعة الجهاز على الوقت الصح وأعد التشغيل، أو أدخل كود التفعيل. بياناتك كاملة ولم تُقفل، والتصدير والنسخ مسموحان.';
    }
    if (graceDaysLeft === 0) {
      out.canWrite = false;
      out.message = 'تغيّرت بصمة الجهاز، وانتهت مهلة الـ' + graceDays + ' يوماً. البرنامج يعمل للقراءة فقط، وبياناتك كاملة ولم تُقفل. التصدير والنسخ الاحتياطي مسموحان. أدخل كود التفعيل لتجديد الكتابة.';
    }
  }
  out.transient = transient;
  if (transient) {
    out.message = 'تعذّر التحقق من سلامة الملفات هذه المرة (' + (integrity.reason || 'خطأ قراءة') + '); لا حكم على السلامة، والحالة الموثوقة الأخيرة هي السارية.' +
      (state === 'expired' ? ' والترخيص منتهٍ فعلاً — يعمل للقراءة فقط.' : '');
  }
  if (oldAcceptedNow) {
    out.message = 'تم قبول البصمة القديمة مرة واحدة. الكتابة مسموحة، ولو تغيّرت البصمة تاني هتحتاج كود تفعيل.';
  }

  // ما يُكتب في السجل المخزَّن بعد هذا الحكم.
  const patch = {};
  if (integrity.status === 'ok') patch.lastTrustedIntegrityAt = new Date(now).toISOString();
  if (state === 'valid' && !record.firstVerifiedAt) patch.firstVerifiedAt = new Date(now).toISOString();
  if (fingerprint.status === 'changed' && !record.firstDifferedAt) patch.firstDifferedAt = new Date(firstDifferedAt).toISOString();
  if (oldAcceptedNow && !record.oldAcceptedAt) patch.oldAcceptedAt = new Date(now).toISOString();
  // آخر حالة موثوقة: رفض كود واحد (أو أي «لا أعرف») ما يختمش 'unknown' مكانها، ولا الحالة المنقولة
  // من السجل نفسها بتتكتب تاني.
  if (state !== 'unknown' && !transient) patch.lastState = state;
  // بداية «غير معروف» المتواصل (للبند 27): بتتختم أول مرة وتتمسح أول ما الحالة تبقى معروفة.
  // الحالة المنقولة بخطأ عابر ما بتغيّرش العدّ.
  // حكم المالك (18:31): not_activated (صف تجربة: حالة معروفة عند 27 من trial_start) وcode_rejected (محاولة
  // كود، مش حالة الجهاز) مستثنيان من التصعيد. باقي أسباب unknown بتصعّد لقراءة فقط بعد 7 أيام متواصلة.
  // حكم المالك (19:32): الساعة لكل سبب على حدة، مش لسجل واحد. السبب المستثنى (not_activated صف تجربة،
  // code_rejected محاولة كود) ما بيختمش ولا بيورّث ساعة لسبب تاني، وتغيّر مجموعة الأسباب بيصفّر الساعة:
  // العدّ من أحدث سبب في المجموعة الحالية. الحقل القديم firstUnknownAt (تسليم 3) بيتشال.
  // ١٢ ديسمبر (قرار المالك): `code_missing` مستثنى من التصعيد **بس** لصف قديم مدفوع مرحّل
  // (خط أساس في السجل + بصمة مطابقة للجهاز). غير كده بيتصعّد زي ما هو.
  const noEscalation = i.legacyPaidMigrated === true
    ? new Set([...UNKNOWN_NO_ESCALATION, 'code_missing'])
    : UNKNOWN_NO_ESCALATION;
  // EXT-NEW-02: إرجاع الساعة لا يلغي تصعيد unknown — الحالة needs_reactivation لكن عمر
  // الأسباب غير المعروفة يفضل محسوبًا، وبعد المهلة الكتابة تقف.
  const escalatingReasons = (state === 'unknown' || (state === 'needs_reactivation' && clock.status === 'rolled_back'))
    ? Array.from(new Set(unknownReasons.filter((r) => !noEscalation.has(r))))
    : [];
  const prevByReason = (record.firstUnknownByReason && typeof record.firstUnknownByReason === 'object')
    ? record.firstUnknownByReason : {};
  let unknownSince = null;
  if (!transient) {
    if (escalatingReasons.length) {
      unknownSince = {};
      for (const r of escalatingReasons) {
        const prev = pastMs(prevByReason[r], now);
        unknownSince[r] = new Date(prev == null ? now : prev).toISOString();
      }
      patch.firstUnknownByReason = unknownSince;
    } else if (record.firstUnknownByReason) {
      patch.firstUnknownByReason = null;
    }
    if (record.firstUnknownAt) patch.firstUnknownAt = null;
  }
  if (escalatingReasons.length) {
    const stamps = unknownSince || prevByReason;
    out.unknownDays = Math.min(...escalatingReasons.map((r) => {
      const t = pastMs(stamps[r], now);
      return t == null ? 0 : Math.floor((now - t) / DAY_MS);
    }));
    if (out.unknownDays >= UNKNOWN_ESCALATION_DAYS) {
      out.canWrite = false;
      out.message = 'حالة الترخيص غير معروفة منذ ' + out.unknownDays + ' أيام متواصلة (' +
        escalatingReasons.map((r) => UNKNOWN_REASON_TEXT[r] || r).join('، ') +
        '). البرنامج يعمل للقراءة فقط، والتصدير والنسخ مسموحان. أصلح السبب المذكور أو أدخل كود تفعيل.';
    }
    out.escalated = out.unknownDays >= UNKNOWN_ESCALATION_DAYS;
  }

  out.recordPatch = patch;
  // الهوك: نفس الحالة بالظبط، بس canWrite=false مع سبب مسمّى — البوابة الحقيقية تحت بتقرا canWrite.
  if (forcedReadOnly === true) {
    out.canWrite = false;
    out.state = 'forced-readonly';
    out.stateMessage = 'وضع قراءة فقط مفروض للاختبار (setLicenseReadOnly(true)).';
  }
  return out;
}

const UNKNOWN_REASON_TEXT = {
  no_license_row: 'لا يوجد صف ترخيص مخزَّن',
  not_activated: 'الترخيص غير مفعَّل على هذا الجهاز (فترة تجريبية، أو استعادة من جهاز آخر)',
  no_expiry_date: 'نوع الترخيص غير دائم وتاريخ انتهائه ناقص',
  bad_expiry_date: 'تاريخ انتهاء الترخيص غير مقروء',
  expiry_unknown: 'لا دليل على تاريخ الانتهاء',
  code_rejected: 'الكود المُدخل مش مقروء أو مش مطابق للجهاز ده — راجع الكود وجرّب تاني',
  code_missing: 'صف مفعَّل بلا كود تفعيل مخزَّن — الصف دليل دفع، والكود دليله',
  code_unverified: 'كود الترخيص المخزَّن ما اتحققش (توقيع/صيغة/منتج/تاريخ) — الصف دليل دفع، والكود دليله',
  code_other_device: 'كود الترخيص المخزَّن متصدَّر لجهاز غير ده',
  fingerprint_unknown: 'بصمة الجهاز غير معروفة',
  integrity_unreadable: 'ملف السلامة مقفول أو غير مقروء',
  build_id_unreadable: 'ملف معرّف البناء (build-id.json) مقفول أو غير مقروء',
  manifest_missing: 'ملف السلامة مفقود من البرنامج المثبَّت'
};

function unknownMessage(reasons, integrity) {
  const list = reasons.length ? reasons : ['expiry_unknown'];
  const parts = list.map((r) => UNKNOWN_REASON_TEXT[r] || r);
  let msg = 'لا يوجد دليل كافٍ على حالة الترخيص: ' + parts.join('، ') + '. الكتابة مسموحة، والتصدير والنسخ مسموحان.';
  if (integrity && integrity.status === 'unverified' && integrity.message) msg += ' ' + integrity.message;
  return msg;
}

/**
 * A11 + سياسة المالك المعتمدة (١٨ ديسمبر): التصدير مفتوح دائماً — بيانات العميل مش مقفولة
 * بانتهاء الترخيص. مصدر الحكم الواحد للحقل والرسائل والبوابة هو الدالة دي؛ قفل الاستخدام
 * حكم تاني مستقل (`canWrite`). Excel/CSV/JSON/الأرشيف/PDF كلها على الحكم ده بلا استثناء.
 */
function canBackupExportFor(state) {
  void state;
  return true;
}

function shapeFor(state, graceDays, i) {
  switch (state) {
    case 'tampered':
      return {
        state,
        canRead: true,
        canWrite: false,
        canBackupExport: canBackupExportFor(state),
        graceDaysLeft: null,
        transient: false,
        message: 'فشل فحص سلامة ملفات البرنامج' +
          (i.integrity && Array.isArray(i.integrity.files) && i.integrity.files.length ? ': ' + i.integrity.files.join(', ') : '') +
          '. البرنامج يعمل للقراءة فقط، ويمكنك تصدير بياناتك. أعد تثبيت البرنامج من المصدر الرسمي.'
      };
    case 'expired':
      return {
        state,
        canRead: true,
        canWrite: false,
        canBackupExport: canBackupExportFor(state),
        graceDaysLeft: null,
        transient: false,
        message: 'انتهت صلاحية الترخيص. البرنامج يعمل للقراءة فقط، وبياناتك كاملة، والتصدير والنسخ الاحتياطي مسموحان. أدخل كود تجديد لاستعادة الكتابة.'
      };
    case 'needs_reactivation':
      return {
        state,
        canRead: true,
        canWrite: true,
        canBackupExport: canBackupExportFor(state),
        graceDaysLeft: null,
        transient: false,
        message: 'تغيّرت بصمة الجهاز (ترقية أو استعادة على جهاز آخر). الكتابة مسموحة ' + graceDays + ' يوماً، والبيانات لا تُقفل أبداً. أدخل كود التفعيل لتثبيت الجهاز الجديد.'
      };
    case 'unknown':
      return {
        state,
        canRead: true,
        canWrite: true,
        canBackupExport: canBackupExportFor(state),
        graceDaysLeft: null,
        transient: false,
        message: ''
      };
    default:
      return {
        state: 'valid',
        canRead: true,
        canWrite: true,
        canBackupExport: canBackupExportFor(state),
        graceDaysLeft: null,
        transient: false,
        message: 'الترخيص صالح'
      };
  }
}

/**
 * ميجريشن مسمّاة (بند 15 + حكم المالك 13:20): النوع 'full' القديم كان بيتكتب بلا تاريخ، وبييجي من
 * استيراد نسخة احتياطية قديمة (`backupArchive.cjs` بيرتبه دائم بكود مخزَّن). حكم 11 ديسمبر شاله من
 * آلة الحالة، فصف قديم بكود صحيح كان بيتحوّل `unknown` وبعد ٧ أيام قراءة فقط — قطع لعميل دافع.
 * حكم 13:20 رجّعه: 'full' دائم **بس لما كود الصف يتحقق لهذا الجهاز**؛ بلا كود متحقق يفضل `unknown`
 * زي أي صف مفعّل بلا دليل — فالاسم لوحده ما بيديش ترخيص.
 */
// A4: 'lifetime' القديم زي 'full' بالحرف — دائم بس لما كود الصف يتحقق لهذا الجهاز
// (licenseEvidence هي البوابة)، والاسم لوحده ما بيديش ترخيص.
const LEGACY_PERMANENT_TYPES = new Set(['full', 'lifetime']);
function isLegacyPermanentType(type) {
  const t = typeof type === 'string' ? type.trim().toLowerCase() : '';
  return LEGACY_PERMANENT_TYPES.has(t);
}

/**
 * تعريف «دائم» الواحد (حكم المالك 11 ديسمبر: «ثلاث طرق للاشتراك: مدى الحياه · سنه · اسبوع تجريبي»).
 * الدائم هو permanent/perm فقط، والقايمة نفسها في `electron/licenseTypes.json` بيقراها المحرّك
 * والواجهة مع بعض. أي نوع تاني بلا تاريخ نهاية يفضل unknown/no_expiry_date: اعتبار تاريخ ناقص
 * على نوع محدود المدة «دائم» معناه ترخيص مجاني للأبد لما التاريخ يضيع.
 */
function isPermanentType(type) {
  const t = typeof type === 'string' ? type.trim().toLowerCase() : '';
  return PERMANENT_TYPES.includes(t);
}

/**
 * خريطة نتيجة فحص السلامة إلى مدخل آلة الحالة — تعريف واحد يشترك فيه main.cjs وdb.cjs.
 * تلاعب فعلي (checked && !ok) = mismatch؛ ملف مقفول/غير مقروء ثابت (escalated) = unverified؛
 * خطأ عابر = error؛ سليم = ok.
 */
function integrityStatusOf(result) {
  if (!result) return 'unknown';
  if (result.checked && !result.ok) return 'mismatch';
  if (result.escalated) return 'unverified';
  return result.degraded ? 'error' : 'ok';
}

/**
 * حالة الانتهاء من صف الترخيص المخزَّن: مصدر الحقيقة هو الصف نفسه، مش سجل الإقلاع.
 * valid بتتقال فقط عن صف مفعَّل: إما تاريخ انتهاء مستقبلي مقروء، أو نوع permanent بلا تاريخ.
 * كل ما عدا ده unknown بسبب مسمّى (reason): بلا صف، غير مفعَّل (تجربة أو استعادة من جهاز تاني)،
 * نوع غير دائم بلا تاريخ، أو تاريخ غير مقروء. تاريخ ماضٍ = expired.
 */
function expiryStatusFrom(storedLicense, now) {
  if (!storedLicense) return { status: 'unknown', reason: 'no_license_row' };
  if (!storedLicense.activated) return { status: 'unknown', reason: 'not_activated' };
  // B2 (حكم المالك 19:32): النوع الدائم يتقدّم على التاريخ — تاريخ متبقّي على صف دائم ما بيجعلوش expired.
  // الشاشة (storage.ts/isLicenseValid) كانت بتقول ساري، والآلة كانت بتقرا التاريخ الأول وتقول منتهي.
  if (isPermanentType(storedLicense.type)) return { status: 'valid', permanent: true };
  const raw = storedLicense.expiresAt;
  if (!raw) return { status: 'unknown', reason: 'no_expiry_date' };
  const t = toMs(raw);
  if (t == null) return { status: 'unknown', reason: 'bad_expiry_date' };
  const at = toMs(now) != null ? toMs(now) : Date.now();
  return t < at ? { status: 'expired', expiresAt: raw } : { status: 'valid', expiresAt: raw };
}

/**
 * بصمة الجهاز مقابل السجل: أول تشغيل (مافيش بصمة مخزَّنة) = خط أساس، مش «مجهولة».
 * من غير ده أول تشغيل بيدخل حالة unknown (canWrite=false)، ومع حارس البند 27 كان
 * هيمنع الحفظ في محل جديد قبل ما ياخد أي كود تفعيل.
 */
function fingerprintStatusFor(record, currentMachineIdHash) {
  const stored = record && record.machineIdHash;
  if (!stored) return { status: 'same', changedAt: null, isFirstRun: true };
  if (String(stored) === String(currentMachineIdHash || '')) return { status: 'same', changedAt: null, isFirstRun: false };
  return { status: 'changed', changedAt: (record && record.firstDifferedAt) || null, isFirstRun: false };
}

/**
 * W3: البصمة المستخدمة في التحقق هي بصمة العملية الرئيسية دايماً. أي بصمة جاية من الواجهة
 * تتجاهل — وإلا أي حاجة في الواجهة تبعت بصمة جهاز تانية والكود يتقبل على الأساس ده.
 */
function resolveValidationMachineId(providedFromRenderer, currentFromMain) {
  const current = String(currentFromMain || '');
  const provided = providedFromRenderer == null ? '' : String(providedFromRenderer).trim();
  return { machineId: current, ignoredProvided: !!provided && provided !== current };
}

/**
 * رسالة license-validate: لو الحالة unknown بسبب ملف السلامة (مقفول/مفقود) وكود الإدخال مش صالح، الرسالة
 * بتسمّي سبب السلامة، مش «كود التفعيل فارغ». الكود الصالح بيفضل يرجّع رسالته، والمنتهي بيرجّع رسالة الانتهاء.
 */
function licenseValidateMessage(verified, state) {
  if (verified && verified.valid) return verified.message;
  // A5: الحالة هي حكم الصف المخزَّن، والرسالة هي سبب رفض المحاولة — كود غلط لمحل منتهي
  // أو دافع ما يتبدّلش برسالة الحالة، وكود مستعمل منتهي بيقول سببه باسمه.
  if (verified && (verified.reason === 'code_already_used' || verified.reason === 'code_other_device')) return verified.message;
  if (state.state === 'expired' && verified && verified.reason === 'code_expired') return state.message;
  const integrityReason = Array.isArray(state.reasons) && state.reasons.some((r) => r === 'integrity_unreadable' || r === 'build_id_unreadable' || r === 'manifest_missing');
  if (state.state === 'unknown' && integrityReason) return state.message;
  return verified ? verified.message : state.message;
}

/**
 * بنّاء مدخل فحص السلامة — تعريف واحد (بند 13). كان الشكل ده مكتوب بالحرف في تلات مواضع
 * (main.cjs عند الإقلاع، main.cjs في license-validate، db.cjs في loadAllData)، فأي حقل جديد
 * كان بيتضاف في واحد ويتنسى في التانيين.
 */
function integrityInput(result) {
  const r = result || {};
  return {
    status: integrityStatusOf(r),
    kind: r.kind,
    message: r.escalated ? r.message : undefined,
    files: r.mismatches,
    reason: r.degraded ? 'خطأ قراءة عابر' : undefined
  };
}

/** حالة الكود المسمّاة (بند 9): verified / rejected / absent — مفصولة عن حالة الجهاز. */
/**
 * M-41: اسم الجهاز اتغيّر على نفس العتاد. الكود اتصدر لاسم الجهاز القديم، فـ`verifyLicenseCode`
 * بيرجّع `code_other_device` — والنتيجة كانت «كود لجهاز تاني» وترخيص مدفوع يتقفل بتغيير اسم.
 * الحكم: العتاد مطابق والاسم بس مختلف ⇒ `needs_reactivation` (مهلة 14 يوم) ومسار تفعيل مفتوح،
 * مش رفض قاطع. العتاد مختلف ⇒ زي ما هو.
 */
function deviceNameChangeVerdict(input) {
  const i = input || {};
  const v = i.verification || {};
  if (v.valid) return { applied: false, reason: 'already_valid' };
  if (v.reason !== 'code_other_device') return { applied: false, reason: 'not_other_device' };
  // PC-005 (قرار المالك ١٥ ديسمبر): **العتاد مش إثبات ملكية**.
  //
  // المسار ده كان بيدّي `needs_reactivation` (مهلة ١٤ يوم) لما بصمة العتاد تتطابق. وبصمة العتاد
  // = platform|arch|cpuModel — يعني أي جهازين بنفس المعالج ونفس نظام التشغيل بيتطابقوا، فأي سجل
  // ترخيص منسوخ على جهاز تاني بنفس الموديل كان بياخد مهلة ١٤ يوم بلا كود. ده بالظبط «إعادة ربط
  // دائمة عبر بصمة المعالج» اللي التقرير سمّاه.
  //
  // وبعد PC-004 بصمة الجهاز بقت هوية عشوائية محفوظة مشفّرة، واسم الجهاز مش داخل فيها أصلاً —
  // يعني الحالة اللي M-41 عالجها (تغيير الاسم) ما بقتش تُنتج `code_other_device` من أساسه.
  // فمفيش سبب نمنح بيه حاجة اعتماداً على تطابق العتاد.
  void i.storedHwFingerprint;
  void i.currentHwFingerprint;
  return { applied: false, reason: 'hardware_is_not_proof' };
}

function codeStatusFrom(verification) {
  if (!verification || !verification.reason) return verification && verification.valid ? 'verified' : 'absent';
  if (verification.reason === 'code_valid') return 'verified';
  if (verification.reason === 'code_missing') return 'absent';
  return 'rejected';
}

/**
 * دليل الترخيص الواحد (حكم المالك 19:49): الصف المخزَّن هو دليل الدفع، والكود هو دليله.
 * الترتيب: لا صف → no_license_row؛ غير مفعَّل → not_activated (مستثنى، وقبل أي تحقق)؛
 * وبعد كده نتيجة التحقق بأربع سلال:
 *   1) مفعَّل + كود فاضي      → code_missing، unknown، 7 أيام.
 *   2) الكود منتهي            → expired فوراً، canWrite=false، بلا مهلة.
 *   3) الكود لجهاز غير ده     → needs_reactivation بمهلة 14 يوماً (نفس حكم ص5)، مش code_unverified.
 *   4) توقيع/صيغة/منتج/تاريخ  → code_unverified، unknown، 7 أيام.
 *   5) الكود صالح             → الانتهاء من تاريخ الصف نفسه (expiryStatusFrom).
 */
// `trial_start` مزروع بـ datetime('now') — نص SQLite بتوقيت UTC بلا علامة منطقة
// ('2026-11-10 03:53:00'). Date.parse بيقراه محلي، فالساعة كانت بتتزحزح بفرق المنطقة
// (ساعتين في القاهرة) على حد الثلاثين. بنثبّته على UTC زي ما اتكتب.
function parseStoredTime(raw) {
  if (raw == null) return null;
  const s = String(raw);
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
  return toMs(sqliteUtc);
}

/**
 * ١٢ ديسمبر: `trial_start` مستقبلي كان بيمدّد التجربة (مقاس: قيمة من الآن + 20 يوم ⇒
 * `state=unknown canWrite=true`، والحكم بيتحسب من «الآن» في كل مرة فالساعة المقدَّمة بتشتري
 * وقتاً حقيقياً). بداية التجربة بقت `min(trial_start, first_seen_at)` — أول مرة شوفنا فيها
 * القاعدة على الجهاز، مفتاح في `meta` بيتكتب مرة واحدة بـ`INSERT OR IGNORE` وعمره ما بيتحدَّث.
 * القيمة الأقدم بس هي اللي تفوز، فأي تاريخ مستقبلي بيتقيّد بلحظة أول فتحة.
 * تاريخ غير مقروء أو غائب مش دليل: بنقع على التاني، ولو الاتنين غائبين بنرجّع trialStart زي ما هو.
 */
function effectiveTrialStart(trialStart, firstSeenAt) {
  const a = parseStoredTime(trialStart);
  const b = parseStoredTime(firstSeenAt);
  if (a == null) return b == null ? trialStart : firstSeenAt;
  if (b == null) return trialStart;
  return b < a ? firstSeenAt : trialStart;
}

function trialExpiredAt(trialStart, now, firstSeenAt) {
  if (!trialStart && !firstSeenAt) return null;
  const started = parseStoredTime(effectiveTrialStart(trialStart, firstSeenAt));
  const at = toMs(now) != null ? toMs(now) : Date.now();
  if (started == null) return null;
  return (at - started) >= TRIAL_DAYS * 24 * 60 * 60 * 1000;
}

function licenseEvidence(storedLicense, verification, now, trialStart, opts) {
  const codeStatus = codeStatusFrom(verification);
  if (!storedLicense) return { expiry: { status: 'unknown', reason: 'no_license_row' }, codeStatus };
  if (!storedLicense.activated) {
    // tip30-تجربة: `not_activated` كان معفى من الساعة وبلا صلاحية زمنية، فالتجربة المنتهية
    // كانت بتكتب للأبد (مقاس: صف activated=0 وtrial_start من 90 يوم ⇒ addInvoice=true وفاتورة
    // على القرص). انتهاء التجربة بقى حالة في آلة الحالة، مش بوابة في `App.tsx`.
    if (trialExpiredAt(trialStart, now, opts && opts.firstSeenAt)) return { expiry: { status: 'expired', trialExpired: true }, codeStatus };
    return { expiry: { status: 'unknown', reason: 'not_activated' }, codeStatus };
  }
  // سبب مسمّى دايماً، وأي مستدعي قديم بيرجّع {valid} بلا سبب بيتعامل مع الصالح منه كـcode_valid.
  const reason = verification && verification.reason
    ? verification.reason
    : (verification && verification.valid ? 'code_valid' : 'code_missing');
  if (reason === 'code_valid') {
    // 'full' القديم: دائم لما الكود يتحقق (حكم 13:20). أي نوع تاني غير permanent/perm بلا تاريخ
    // نهاية يفضل unknown/no_expiry_date (الكتابة مسموحة والحالة مسمّاة) — والواجهة بتقرا الحكم من
    // `state` (src/db/storage.ts) عشان ما تقفلش على صف المحرّك بيقول عنه ساري.
    if (isLegacyPermanentType(storedLicense.type)) return { expiry: { status: 'valid', permanent: true }, codeStatus: 'verified' };
    return { expiry: expiryStatusFrom(storedLicense, now), codeStatus: 'verified' };
  }
  if (reason === 'code_expired') {
    return { expiry: { status: 'expired', expiresAt: storedLicense.expiresAt || null }, codeStatus: 'rejected' };
  }
  if (reason === 'code_other_device') {
    // M-41: نفس العتاد، والاسم اتغيّر، والكود اتأكد بعد التغيير (الصف مربوط بالاسم الحالي) ⇒
    // ده نفس الجهاز: الترخيص ساري، مش «كود لجهاز تاني» يتقفل عليه بعد مهلة.
    if (opts && opts.rebound) {
      if (isLegacyPermanentType(storedLicense.type)) return { expiry: { status: 'valid', permanent: true }, codeStatus: 'verified', deviceNameRebound: true };
      return { expiry: expiryStatusFrom(storedLicense, now), codeStatus: 'verified', deviceNameRebound: true };
    }
    // الكود متصدَّر لجهاز تاني: ده تغيير بصمة، مش كود تالف — وله مهلة ص5 (14 يوماً).
    return { expiry: expiryStatusFrom(storedLicense, now), fingerprintOverride: { status: 'changed' }, codeStatus: 'rejected' };
  }
  if (reason === 'code_missing') return { expiry: { status: 'unknown', reason: 'code_missing' }, codeStatus: 'absent' };
  return { expiry: { status: 'unknown', reason: 'code_unverified' }, codeStatus: 'rejected' };
}

/**
 * مدخلات آلة الحالة كاملة من دليل واحد — يستخدمها الإقلاع (حيث يُختم firstDifferedAt)،
 * وlicense-validate، ومسار القراءة في db.cjs. مكان واحد للختم، والثلاثة نفس الحساب (بند 17).
 */
/** A7: أحدث lastSeenAt معروف من أي مصدر (صف القاعدة/السجل المشترك) — ما بينزلش أبداً. */
function maxLastSeenAt(...values) {
  let best = null;
  for (const v of values) {
    const t = toMs(v);
    if (t != null && (best == null || t > best)) best = t;
  }
  return best == null ? null : new Date(best).toISOString();
}

function licenseStateInput(opts) {
  const o = opts || {};
  // M-41: الصف مربوط بالاسم الحالي وبصمة العتاد مطابقة ⇒ الكود القديم (اللي اتصدر للاسم القديم)
  // دليل صحيح على نفس الجهاز.
  const hwMatch = !!(o.storedLicense && o.storedLicense.hwFingerprint && o.currentHwFingerprint
    && o.storedLicense.hwFingerprint === o.currentHwFingerprint);
  const rebound = hwMatch && !!(o.storedLicense && o.storedLicense.machineId && o.currentMachineId
    && o.storedLicense.machineId === o.currentMachineId);
  const evidence = licenseEvidence(o.storedLicense, o.verification, o.now, o.trialStart, { rebound, firstSeenAt: o.firstSeenAt });
  const record = o.record || {};
  let fingerprint = evidence.fingerprintOverride || fingerprintStatusFor(record, o.machineIdHash || '');
  // قبول البصمة القديمة مرة واحدة (حكم 11 ديسمبر): بعد ما الكود القديم يتقبل ويتختم في السجل،
  // الصف المخزَّن بكوده القديم يفضل هو الدليل. بلا السطر ده كل إقلاع كان بيرجّعه «تغيّرت البصمة»
  // وتنتهي المهلة 14 يوماً بقراءة فقط، يعني العَرَض يرجع بعد أسبوعين. الختم في السجل مرة واحدة بس،
  // وتغيير بصمة تاني بعدها بيرجع `needs_reactivation` زي ما هو.
  if (evidence.fingerprintOverride && record.oldAcceptedAt && evidence.codeStatus === 'rejected') {
    fingerprint = fingerprintStatusFor(record, o.machineIdHash || '');
  }
  // شرط الاستثناء الأضيق (قرار المالك): العلامة في **صف القاعدة** لا في ملف السجل.
  // `legacyPaidAt` + `machineIdHash` في الصف، مع activated=1 ونوع مدفوع، والبصمة مطابقة للجهاز.
  // ده استثناء سياسة مش حد تشفيري — الحد الحقيقي كود موقَّع (الملاحظة كاملة في db.markLegacyPaidRow).
  const row = o.storedLicense || null;
  const rowType = String((row && row.type) || '').trim().toLowerCase();
  const paidRow = !!row && row.activated === true
    && (rowType === 'permanent' || rowType === 'perm' || rowType === 'lifetime' || rowType === 'full' || rowType === 'yearly');
  const sameMachine = !!(row && row.legacyPaidAt && row.machineIdHash && o.machineIdHash && row.machineIdHash === o.machineIdHash);
  const legacyPaidMigrated = !!(paidRow && sameMachine);
  return {
    input: {
      integrity: integrityInput(o.integrityResult),
      fingerprint,
      expiry: evidence.expiry,
      record,
      legacyPaidMigrated,
      clock: clockStatusFor(maxLastSeenAt(o.storedLicense && o.storedLicense.lastSeenAt, record.lastSeenAt, o.lastSeenAt), o.now),
      now: o.now
    },
    codeStatus: evidence.codeStatus
  };
}

module.exports = { canBackupExportFor, maxLastSeenAt, setLicenseReadOnly, isLicenseReadOnlyForced, TRIAL_DAYS, trialExpiredAt, effectiveTrialStart, parseStoredTime, deviceNameChangeVerdict, clockStatusFor, CLOCK_ROLLBACK_MARGIN_MS, isPermanentType, isLegacyPermanentType, integrityStatusOf, integrityInput, codeStatusFrom, licenseEvidence, licenseStateInput, licenseValidateMessage, evaluateLicenseState, resolveValidationMachineId, fingerprintStatusFor, expiryStatusFrom, STATES, PRIORITY, GRACE_DAYS };
