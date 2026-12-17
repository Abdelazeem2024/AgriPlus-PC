/**
 * M-52 — مهلة فحص «الشغل غير المحفوظ» ما تتحولش لـ«مفيش شغل».
 *
 * المقيس قبل: `Promise.race` بمهلة 1200 مللي في `main.cjs`، واللي بيطلع من السباق هو `false` —
 * يعني فحص اتأخر (جهاز بطيء أو قاعدة كبيرة) كان بيتقري «مفيش شغل» والنافذة تتقفل **بلا حوار**،
 * وشغل غير محفوظ يضيع.
 *
 * الحكم هنا (مش في main.cjs) عشان يتقاس بمؤقتات مزيفة: النتيجة `'unsaved' | 'clean'`،
 * والمهلة بترجع `'unsaved'` — الشك بيتحل لصالح السؤال مش لصالح الإغلاق.
 */
'use strict';

const PROBE_TIMEOUT_MS = 1200;

function probeUnsavedWork(opts) {
  const o = opts || {};
  const timeoutMs = Number.isFinite(o.timeoutMs) ? Number(o.timeoutMs) : PROBE_TIMEOUT_MS;
  const setTimer = o.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer || ((h) => clearTimeout(h));
  return new Promise((resolve) => {
    let settled = false;
    const finish = (verdict) => {
      if (settled) return;
      settled = true;
      try { clearTimer(handle); } catch { /* ignore */ }
      resolve(verdict);
    };
    const handle = setTimer(() => finish('unsaved'), timeoutMs);
    Promise.resolve()
      .then(() => (typeof o.probe === 'function' ? o.probe() : o.probe))
      .then((value) => finish(value === true ? 'unsaved' : 'clean'))
      .catch(() => finish('unsaved')); // فحص رفض = مش معروف = اسأل
  });
}

module.exports = { probeUnsavedWork, PROBE_TIMEOUT_MS };
