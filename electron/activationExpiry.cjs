/**
 * المدة من تاريخ التفعيل، مش من تاريخ التوليد (حكم المالك، 11 ديسمبر 2026)
 * ====================================================================
 * القرار بالحرف: «يقفل الجهاز بعد المدة السنوية، والمدة الأسبوعية من تاريخ وضع كود التفعيل».
 * يعني: سنوي = ٣٦٥ يوم من يوم وضع الكود، أسبوعي = ٧ أيام من يوم وضع الكود، و`PERM` بلا انتهاء.
 *
 * الكود الموقَّع بيحمل تاريخ انتهاء **مطلق** (تاريخ الإصدار + المدة)، فالمدة نفسها بتتستخرج منه:
 *   المدة = (تاريخ الانتهاء الموقَّع − تاريخ الإصدار)
 * وبعد كده تاريخ الصف = (لحظة التفعيل + المدة)، وده اللي بيحكم بعد كده.
 *
 * أثر لازم يتقال: لو الكود قعد عند العميل مدة قبل التفعيل، المدة بتبدأ من التفعيل. والطرف التاني
 * إن الكود الموقَّع مش سقف للصف: صف اتفعّل متأخر بيعدّي التاريخ الموقَّع (ده نتيجة القرار نفسه).
 *
 * الحد: `PERM` مالوش مدة، فبيرجع null وبيحكم تاريخه الموقَّع (اللي هو «مفيش تاريخ»).
 */
'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;

function toMs(value) {
  if (value == null) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const raw = String(value).trim();
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

/** 'YYYYMMDD' أو 'YYYY-MM-DD' أو 'YYYY/MM/DD' → { y, m, d } */
function parseYmd(value) {
  const raw = String(value == null ? '' : value).trim();
  if (/^\d{8}$/.test(raw)) {
    return { y: Number(raw.slice(0, 4)), m: Number(raw.slice(4, 6)), d: Number(raw.slice(6, 8)) };
  }
  const m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(raw);
  if (m) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  return null;
}

function endOfLocalDay(parts) {
  const dt = new Date(parts.y, parts.m - 1, parts.d, 23, 59, 59, 999);
  if (isNaN(dt.getTime()) || dt.getFullYear() !== parts.y || dt.getMonth() !== parts.m - 1 || dt.getDate() !== parts.d) return null;
  return dt.getTime();
}

/**
 * المدة اللي الكود بيمثلها بالأيام: (تاريخ الانتهاء الموقَّع − تاريخ الإصدار).
 * لو الحمولة حاملة عدد أيام صريح (صيغة نسبية) بناخده زي ما هو.
 */
/**
 * A6: مصدر المدة الواحد. عقد المولّد: الكود الموقَّع بيحمل مدته — صريحة بالأيام
 * (`DAYS7` وحقل انتهاء نسبي) أو فرق (الانتهاء الموقَّع − الإصدار) لـYEAR/DAYS بتاريخ.
 * المدة الموقَّعة بتتاخد زي ما هي بلا قص صامت (حمولة فرقها ٧٢٩ يوم = ٧٢٩، مش ٣٦٥)،
 * و`declaredDays` (٣٦٥ للسنة، n لـDAYS<n>) بديل بس لما الحمولة ما تحملهاش.
 * المدة بتتطبق من لحظة التفعيل على الكمبيوتر، مش من التوليد.
 */
function durationDaysOf(payload, declaredDays) {
  const declared = Number.isFinite(Number(declaredDays)) && Number(declaredDays) > 0
    ? Math.round(Number(declaredDays)) : null;
  if (!payload || typeof payload !== 'object') return declared;
  const expRaw = String(payload.expiry == null ? '' : payload.expiry).trim();
  const expParts = parseYmd(expRaw);
  if (!expParts) {
    const asDays = /^(\d{1,4})(?:D|DAYS?)?$/i.exec(expRaw);
    const n = asDays ? Number(asDays[1]) : NaN;
    return Number.isFinite(n) && n > 0 ? n : declared;
  }
  const issuedParts = parseYmd(payload.issuedAt) || parseYmd(payload.firstActivation);
  if (!issuedParts) return declared;
  const expMs = endOfLocalDay(expParts);
  const issuedMs = endOfLocalDay(issuedParts);
  if (expMs == null || issuedMs == null) return declared;
  const days = Math.round((expMs - issuedMs) / DAY_MS);
  return days > 0 ? days : declared;
}

/** لحظة الانتهاء = نهاية اليوم المحلي بعد (المدة) يوم من لحظة التفعيل. */
function effectiveExpiryMs(payload, activatedAtMs) {
  const days = durationDaysOf(payload);
  const base = toMs(activatedAtMs);
  if (days == null || base == null) return null;
  const d = new Date(base);
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 23, 59, 59, 999);
  return isNaN(target.getTime()) ? null : target.getTime();
}

