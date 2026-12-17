/**
 * ساعة التجربة على الجهاز، مش على حساب ويندوز (حكم المالك، 11 ديسمبر 2026)
 * =====================================================================
 * العيب المقيس (s13): على نفس الجهاز، حساب ويندوز A بدأ تجربته 2026-11-01، وحساب B
 * بدأ تجربة جديدة 2026-12-11 ⇒ تجربة ٣٠ يوماً لكل حساب ويندوز، بلا نهاية.
 * الحكم: البرنامج بيتباع للمحل، مش للحساب اللي فتحه، فالتجربة تبقى على الجهاز.
 *
 * التصميم:
 *   - المفتاح هو **نفس بصمة الجهاز الموجودة** (`license.cjs:getMachineId`)، مش هوية جديدة.
 *   - الحالة تتخزن في مكان مشترك على الجهاز (`%PROGRAMDATA%\Agri Plus\trial-state.json`
 *     على ويندوز)، مش في ملف الشخصية `%APPDATA%` اللي هو لكل يوزر.
 *   - الدمج بالأقدم دايماً: أي قيمة مشتركة أقدم من قيمة الملف الشخصي بتحل محلها، ومافيش
 *     طريق تتحرك فيه البداية لقدام (ده اللي بيمنع «تجربة جديدة»).
 *   - فشل الصلاحيات مش سبب لتجربة جديدة: لو المكان المشترك مش قابل للكتابة، القيمة
 *     المقروءة منه هي اللي بتحكم؛ ولو مش مقروء كمان، قيمة الملف الشخصي تفضل زي ما هي
 *     والمشكلة تتسمّى في اللوج، مفيش تاريخ جديد بيتولّد.
 *
 * الحدود: الملف ده حماية سلوكية مش حصانة. حساب ويندوز يملك المجلد المشترك يقدر يمسحه،
 * ومسحه مش بيولّد تجربة جديدة (المحلي بيفضل زي ما هو) لكنه بيرجّع الحماية لملف الشخصية.
 * الحماية الكاملة محتاجة إن المثبّت ينشئ المجلد بصلاحية كتابة لكل المستخدمين.
 *
 * ملاحظة تسليم: `trialClock.cjs` لازم يتضاف لقايمة `WATCHED_FILES` في `electron/integrity.cjs`
 * زي باقي ملفات الترخيص. الحقل ده اتعدّل في patch الترخيص (07)، فالسطر مش متكرر هنا عشان
 * الـpatchين يفضلوا قابلين للتطبيق كل واحد لوحده.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const STATE_FILE = 'trial-state.json';
// ١٢ ديسمبر: المجلد المشترك بقى هو مجلد التطبيق نفسه (`%PROGRAMDATA%\Agri Plus`) من
// `sharedStateDir.cjs` — مسار واحد للمولّد والمثبّت وساعة التجربة، مش نسخة تالتة من الاسم.
const STORE_VERSION = 1;

function statePath(sharedDir) {
  return path.join(sharedDir, STATE_FILE);
}

/**
 * قراءة زمن بأربع صيغ: ISO، وSQLite `datetime('now')` (`YYYY-MM-DD HH:MM:SS` بتوقيت UTC
 * بلا علامة منطقة)، ورقم بالمللي، وDate. نفس تطبيع `licenseState.trialExpiredAt`.
 */
function toMs(value) {
  if (value == null) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const raw = String(value).trim();
  if (!raw) return null;
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw;
  const t = Date.parse(sqliteUtc);
  return Number.isFinite(t) ? t : null;
}

function isoOf(ms) {
  return new Date(ms).toISOString();
}

function readStore(commonDir) {
  if (!commonDir) return { ok: false, data: null, reason: 'no_shared_dir' };
  let raw;
  try {
    raw = fs.readFileSync(statePath(commonDir), 'utf8');
  } catch (e) {
    const code = e && e.code;
    return { ok: false, data: null, reason: code === 'ENOENT' ? 'missing' : (code || 'unreadable') };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, data: null, reason: 'bad_json' };
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.machines || typeof parsed.machines !== 'object') {
    return { ok: false, data: null, reason: 'bad_shape' };
  }
  return { ok: true, data: parsed, reason: null };
}

function writeStore(commonDir, data) {
  if (!commonDir) return { ok: false, reason: 'no_shared_dir' };
  try {
    fs.mkdirSync(path.dirname(statePath(commonDir)), { recursive: true });
  } catch (e) {
    return { ok: false, reason: (e && e.code) || 'mkdir_failed' };
  }
  try {
    fs.writeFileSync(statePath(commonDir), JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, reason: null };
  } catch (e) {
    return { ok: false, reason: (e && e.code) || 'write_failed' };
  }
}

