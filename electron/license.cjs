/**
 * المبيدات الزراعيه — نظام التفعيل بالتوقيع الرقمي (Ed25519 Digital Signature)
 * ==========================================================================
 * هذا الملف يحتوي على منطق "التحقق فقط" — يُشحن داخل برنامج العميل الخاص
 * بهذا المنتج فقط. لا يحتوي هذا الملف على أي مفتاح خاص (Private Key) أو أي
 * سرّ يمكن استخدامه لتوليد أكواد تفعيل جديدة. المفتاح الخاص يبقى فقط في
 * license-generator/keys/PROD-002/ على جهاز البائع.
 *
 * هذا الملف مولَّد تلقائياً من أداة تفعيل Agri Plus (قالب موحّد لكل البرامج)
 * بتاريخ 2026-08-08. كل برنامج معزول تماماً عن غيره عبر PRODUCT_ID
 * ومفتاح عام مختلفين: كود هذا البرنامج لن يعمل إطلاقاً على أي برنامج آخر.
 *
 * صيغة كود التفعيل:
 *   AGRI2.<payload بترميز base64url>.<التوقيع بترميز base64url>
 *
 * حقول الـ payload (مفصولة بـ |):
 *   productId | machineId | type | expiry | firstActivation | reissueCount | issuedAt
 */
'use strict';
const crypto = require('crypto');
const hardwareId = require('./hardwareId.cjs');
const { durationDaysOf } = require('./activationExpiry.cjs');
const os = require('os');

// ─────────────────────────────────────────────────────────────────────────
const PRODUCT_ID = 'PROD-002';
// مولّد الأكواد سجّل نسخة الكمبيوتر بمعرف PROD-001 وبنفس مفتاحها الصحيح، بينما
// الإصدارات السابقة من البرنامج كانت تقبل PROD-002. نقبل المعرفين معًا حتى تعمل
// الأكواد الصادرة من المولّد والأكواد القديمة، ولا يتغير المفتاح أو تنكسر التفعيلات.
const ACCEPTED_PRODUCT_IDS = Object.freeze(['PROD-001', 'PROD-002']);

