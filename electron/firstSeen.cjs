/**
 * `first_seen_at`: أول لحظة نعرفها عن القاعدة على الجهاز — والسقف اللي بيمنع تمديد التجربة بساعة مقدَّمة.
 * ==================================================================================================
 * ١٢ ديسمبر (مراجعة خارجية): الحكم بقى `min(trial_start, first_seen_at)`، بس `first_seen_at` كان
 * بيتحسب من `Date.now()`. فقاعدة بتتولد وساعة الجهاز مقدَّمة ٢٠ يوم كانت بتاخد `first_seen_at`
 * = الآن+20 ⇒ السقف +50 يوم بدل +30. التاريخ المستقبلي في الصف أو في النسخة اتقفل، وساعة أول
 * تشغيل ما اتقفلتش.
 *
 * القاعدة: `first_seen_at` ما يعديش **تاريخ البيلد** — رقم مختوم جوه التطبيق
 * (`electron/build-id.json` → `generatedAt`)، المستخدم ما يقدرش يزوّره بساعة الجهاز.
 * الترتيب: الأقدم بين (الآن، trial_start لو ماضي، تاريخ البيلد).
 */
'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;

/** `trial_start` ممكن يكون نص SQLite بتوقيت UTC بلا منطقة ('2026-11-10 03:53:00') أو ISO. */
function parseStored(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
  const t = Date.parse(sqliteUtc);
  return Number.isFinite(t) ? t : null;
}

/**
 * @param {{nowMs?:number, trialStart?:string|number|null, buildMs?:number|null}} opts
 * @returns {{ms:number, cappedBy:string, capped:boolean}}
 */
function computeFirstSeenAt(opts) {
  const o = opts || {};
  const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
  let best = nowMs;
  let cappedBy = 'now';
  const trialMs = parseStored(o.trialStart);
  if (trialMs != null && trialMs <= nowMs && trialMs < best) { best = trialMs; cappedBy = 'trial_start'; }
  // AGP-051 (مقاس المشرف ١١:٢١): كان `firstSeenAt` بيتسقّف على **تاريخ البيلد**، فتثبيت اتبنى
  // ٥/١١ واتشغّل أول مرة ١٥/١٢ بياخد firstSeenAt = ٥/١١ ⇒ التجربة منتهية من أول إقلاع.
  // القاعدة الصح: البيلد ما ينزلش بالتاريخ لتحت أبداً — أول تشغيل حقيقي هو بداية التجربة.
  // البيلد بيستخدم بس كإشارة على **ساعة مقدّمة**: لو تاريخ البيلد نفسه في المستقبل، بنمسك
  // «الآن» كبداية (الاسم `build` بيفضل للتوافق مع القارئ).
  const buildMs = Number.isFinite(o.buildMs) ? o.buildMs : null;
  if (buildMs != null && buildMs > nowMs && best >= buildMs) { best = nowMs; cappedBy = 'build'; }
  return { ms: best, cappedBy, capped: cappedBy === 'build' };
}

module.exports = { computeFirstSeenAt, parseStored, DAY_MS };