/** مدخل الجهاز من المخزن المشترك. مفتاحه بصمة الجهاز، فمجلد مشترك منقول ما بيعديش لجهاز تاني. */
function readEntry(commonDir, machineId) {
  const store = readStore(commonDir);
  if (!store.ok) return { found: false, trialStart: null, reason: store.reason };
  const key = String(machineId || '').trim().toUpperCase();
  const entry = key ? store.data.machines[key] : null;
  const ms = entry ? toMs(entry.trialStart) : null;
  if (ms == null) return { found: false, trialStart: null, reason: 'no_entry' };
  return { found: true, trialStart: isoOf(ms), reason: null, store: store.data };
}

/** كتابة مدخل الجهاز بأقدم تاريخ معروف. بتقرا-تعدّل-تكتب عشان مداخل الأجهزة التانية تفضل. */
function writeEntry(commonDir, machineId, trialStart, nowMs) {
  const key = String(machineId || '').trim().toUpperCase();
  if (!key) return { ok: false, reason: 'no_machine_id' };
  const startMs = toMs(trialStart);
  if (startMs == null) return { ok: false, reason: 'bad_trial_start' };
  const store = readStore(commonDir);
  const data = store.ok
    ? store.data
    : { version: STORE_VERSION, machines: {} };
  if (!data.version) data.version = STORE_VERSION;
  const prev = toMs((data.machines[key] || {}).trialStart);
  const earliest = prev == null ? startMs : Math.min(prev, startMs);
  data.machines[key] = {
    trialStart: isoOf(earliest),
    firstSeenAt: (data.machines[key] || {}).firstSeenAt || isoOf(nowMs),
    updatedAt: isoOf(nowMs)
  };
  const written = writeStore(commonDir, data);
  return { ok: written.ok, reason: written.reason, trialStart: isoOf(earliest) };
}

/**
 * حكم الدمج: الأقدم بيفوز، والبداية ما بتتحركش لقدام أبداً.
 * @returns {{trialStart:string, source:'shared'|'local'|'now', movedBack:boolean, sharedReadable:boolean, sharedReason:string|null}}
 */
function mergeTrialStart(opts) {
  const o = opts || {};
  const nowMs = toMs(o.now) != null ? toMs(o.now) : Date.now();
  const localMs = toMs(o.localStart);
  const sharedMs = toMs(o.sharedStart);
  const sharedReadable = sharedMs != null;
  const sharedReason = sharedReadable ? null : (o.sharedReason || null);

  if (localMs == null && sharedMs == null) {
    return { trialStart: isoOf(nowMs), source: 'now', movedBack: false, sharedReadable, sharedReason };
  }
  if (localMs == null) {
    return { trialStart: isoOf(sharedMs), source: 'shared', movedBack: false, sharedReadable, sharedReason };
  }
  if (sharedMs == null) {
    return { trialStart: isoOf(localMs), source: 'local', movedBack: false, sharedReadable, sharedReason };
  }
  // أي تاريخ لقدام من المحلي = تمديد تجربة، فمرفوض: المحلي بيفضل.
  if (sharedMs < localMs) {
    return { trialStart: isoOf(sharedMs), source: 'shared', movedBack: true, sharedReadable, sharedReason };
  }
  return { trialStart: isoOf(localMs), source: 'local', movedBack: false, sharedReadable, sharedReason };
}

/**
 * الخطوة الكاملة عند الإقلاع: اقرا مدخل الجهاز، احكم بالأقدم، واكتب أقدم تاريخ معروف
 * للمخزن المشترك (أفضل جهد). ما بترميش استثناء أبداً، وبتقول كل حاجة حصلت.
 */
function syncDeviceTrial(opts) {
  const o = opts || {};
  const nowMs = toMs(o.now) != null ? toMs(o.now) : Date.now();
  const entry = readEntry(o.commonDir, o.machineId);
  const merged = mergeTrialStart({
    localStart: o.localStart,
    sharedStart: entry.trialStart,
    sharedReason: entry.reason,
    now: nowMs
  });
  const write = writeEntry(o.commonDir, o.machineId, merged.trialStart, nowMs);
  return {
    ...merged,
    changed: merged.movedBack,
    sharedFound: entry.found,
    sharedWritable: !!write.ok,
    writeReason: write.reason || null,
    sharedPath: o.commonDir ? statePath(o.commonDir) : null
  };
}

module.exports = {
  STATE_FILE,
  // اسم المجلد بقى في `sharedStateDir.cjs` (مصدر واحد للمولّد والمثبّت وساعة التجربة).
  APP_DIR: require('./sharedStateDir.cjs').APP_DIR_NAME,
  statePath,
  toMs,
  readEntry,
  writeEntry,
  mergeTrialStart,
  syncDeviceTrial
};