const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA/WG4y+lBTrKkz6jGKJkZC2EoAo3Fj3qofbTaz7B+y8A=
-----END PUBLIC KEY-----`;

const CODE_PREFIX = 'AGRI2';
// ─────────────────────────────────────────────────────────────────────────

/**
 * PC-004 (قرار المالك ١٥ ديسمبر): هوية جهاز **عشوائية** بدل بصمة مشتقة من العتاد.
 *
 * البصمة القديمة كانت `hostname|platform|arch|cpuModel|totalMem` — أي جهازين بنفس المواصفات
 * والاسم بياخدوا نفس البصمة ونفس الكود، وأي حد يقدر يحسبها. الهوية الجديدة ١٢٨ بت عشوائية،
 * محفوظة مشفّرة (safeStorage/DPAPI) في مجلد بيانات البرنامج، وبتدخل البصمة كمدخل وحيد.
 * العتاد بقى إشارة مساعدة في `getHardwareFingerprint` مش إثبات، وموديل المعالج اتشال من القرار.
 */
let deviceIdentity = null;
let identityStore = null;
let keepLegacyMachineId = false;
// حقن قارئ العتاد للحراس (بدل تشغيل PowerShell على جهاز ويندوز حقيقي).
let hardwareProvider = null;
/**
 * المتصل (main) بيحقن مخزن الهوية: قراءة/كتابة مشفّرة. من غير الحقن بنرجع للبصمة القديمة.
 *
 * `opts.keepLegacy` = تثبيت **مفعّل قبل وجود الهوية**: صف الترخيص فيه بصمة العتاد القديمة.
 * بنفضل على البصمة القديمة (ما بنقفلش محل شغّال)، و**الهوية العشوائية ما بتتكتبش في الحالة دي**
 * — التثبيت ده بيفضل على بصمة العتاد، لأن الكود المدفوع مربوط بنفس البصمة. الهوية العشوائية
 * للتثبيتات الجديدة بس، والكود الجديد بيتصدر لبصمتها.
 */
function configureHardwareIdentity(collector) {
  hardwareProvider = typeof collector === 'function' ? collector : null;
}

function configureDeviceIdentity(store, opts) {
  identityStore = store && typeof store.read === 'function' && typeof store.write === 'function' ? store : null;
  keepLegacyMachineId = !!(opts && opts.keepLegacy);
  deviceIdentity = null;
}
function ensureDeviceIdentity() {
  if (deviceIdentity) return deviceIdentity;
  if (!identityStore) return null;
  // AGP-143 (١٧ ديسمبر): تثبيت مُرحَّل (`keepLegacy`) بصمته بصمة العتاد القديمة، و**ملف الهوية
  // ما بيتكتبش** — كتابته كانت بتحوّل جهاز قديم لجهاز جديد في نظر الترخيص بعد إعادة التشغيل.
  if (keepLegacyMachineId) return null;
  let id = '';
  try { id = String(identityStore.read() || '').trim(); } catch { id = ''; }
  if (!/^[0-9A-F]{32}$/.test(id)) {
    id = crypto.randomBytes(16).toString('hex').toUpperCase();
    try { identityStore.write(id); } catch { return null; }
  }
  deviceIdentity = id;
  return id;
}
function legacyMachineId() {
  const hostname = os.hostname();
  const platform = os.platform();
  const arch = os.arch();
  const cpuModel = os.cpus()[0]?.model || 'unknown';
  const totalMem = String(os.totalmem());
  const raw = `${hostname}|${platform}|${arch}|${cpuModel}|${totalMem}`;
  return crypto.createHash('sha256').update(raw).digest('hex').substring(0, 32).toUpperCase();
}
/**
 * البصمة القديمة (قبل ١٦ ديسمبر): هوية عشوائية محفوظة في ملف جوّه مجلد الحساب.
 * لسه بتتحسب — كل كود اتصدر قبل التحديث موقّع عليها، ولازم يفضل شغال على نفس الجهاز.
 * والفورمات بيمسح الملف، فالكود القديم بعد الفورمات مش قابل للتحقق (وده مقصود ومقيس).
 */
function identityMachineId() {
  const id = ensureDeviceIdentity();
  if (!id) return null;
  return crypto.createHash('sha256').update('AGRI-IDV1|' + id).digest('hex').substring(0, 32).toUpperCase();
}

/**
 * البصمة الحالية للجهاز — بصمة العتاد أولاً (بتفضل بعد الفورمات)، وبعدها هوية DPAPI،
 * وبعدها بصمة النظام القديمة. كل البدائل **محسوبة من الجهاز دلوقتي**، مفيش قيمة مخزَّنة
 * من جهاز تاني بتتقبل.
 */
function machineIdCandidates() {
  const out = [];
  const push = (source, id) => {
    const value = String(id || '').trim().toUpperCase();
    if (!value) return;
    if (out.some((c) => c.id === value)) return;
    out.push({ source, id: value });
  };
  if (keepLegacyMachineId) push('legacy-os', legacyMachineId());
  const hw = hardwareId.resolve(hardwareProvider ? { collect: hardwareProvider } : undefined);
  if (hw && hw.id) push(hw.source, hw.id);
  const identityId = identityMachineId();
  push('identity', identityId);
  // بصمة النظام القديمة بترجع **بس** لما مفيش هوية أصلاً (تثبيت قديم أو مخزن هوية غير متاح) —
  // نفس سلوك `getMachineId` قبل التحديث بالحرف. وجودها كمرشّح دائم كان بيلغي قاعدة «البصمة
  // القديمة تتقبل مرة واحدة» اللي بتحمي من سجل منسوخ (PC-005).
  if (!identityId) push('legacy-os', legacyMachineId());
  return out;
}

function getMachineId() {
  const candidates = machineIdCandidates();
  return candidates.length ? candidates[0].id : legacyMachineId();
}

/**
 * تحقق من كود على أي بصمة **محسوبة من الجهاز ده**. بيرجّع البصمة اللي طابقت، عشان
 * الصف/السجل يتكتبوا على البصمة الأساسية الجديدة (بصمة العتاد) بعد قبول كود قديم.
 */
function verifyLicenseCodeForDevice(code) {
  const candidates = machineIdCandidates();
  let first = null;
  for (const candidate of candidates) {
    // بننادي عبر `module.exports` عشان أي استبدال للمدقّق (حارس/مسبار) يفضل شغال —
    // النداء المباشر كان بيتخطى الاستبدال ويفشل التهيئة بلا سبب حقيقي.
    const verdict = module.exports.verifyLicenseCode(code, candidate.id);
    if (verdict && verdict.valid) {
      return { ...verdict, matchedSource: candidate.source, matchedMachineId: candidate.id, isPrimary: candidate === candidates[0] };
    }
    if (!first) first = verdict;
  }
  return first || { valid: false, reason: 'code_missing', message: 'كود التفعيل فارغ' };
}

/**
 * M-41: بصمة **العتاد** لوحدها — من غير اسم الجهاز. `getMachineId` بيفضل زي ما هو (كل كود اتصدر
 * عليه، وتغييره بيلغي أكواد العملاء)، بس ده المكوّن اللي بيقول «نفس الجهاز» ولا «جهاز تاني».
 * تغيير اسم الجهاز بيغيّر `getMachineId` وبيعمل `code_other_device` على كود مدفوع؛ المقارنة بالبصمة
 * دي بتفرّق بين «اسم اتغيّر» و«جهاز مختلف».
 */
function getHardwareFingerprint() {
  // ١٢ ديسمبر (مراجعة خارجية): الذاكرة كانت جزءاً من بصمة العتاد، فمحل بيزوّد رامة كان بيتقري
  // «جهاز مختلف» وترخيصه مدفوع يترفض. الذاكرة **مش** هوية: بتتغيّر بترقية عادية. بصمة العتاد
  // بقت platform|arch|cpuModel بس. (getMachineId سايبه زي ما هو — كل كود اتصدر عليه، وتغييره
  // بيلغي أكواد كل العملاء. تغيير الرامة بيعمل code_other_device، والمسار الجديد بيحوّله
  // لـneeds_reactivation بمهلة بدل رفض قاطع.)
  const raw = [os.platform(), os.arch(), os.cpus()[0]?.model || 'unknown'].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex').substring(0, 32).toUpperCase();
}

function encodePayload(fields) {
  const { productId, machineId, type, expiry, firstActivation, reissueCount, issuedAt } = fields;
  return [productId, machineId, type, expiry, firstActivation, String(reissueCount), issuedAt].join('|');
}

function decodePayload(payloadStr) {
  const parts = payloadStr.split('|');
  if (parts.length !== 7) return null;
  const [productId, machineId, type, expiry, firstActivation, reissueCount, issuedAt] = parts;
  return { productId, machineId, type, expiry, firstActivation, reissueCount: Number(reissueCount), issuedAt };
}

function parseYmdToLocalEndOfDay(ymdStr) {
  let y, m, d;
  if (/^\d{8}$/.test(ymdStr)) {
    y = Number(ymdStr.slice(0, 4));
    m = Number(ymdStr.slice(4, 6));
    d = Number(ymdStr.slice(6, 8));
  } else {
    const match = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(ymdStr);
    if (!match) return null;
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  }
  const dt = new Date(y, m - 1, d, 23, 59, 59, 999);
  if (isNaN(dt.getTime()) || dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  const expStr = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { dt, expStr };
}

function resolveExpiryDate(rawExpiry, baseYmd, fallbackDays) {
  const exp = (rawExpiry || '').trim().toUpperCase();

  // 1) صيغة تاريخ صريح: YYYYMMDD أو YYYY-MM-DD أو YYYY/MM/DD
  const direct = parseYmdToLocalEndOfDay(exp);
  if (direct) return direct;

  // 2) صيغة عدد أيام: "7" أو "7D" أو "7DAYS" أو قيمة افتراضية حسب نوع الترخيص (مثل TRIAL7 / WEEK)
  let days = 0;
  const dayMatch = /^(\d{1,4})(?:D|DAYS?)?$/.exec(exp);
  if (dayMatch) {
    days = Number(dayMatch[1]);
  } else if (fallbackDays > 0 && (!exp || /^(TRIAL\d*|DAYS?\d*|TEMP\w*|WEEK|MONTH)$/.test(exp))) {
    days = fallbackDays;
  }

  if (days > 0) {
    const base = parseYmdToLocalEndOfDay((baseYmd || '').trim()) || {
      dt: new Date(),
      expStr: ''
    };
    const target = new Date(base.dt.getFullYear(), base.dt.getMonth(), base.dt.getDate() + days, 23, 59, 59, 999);
    const y = target.getFullYear();
    const m = target.getMonth() + 1;
    const d = target.getDate();
    const expStr = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return { dt: target, expStr };
  }

  return null;
}

function cleanLicenseCode(code) {
  if (!code || typeof code !== 'string') return '';
  return code.replace(/\s+/g, '');
}

function evaluatePayload(payload, currentMachineId, signatureVerified) {
  // ١٢ ديسمبر (مراجعة أمان): الدالة مصدَّرة، وكانت بترجّع `valid: true` لحمولة **غير موقَّعة**.
  // دلوقتي ما بتحكمش بالصلاحية إلا لما المستدعي يقول صريح إن التوقيع اتحقق (`verifyLicenseCode`
  // بيمرّر `true` بعد `crypto.verify`). المستدعي اللي بيناديها على حمولة خام بياخد `code_unverified`.
  if (signatureVerified !== true) {
    return { valid: false, reason: 'code_unverified', message: 'الحمولة ما اتحققتش بتوقيع — مش كود تفعيل.' };
  }
  if (!payload) {
    return { valid: false, reason: 'code_unverified', message: 'بيانات الكود غير مكتملة' };
  }

  if (!ACCEPTED_PRODUCT_IDS.includes((payload.productId || '').trim().toUpperCase())) {
    return { valid: false, reason: 'code_unverified', message: 'هذا الكود لا يخص هذا البرنامج' };
  }

  if ((payload.machineId || '').trim().toUpperCase() !== (currentMachineId || '').trim().toUpperCase()) {
    return { valid: false, reason: 'code_other_device', message: 'هذا الكود مخصص لجهاز آخر. تأكد من إرسال بصمة الجهاز الصحيحة.' };
  }

  const rawType = (payload.type || '').trim().toUpperCase();

  if (rawType === 'PERM' || rawType === 'PERMANENT') {
    return { valid: true, reason: 'code_valid', type: 'permanent', message: 'ترخيص دائم صالح', payload };
  }

  if (rawType === 'YEAR' || rawType === 'YEARLY') {
    const resolved = resolveExpiryDate(payload.expiry, payload.firstActivation || payload.issuedAt, 365);
    if (!resolved) {
      return { valid: false, reason: 'code_unverified', message: 'تاريخ انتهاء غير صالح' };
    }
    // بند 19 (حكم 11 ديسمبر 13:15: «المدة السنوية من تاريخ وضع كود التفعيل»): تاريخ الحمولة
    // بيوصف **مدة** الكود (365 يوم) — مش سقف بيقتل الكود قبل ما يتفعّل. الكود اللي قعد عند
    // العميل أسبوعين قبل ما يدخله كان بيترفض `code_expired` وده خسارة فلوس لعميل دفع.
    // الصف هو اللي بيحمل تاريخ الانتهاء الحقيقي (لحظة التفعيل + المدة) وهو اللي بيحكم.
    return {
      valid: true,
      reason: 'code_valid',
      type: 'yearly',
      expiresAt: resolved.dt.toISOString(),
      // A6: المدة من الحمولة الموقَّعة (durationDaysOf) بلا قص لـ365؛ 365 بديل بس.
      durationDays: durationDaysOf(payload, 365),
      message: 'ترخيص سنوي صالح حتى ' + resolved.expStr,
      payload
    };
  }

  // دعم أكواد التفعيل المؤقتة / التجريبية (مثل DAYS / DAY / TRIAL / TEMP / WEEK / TRIAL7 / DAYS7)
  const tempMatch = /^(TRIAL|DAYS?|TEMP|TEMPORARY|WEEK|MONTH|LIMITED|SHORT)(\d*)$/.exec(rawType);
  if (tempMatch) {
    const explicitDaysInType = tempMatch[2] ? Number(tempMatch[2]) : 0;
    const defaultDays = explicitDaysInType > 0
      ? explicitDaysInType
      : tempMatch[1] === 'MONTH'
        ? 30
        : 7;
    const resolved = resolveExpiryDate(payload.expiry, payload.firstActivation || payload.issuedAt, defaultDays);
    if (!resolved) {
      return { valid: false, reason: 'code_unverified', message: 'تاريخ انتهاء الكود المؤقت غير صالح' };
    }
    // بند 19 (حكم 11 ديسمبر 13:15: «المدة الأسبوعية من تاريخ وضع كود التفعيل»): الكود الموقَّع
    // بيقول مدته (7 أيام مثلاً)، مش بيقول إنه مات قبل ما يتفعّل. كان الرفض هنا بيقتل كود 7 أيام
    // اتولّد قبل 10 أيام ⇒ عميل دفع وطلع له «انتهت صلاحية الترخيص». المدة بتبدأ من التفعيل،
    // والصف هو اللي بيحمل تاريخ الانتهاء وبيحكم؛ وإعادة استعمال كود منتهي بيمنعها الصف في main.cjs.
    return {
      valid: true,
      reason: 'code_valid',
      type: 'temporary',
      expiresAt: resolved.dt.toISOString(),
      // DAYS<n>: المدة الموقَّعة في الحمولة هي الحكم، وn بديل بس لو الحمولة ما حملتهاش.
      durationDays: durationDaysOf(payload, defaultDays),
      message: 'تم التفعيل المؤقت بنجاح (صالح حتى ' + resolved.expStr + ')',
      payload
    };
  }

  return { valid: false, reason: 'code_unverified', message: 'نوع ترخيص غير معروف' };
}

function verifyLicenseCode(code, currentMachineId) {
  if (!code || typeof code !== 'string') {
    return { valid: false, reason: 'code_missing', message: 'كود التفعيل فارغ' };
  }

  // إزالة أي مسافات أو أسطر جديدة قد يضيفها النسخ من واتساب أو البريد
  const cleaned = cleanLicenseCode(code);
  const parts = cleaned.split('.');
  if (parts.length !== 3 || parts[0] !== CODE_PREFIX) {
    return { valid: false, reason: 'code_unverified', message: 'صيغة كود التفعيل غير صحيحة' };
  }

  let payloadStr, signature;
  try {
    payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
    signature = Buffer.from(parts[2], 'base64url');
  } catch {
    return { valid: false, reason: 'code_unverified', message: 'تعذّر قراءة كود التفعيل' };
  }

  let sigOk = false;
  try {
    sigOk = crypto.verify(null, Buffer.from(payloadStr, 'utf8'), PUBLIC_KEY_PEM, signature);
  } catch {
    sigOk = false;
  }
  if (!sigOk) {
    // (حكم 13:26) النص القديم كان بيقول للعميل «كود مزوّر أو تالف» لما يغلط في حرف واحد وهو بيدفع.
    // النص الجديد بيساعده يعيد المحاولة، وبيقول له يعمل إيه لو الكود صح ومع ذلك مرفوض.
    return {
      valid: false,
      reason: 'code_unverified',
      message: 'الكود مش مقروء أو مش مطابق للجهاز ده — راجع الكود وجرّب تاني. لو الكود صح ومع ذلك مرفوض، ابعت رقم الجهاز (Machine ID) للبائع.'
    };
  }

  return evaluatePayload(decodePayload(payloadStr), currentMachineId, true);
}

function isStoredLicenseValidForDevice(storedCode) {
  if (!storedCode) return { valid: false, reason: 'code_missing', message: 'لا يوجد ترخيص مخزَّن' };
  return verifyLicenseCodeForDevice(storedCode);
}

/**
 * تعريف واحد لـ«تفعيل حالي حاضر» (قرار المالك 2026-12-29): الاستيراد/الاستعادة
 * الكاملة تستبدل كل شيء عدا التفعيل الحالي إن وُجد، وإلا كود الملف المتحقق.
 * صف activated=1 منتهٍ أو بلا كود أو بكود جهاز آخر ليس تفعيلًا حاضرًا — كان
 * يعدّ حاضرًا فيحجب كودًا متحققًا في الملف ويظل البرنامج مقفلًا. الحاضر:
 * مفعّل + كود يتحقق لهذا الجهاز + (دائم أو انتهاء فعلي مستقبلي)، أو علامة
 * دفع قديم مربوطة ببصمة هذا الجهاز. الكود يصل مفكوكًا من المستدعي.
 */
function isCurrentActivationPresent(row, opts) {
  const o = opts || {};
  if (!row || !(row.activated === true || Number(row.activated) === 1)) return false;
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const type = String(row.type || '').toLowerCase();
  if (row.legacyPaidAt && row.machineIdHash && type && type !== 'trial') {
    const currentHash = o.machineIdHash || crypto.createHash('sha256').update(String(getMachineId() || '')).digest('hex');
    if (String(row.machineIdHash).toLowerCase() === String(currentHash).toLowerCase()) return true;
  }
  const code = String(row.licenseCode || '').trim();
  if (!code) return false;
  let verified;
  try { verified = typeof o.verify === 'function' ? o.verify(code) : verifyLicenseCodeForDevice(code); } catch { return false; }
  if (!verified || verified.valid !== true) return false;
  if (verified.type === 'permanent') return true;
  const candidates = [];
  const rowExp = row.expiresAt ? Date.parse(String(row.expiresAt)) : NaN;
  if (Number.isFinite(rowExp)) candidates.push(rowExp);
  const actMs = row.activatedAt ? Date.parse(String(row.activatedAt)) : NaN;
  const days = Number(verified.durationDays);
  if (Number.isFinite(actMs) && Number.isFinite(days) && days > 0) {
    const d = new Date(actMs);
    candidates.push(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 23, 59, 59, 999).getTime());
  }
  return candidates.length > 0 && Math.max(...candidates) > now;
}

function isStoredLicenseValid(storedCode, currentMachineId) {
  if (!storedCode) return { valid: false, reason: 'code_missing', message: 'لا يوجد ترخيص مخزَّن' };
  return verifyLicenseCode(storedCode, currentMachineId);
}

module.exports = {
  PRODUCT_ID,
  ACCEPTED_PRODUCT_IDS,
  CODE_PREFIX,
  getMachineId,
  // مفتاح الترخيص العام فقط. مفتاح التحديث منفصل (AGRI_UPDATE_PUBKEY_HEX) ولا يُشتق من هنا.
  PUBLIC_KEY_PEM,
  configureDeviceIdentity,
  configureHardwareIdentity,
  identityMachineId,
  machineIdCandidates,
  verifyLicenseCodeForDevice,
  isStoredLicenseValidForDevice,
  legacyMachineId,
  getHardwareFingerprint,
  encodePayload,
  decodePayload,
  cleanLicenseCode,
  evaluatePayload,
  verifyLicenseCode,
  isStoredLicenseValid,
  isCurrentActivationPresent
};
