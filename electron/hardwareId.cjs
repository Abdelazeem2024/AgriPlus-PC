'use strict';
/**
 * بصمة العتاد — هوية الجهاز اللي بتفضل بعد فورمات ويندوز (قرار المالك، ١٦ ديسمبر ٢٠٢٦)
 * ======================================================================================
 * الهدف: عميل يعمل فورمات ويثبّت ويندوز جديد على نفس الجهاز ⇒ يدخّل نفس كوده ويشتغل.
 *
 * ليه؟ البصمة القديمة كانت **هوية عشوائية** محفوظة في ملف جوّه مجلد الحساب
 * (`device-identity.bin`، `deviceIdentity.cjs`) — والفورمات بيمسح الملف، فالكود القديم مش
 * قابل للتحقق بعد الفورمات أصلاً. البصمة العتادية بتقرا من الفيرموير، والفورمات مش بيلمسها.
 *
 * الترتيب (قرار المالك، ومحدَّد بالأولوية):
 *   ١) SMBIOS UUID  — `Win32_ComputerSystemProduct.UUID`   (فيرموير، بيتغيّر بتبديل اللوحة)
 *   ٢) سيريال اللوحة — `Win32_BaseBoard.SerialNumber`      (فيرموير؛ placeholder على لوحات التجزئة)
 *   ٣) سيريال القرص  — `Win32_DiskDrive.SerialNumber`      (بيتغيّر بتبديل القرص بس، مش بالفورمات)
 *   ٤) CPU ID        — `Win32_Processor.ProcessorId`       **مش مصدر لوحده** — انظر تحت.
 *
 * CPU ID مستبعد من البصمة عن قصد: هو معرّف **موديل** مش وحدة (كل معالج من نفس الموديل
 * والـstepping بيرجّع نفس الرقم)، فبصمة مبنية عليه معناها كود واحد يفتح كل الأجهزة اللي
 * بSame معالج. لو مفيش ولا مصدر فريد مقروء، البرنامج بيرجع لهوية DPAPI (سلوك ما قبل التحديث)
 * بدل ما يخترع بصمة مش فريدة. (بيتسجّل في التشخيص إن CPU اتقرا واترفض.)
 *
 * ممنوع تماماً (قرار المالك): `MachineGuid` في الريجستري، سيريال الفوليوم، وأي حاجة بتتبدّل
 * بالفورمات.
 *
 * القراءة: `powershell.exe -NoProfile -NonInteractive` (WMIC اتشال من ويندوز ١١ 24H2).
 * كل الأوامر دي بتتقرا من حساب مستخدم عادي بلا أدمن. مفيش أدمن ولا كتابة.
 */
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ID_PREFIX = 'AGRI-HW1';

// قيم فيرموير مش حقيقية: اللوحة ما كتبتش UUID، أو BIOS مرجعي حاطط قيمة افتراضية مشتركة بين آلاف اللوحات.
const PLACEHOLDER_UUIDS = new Set([
  '00000000-0000-0000-0000-000000000000',
  'ffffffff-ffff-ffff-ffff-ffffffffffff',
  '03000200-0400-0500-0006-000700080009'
]);
const PLACEHOLDER_SERIALS = [
  /^to\s*be\s*filled\s*by\s*o\.?e\.?m\.?$/i,
  /^default\s*string$/i,
  /^system\s*serial\s*number$/i,
  /^serial\s*number$/i,
  /^none$/i,
  /^n\/?a$/i,
  /^unknown$/i,
  /^\.*$/,
  /^0+$/
];

function clean(value) {
  return String(value == null ? '' : value).trim();
}

function uuidUsable(value) {
  const s = clean(value).toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s)) return false;
  return !PLACEHOLDER_UUIDS.has(s);
}

function serialUsable(value) {
  const s = clean(value);
  if (s.length < 4) return false;
  return !PLACEHOLDER_SERIALS.some((re) => re.test(s));
}

/** البصمة من مصدر + قيمته. نفس الطول والشكل اللي الكود بيتوقعه (٣٢ هيكس كبير). */
function idFor(source, value) {
  return crypto
    .createHash('sha256')
    .update(`${ID_PREFIX}|${source}|${clean(value).toUpperCase()}`)
    .digest('hex')
    .substring(0, 32)
    .toUpperCase();
}

/**
 * دالة نقية: من القيم الخام لاختيار المصدر الأول الصالح. بتسجّل كل مصدر اترفض وليه،
 * عشان التشخيص على جهاز العميل يقول الحقيقة بدل «فشل».
 */
