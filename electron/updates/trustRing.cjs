'use strict';
/**
 * AGP-080 (الجزء التاني) — «قايمة مفاتيح، مش مفتاح واحد».
 *
 * `trust.cjs` بيفضل **مفتاح واحد** بالشكل القانوني الوحيد اللي بوابة `scripts/update-key-gate.cjs`
 * بتقبله، وهو المفتاح اللي بيوقّع. المفاتيح القديمة بتتحط هنا **للتحقق بس**، وكل واحدة معاها تاريخ
 * انتهاء مكتوب. بعد التاريخ ده توقيعها ما بيتقبلش، والرفض مسمّى (`UPDATE_KEY_EXPIRED`) ورسالته
 * بتقول التاريخ والحل. أي مفتاح في القايمة بلا تاريخ انتهاء أو مش Ed25519 ⇒ القايمة كلها مرفوضة
 * (`INVALID_KEY_ENTRY`) — مفيش مفتاح بيتقبل للأبد بالغلط.
 */
const { publicKey, readSigned } = require('./manifest.cjs');
const CURRENT_PEM = require('./trust.cjs');

// مفاتيح قديمة للتحقق فقط: { pem, notAfter: ISO, label }. القايمة فاضية لحد أول تدوير حقيقي.
const RETIRED = [];

function ringFail(code, message) {
  return Object.assign(new Error(message || code), { code });
}

function toKey(material) {
  // المفتاح ممكن ييجي PEM نص، أو KeyObject محلول جاهز (الكنترولر والمسار القديم بيستخدموا الاتنين).
  if (material && typeof material === 'object' && material.type === 'public' && material.asymmetricKeyType) return material;
  return publicKey(material);
}

function entry(value, role, index) {
  const where = role === 'current' ? 'المفتاح الحالي' : `المفتاح القديم رقم ${index + 1}`;
  if (!value || !value.pem) throw ringFail('INVALID_KEY_ENTRY', `${where}: مفيش مفتاح عام في القايمة.`);
  let key;
  try { key = toKey(value.pem); }
  catch { throw ringFail('INVALID_KEY_ENTRY', `${where}: مش مفتاح Ed25519 بالشكل القانوني.`); }
  if (role === 'current') return { role, key, notAfter: null, notAfterMs: null, label: String(value.label || '') };
  const notAfter = value.notAfter;
  const ms = typeof notAfter === 'string' ? Date.parse(notAfter) : NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== notAfter) {
    throw ringFail('INVALID_KEY_ENTRY', `${where}: لازم تاريخ انتهاء بصيغة ISO كاملة (مثال 2027-01-01T00:00:00.000Z) — مفيش مفتاح قديم بلا صلاحية.`);
  }
  return { role, key, notAfter, notAfterMs: ms, label: String(value.label || '') };
}

function buildRing({ current = CURRENT_PEM, retired = RETIRED } = {}) {
  const entries = [entry({ pem: current }, 'current', 0)];
  const old = Array.isArray(retired) ? retired : [];
  old.forEach((value, index) => entries.push(entry(value, 'retired', index)));
  return entries;
}

function expiredMessage(e) {
  return `التحديث موقّع بمفتاح قديم انتهت صلاحيته في ${e.notAfter}${e.label ? ` (${e.label})` : ''} — نزّل النسخة الجديدة من صفحة التحميل.`;
}

function signedBy(raw, key, now) {
  try { return { ok: true, payload: readSigned(raw, key, now) }; }
  catch (err) { return { ok: false, code: (err && err.code) || 'INVALID_SIGNATURE', err }; }
}

/**
 * بيقرا البيان الموقّع ويرجّع `{ payload, role, notAfter }`. بيجرّب المفتاح الحالي وبعده المفاتيح
 * القديمة اللي لسه في مدتها. توقيع مفتاح قديم انتهى ⇒ `UPDATE_KEY_EXPIRED`. مفتاح بره القايمة ⇒
 * `INVALID_SIGNATURE`. أي رفض تاني (حمولة/تاريخ/إصدار) بيطلع زي ما هو.
 */
function readSignedWithRing(raw, now = Date.now(), options) {
  const entries = buildRing(options);
  for (const e of entries) {
    const past = e.role === 'retired' && now >= e.notAfterMs;
    const result = signedBy(raw, e.key, now);
    if (result.ok) {
      if (past) throw ringFail('UPDATE_KEY_EXPIRED', expiredMessage(e));
      return { payload: result.payload, role: e.role, notAfter: e.notAfter };
    }
    // التوقيع طالع من المفتاح ده فعلًا والرفض جاي من الحمولة نفسها.
    if (result.code !== 'INVALID_SIGNATURE') {
      if (past) throw ringFail('UPDATE_KEY_EXPIRED', expiredMessage(e));
      throw result.err;
    }
  }
  throw ringFail('INVALID_SIGNATURE', 'توقيع التحديث مش من مفتاح معروف للبرنامج.');
}

module.exports = { CURRENT_PEM, RETIRED, buildRing, readSignedWithRing };