/**
 * تاريخ الانتهاء اللي يتكتب في صف الترخيص عند التفعيل.
 * بيرجع ISO، أو `verified.expiresAt` لو مفيش مدة (PERM) أو مفيش حمولة.
 *
 * opts.floorMs  = تاريخ انتهاء الصف الحالي (لو موجود)
 * opts.sameCode = نفس الكود اللي كتب الصف الحالي
 *
 * قاعدة التجديد (توجيه ١٣:١٦ لحد ما المالك يرد): الكود الجديد بيكمّل من آخر يوم — يعني
 * الأساس = max(لحظة الكتابة, تاريخ الصف الحالي) وبعديه المدة. ونفس الكود لو اتحقق تاني
 * (كل إقلاع) بيرجع لنفس الأساس (تاريخ التفعيل المحفوظ) فمافيش عدّ مزدوج.
 * وفي الحالتين الصف ما بيتقصّرش أبداً.
 */
function expiryForRow(verified, activatedAtMs, opts) {
  if (!verified || !verified.valid) return null;
  const floorMs = toMs(opts && opts.floorMs);
  const sameCode = !!(opts && opts.sameCode);
  const storedMs = toMs(opts && opts.storedActivatedMs); // تاريخ التفعيل المحفوظ في الصف
  const actMs = toMs(activatedAtMs);
  let baseMs;
  if (sameCode) {
    if (storedMs != null) {
      baseMs = storedMs; // نفس الكود: الأساس ثابت (تاريخ التفعيل المحفوظ) ⇒ مافيش عدّ مزدوج
    } else if (floorMs != null) {
      return new Date(floorMs).toISOString(); // مفيش أساس محفوظ: الصف زي ما هو، ما نعيدش الحساب
    } else {
      baseMs = actMs != null ? actMs : Date.now();
    }
  } else {
    baseMs = actMs != null ? actMs : Date.now();
    if (floorMs != null && floorMs > baseMs) baseMs = floorMs; // التجديد بيكمّل من آخر يوم
  }
  // A6: مدة واحدة — اللي التحقق رجّعها من durationDaysOf، ولو غابت تتحسب من الحمولة بنفس الدالة.
  const days = durationDaysOf(verified.payload, verified.durationDays);
  let ms = days != null ? effectiveExpiryMs({ expiry: String(days) }, baseMs) : null;
  if (ms == null) return verified.expiresAt || null; // PERM: بلا تاريخ، ومش بيورث تاريخ حد
  const out = (floorMs != null && floorMs > ms) ? floorMs : ms; // ما بيتقصّرش
  return new Date(out).toISOString();
}

/**
 * «الصف الأبعد هو الحكم»: الكود الموقَّع بيقول «منتهي» عند تاريخ الإصدار + المدة، والصف بيقول
 * تاريخ التفعيل + المدة (أبعد). القاعدة: لو تاريخ الصف لسه في المستقبل، الكود ما بيقصّرش الرخصة.
 */
function rowGoverns(verification, rowExpiresAt, nowMs) {
  if (!verification || verification.reason !== 'code_expired') return verification;
  const rowMs = toMs(rowExpiresAt);
  const now = toMs(nowMs) != null ? toMs(nowMs) : Date.now();
  if (rowMs != null && rowMs > now) {
    return { ...verification, valid: true, reason: 'code_valid', expiresAt: rowExpiresAt };
  }
  return verification;
}

/**
 * الانتهاء الفعلي لصف الترخيص **بلا كتابة** (مسار القراءة) — قاعدة واحدة مع مسار التحقق:
 *   • أساس `'activation'` (الصف اترحّل خلاص): المخزَّن هو الحكم. الترحيل بيحصل **مرة واحدة**،
 *     وبعده إعادة الحساب من التفعيل كانت بتحوّل صفاً منتهياً إلى ساري كل مرة يتقرا فيها.
 *   • أساس `'issue'` (صف 1٫٧٫٦ ما اترحّلش): الأبعد بين المخزَّن و(لحظة التفعيل + المدة)، لأن
 *     المخزَّن القديم محسوب من تاريخ **الإصدار**، والعميل اللي فعّل متأخر لسه في مدته.
 * ما بيكتبش في القاعدة: الكتابة عند التحقق بس.
 */
function rowEffectiveExpiry(o) {
  const opts = o || {};
  const basis = String(opts.basis || 'issue').toLowerCase();
  const storedMs = toMs(opts.storedExpiresAt);
  const actMs = toMs(opts.activatedAt);
  const days = Number.isFinite(Number(opts.durationDays)) && Number(opts.durationDays) > 0
    ? Number(opts.durationDays)
    : durationDaysOf(opts.payload);
  let periodMs = null;
  if (actMs != null && days != null) {
    const d = new Date(actMs);
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 23, 59, 59, 999);
    periodMs = isNaN(target.getTime()) ? null : target.getTime();
  }
  if (basis === 'activation') {
    if (storedMs != null) return { ms: storedMs, basis: 'activation', reanchored: false };
    if (periodMs != null) return { ms: periodMs, basis: 'activation', reanchored: false };
    return { ms: null, basis: 'activation', reanchored: false };
  }
  if (storedMs == null && periodMs == null) return { ms: null, basis, reanchored: false };
  if (storedMs == null) return { ms: periodMs, basis, reanchored: true };
  if (periodMs == null) return { ms: storedMs, basis, reanchored: false };
  return { ms: Math.max(storedMs, periodMs), basis, reanchored: periodMs > storedMs };
}

module.exports = { durationDaysOf, effectiveExpiryMs, expiryForRow, rowGoverns, rowEffectiveExpiry };