function pickHardwareId(raw) {
  const r = raw || {};
  const rejected = [];

  if (uuidUsable(r.uuid)) {
    return { source: 'smbios-uuid', value: clean(r.uuid).toUpperCase(), id: idFor('smbios-uuid', r.uuid), rejected };
  }
  rejected.push({ source: 'smbios-uuid', reason: clean(r.uuid) ? 'placeholder_or_invalid' : 'unreadable' });

  if (serialUsable(r.baseboard)) {
    return { source: 'baseboard-serial', value: clean(r.baseboard).toUpperCase(), id: idFor('baseboard-serial', r.baseboard), rejected };
  }
  rejected.push({ source: 'baseboard-serial', reason: clean(r.baseboard) ? 'placeholder_or_invalid' : 'unreadable' });

  const disks = Array.isArray(r.disks) ? r.disks : (clean(r.disk) ? [r.disk] : []);
  const usableDisk = disks.map(clean).filter((x) => serialUsable(x)).sort()[0]; // N5: ترتيب حتمي لا ترتيب تعداد
  if (usableDisk) {
    return { source: 'disk-serial', value: usableDisk.toUpperCase(), id: idFor('disk-serial', usableDisk), rejected };
  }
  rejected.push({ source: 'disk-serial', reason: disks.length ? 'placeholder_or_invalid' : 'unreadable' });

  // CPU بيتقرا وبيتسجّل، لكنه **مش** بصمة: معرّف موديل مش وحدة.
  rejected.push({ source: 'cpu-id', reason: clean(r.cpu) ? 'model_not_unit_identifier' : 'unreadable' });

  return { source: null, value: null, id: null, rejected };
}

const PS_SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '$cs = Get-CimInstance -ClassName Win32_ComputerSystemProduct',
  '$bb = Get-CimInstance -ClassName Win32_BaseBoard',
  '$dd = @(Get-CimInstance -ClassName Win32_DiskDrive | Where-Object { $_.SerialNumber } | Select-Object -First 4 | ForEach-Object { $_.SerialNumber })',
  '$cpu = (Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1).ProcessorId',
  '@{ uuid = $cs.UUID; baseboard = $bb.SerialNumber; disks = $dd; cpu = $cpu } | ConvertTo-Json -Compress'
].join('; ');

/** قراءة واحدة تجيب كل المصادر مع بعض — عملية PowerShell واحدة (~١ ثانية)، مش أربعة. */
function collectWindows() {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT], {
    timeout: 8000,
    encoding: 'utf8',
    windowsHide: true
  });
  const text = clean(out);
  if (!text) return {};
  const parsed = JSON.parse(text);
  return {
    uuid: parsed && parsed.uuid,
    baseboard: parsed && parsed.baseboard,
    disks: parsed && (Array.isArray(parsed.disks) ? parsed.disks : (parsed.disks ? [parsed.disks] : [])),
    cpu: parsed && parsed.cpu
  };
}

let cached = null;

/**
 * نتيجة القراءة مرة واحدة في عمر العملية: { id, source, value, rejected, reason }.
 * `opts.collect` للاختبار (حقن قيم عتاد بدل تشغيل PowerShell)، و`opts.platform` للاختبار كذلك.
 */
let cachedFailureAt = 0;
const FAILURE_CACHE_MS = 2 * 60 * 1000;

function resolve(opts) {
  const o = opts || {};
  // كاش الفشل له انتهاء (دقيقتان): فشل عابر لحظة الإقلاع ما يلزقش طول الجلسة،
  // وبنفس الوقت نداءات الإقلاع المتتالية ما تعيدش PowerShell كل مرة.
  if (cached && cachedFailureAt && Date.now() - cachedFailureAt > FAILURE_CACHE_MS) {
    cached = null;
    cachedFailureAt = 0;
  }
  if (cached && !o.collect && !o.platform && !o.fresh) return cached;
  const platform = o.platform || process.platform;
  // قارئ محقون (حارس أو تشخيص) بيتخطى شرط المنصة: القيم جاهزة، مفيش PowerShell يتشغّل.
  const collector = o.collect || (platform === 'win32' ? collectWindows : null);
  if (!collector) {
    const result = { id: null, source: null, value: null, rejected: [], reason: 'platform_not_windows' };
    if (!o.collect && !o.platform) cached = Object.freeze({ ...result, rejected: Object.freeze([...(result.rejected || [])]) });
    return cached && !o.collect && !o.platform ? cached : result;
  }
  let raw = {};
  try {
    raw = collector();
  } catch (e) {
    // ٢٠ ديسمبر (بطء الفتح ٣٠–٦٠ ثانية): الفشل نفسه يُحفظ مرة واحدة في عمر العملية.
    // كان بيرجع بلا حفظ، فكل نداء getMachineId عند الإقلاع (٤+ قبل النافذة، وغيرها
    // مع تحميل البيانات) يعيد تشغيل PowerShell المتزامن حتى مهلة ٨ ثوانٍ كاملة،
    // فيتجمّد فتح البرنامج. النتيجة واحدة في الحالتين (id:null) — الحفظ ما بيغيّرش
    // أي حكم ترخيص، بيمنع تكرار الانتظار بس. إعادة التشغيل محاولة جديدة.
    const failed = { id: null, source: null, value: null, rejected: [], reason: 'collect_failed: ' + (e && e.message ? e.message : String(e)) };
    if (!o.collect && !o.platform) { cached = failed; cachedFailureAt = Date.now(); }
    return failed;
  }
  const picked = pickHardwareId(raw);
  const result = { ...picked, reason: picked.id ? null : 'no_usable_hardware_source' };
  if (!o.collect && !o.platform) { cached = result; cachedFailureAt = 0; }
  return result;
}

function diagnostics() {
  const r = cached || { id: null, source: null, rejected: [], reason: 'not_read_yet' };
  return { source: r.source, id: r.id, rejected: r.rejected, reason: r.reason };
}

module.exports = { resolve, pickHardwareId, idFor, uuidUsable, serialUsable, diagnostics, ID_PREFIX, _resetCacheForTests: () => { cached = null; cachedFailureAt = 0; } };
