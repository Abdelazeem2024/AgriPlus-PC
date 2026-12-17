/**
 * قارئ/كاتب سجل الترخيص الواحد (بند 10، حكم المالك 19:48).
 * ==========================================================
 * كان فيه قارئين بقواعد مختلفة: main.cjs بيدمج السجل اللي في الذاكرة فوق الملف،
 * وdb.cjs:2645 بيقرا الملف لوحده. النتيجة إن حكم الترخيص في مسار القراءة ممكن يختلف
 * عن حكم الإقلاع لنفس اللحظة (الذاكرة فيها آخر ختم لسه ما اتكتبش على القرص).
 * دلوقتي الاتنين بيقروا من هنا: نفس الدمج، نفس القاعدة.
 *
 * فشل الكتابة (مجلد بيانات غير قابل للكتابة) ما يضيّعش العدّ بصمت: الذاكرة تكمل على الملف،
 * والنتيجة بترجع false عشان المستدعي يسمّيها (recordPersisted:false + ملاحظة).
 */
'use strict';

const fs = require('fs');
const path = require('path');

let memory = null;

function recordPath(userDataDir) {
  return path.join(userDataDir, 'license-record.json');
}

function readFromDir(dir) {
  if (!dir) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(recordPath(dir), 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

/**
 * ١٢ ديسمبر: المكان **المشترك على الجهاز** بيتقرا الأول، وبعده ملف الحساب. السبب: `userData`
 * لكل حساب ويندوز، والترخيص مربوط بالجهاز (شكوى المالك: بعد تحديث طلب كوداً جديداً ونفس البصمة).
 * أي مفتاح في المشترك بيغلب الشخصي؛ ولو المشترك مش موجود بنرجع للشخصي زي قبل التغيير.
 */
/**
 * ١٢ ديسمبر (قارئ K): الدمج كان `{...personal, ...shared}` — فقيمة `null` في الملف المشترك كانت
 * **بتغطي** تاريخاً حقيقياً في ملف الحساب (مقاس: ختم `firstDifferedAt` في الشخصي اتمسح والمهلة
 * رجعت ١٤ يوم). القيمة الغائبة/الفارغة مش قيمة: المشترك بيغلب بس لما يحمل شيئاً فعلاً.
 */
function isPresent(value) {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  return true;
}

function mergeRecords(personal, shared) {
  const out = { ...personal };
  for (const [key, value] of Object.entries(shared || {})) {
    if (isPresent(value) || !isPresent(out[key])) out[key] = value;
  }
  return out;
}

function read(userDataDir, sharedDir) {
  const personal = readFromDir(userDataDir);
  const shared = readFromDir(sharedDir);
  const fileRecord = mergeRecords(personal, shared);
  return memory ? mergeRecords(fileRecord, memory) : fileRecord;
}

/**
 * ١٢ ديسمبر (بلاغ المالك: «حل جذري»): المكان المشترك على مستوى الجهاز هو **المصدر الوحيد للحقيقة**،
 * وملف الحساب احتياطي بيتبعه. بتتنادى في كل إقلاع قبل أي قراءة:
 *   - المشترك فيه كود والشخصي فاضي/مختلف ⇒ الشخصي يتحدّث من المشترك (والاختلاف يتسجّل، ما بيتصلحش بالصامت).
 *   - المشترك فاضي والشخصي فيه كود ⇒ **ترحيل فوري** للمشترك، ويتسجّل في السجل بتاريخه.
 *   - المشترك مش قابل للكتابة ⇒ الشخصي شغال عادي، والمحاولة بتتكرر في كل إقلاع لحد ما تنجح.
 */
function syncAcrossDirs(userDataDir, sharedDir, nowIso) {
  const now = nowIso || new Date().toISOString();
  const log = [];
  if (!sharedDir) return { ok: false, action: 'no_shared_dir', log };
  const shared = readFromDir(sharedDir);
  const personal = readFromDir(userDataDir);
  const sharedCode = String(shared.licenseCode || '').trim();
  const personalCode = String(personal.licenseCode || '').trim();

  if (sharedCode && personalCode && sharedCode !== personalCode) {
    const merged = { ...mergeRecords(personal, shared), recordSync: { ...(shared.recordSync || {}), lastConflictAt: now, lastConflictKept: 'shared' } };
    writeToDir(userDataDir, JSON.stringify(merged, null, 2));
    log.push({ at: now, action: 'conflict_shared_wins', personalCodeLen: personalCode.length });
    return { ok: true, action: 'conflict_shared_wins', log };
  }
  if (sharedCode) {
    if (personalCode !== sharedCode) writeToDir(userDataDir, JSON.stringify(mergeRecords(personal, shared), null, 2));
    return { ok: true, action: 'shared_present', log };
  }
  if (personalCode) {
    const payload = { ...personal, recordSync: { ...(personal.recordSync || {}), migratedAt: now, migratedFrom: 'userData', migratedTo: 'shared' } };
    const text = JSON.stringify(payload, null, 2);
    if (writeToDir(sharedDir, text)) {
      writeToDir(userDataDir, text); // نسخة احتياطية في ملف الحساب، والمشترك هو المرجع
      log.push({ at: now, action: 'migrated_to_shared', from: 'userData', to: 'shared' });
      return { ok: true, action: 'migrated_to_shared', log };
    }
    log.push({ at: now, action: 'migration_pending_retry', from: 'userData', to: 'shared' });
    return { ok: false, action: 'migration_pending_retry', log };
  }
  return { ok: true, action: 'empty', log };
}

let lastWriteDir = null;
function writeToDir(dir, payload) {
  try {
    const p = recordPath(dir);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    // السجل بيحمل الكود (إعادة بناء الصف لو القاعدة ضاعت)، فبنتكتب 0600 على الأنظمة اللي بتدعمها.
    fs.writeFileSync(p, payload, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(p, 0o600); } catch { /* نظام ما بيدعمش chmod: الصلاحيات من المجلد */ }
    return true;
  } catch {
    return false;
  }
}

/**
 * ١٢ ديسمبر: بنكتب في المكان المشترك الأول (عشان يبان لأي حساب ويندوز على الجهاز). لو الكتابة
 * هناك فشلت (صلاحيات/ACL) بنكتب في ملف الحساب عادي — **من غير رسالة خطأ ومن غير تعطيل**،
 * والنتيجة بتسمّى في `lastWriteDir` عشان أي تقرير يقول الحقيقة.
 */
function write(userDataDir, record, sharedDir) {
  memory = { ...(record || {}) };
  const payload = JSON.stringify(record || {}, null, 2);
  // ١٢ ديسمبر: بنكتب في الاتنين — المشترك هو المرجع، وملف الحساب نسخة احتياطية (لو المشترك اتمسح
  // أو الصلاحيات اتغيّرت، الكود لسه موجود ويتُرحّل تاني في أول إقلاع). فشل واحد ما بيفشّلش التاني.
  const wroteShared = !!(sharedDir && writeToDir(sharedDir, payload));
  const wrotePersonal = writeToDir(userDataDir, payload);
  lastWriteDir = wroteShared ? 'shared' : (wrotePersonal ? 'personal' : null);
  return wroteShared || wrotePersonal;
}

/** للاختبارات فقط: تصفير الذاكرة كأن العملية اتعادت. */
function resetMemory() {
  memory = null;
}

/**
 * ١٢ ديسمبر (قارئ J + قرار المالك): صف قديم `activated=1` بنوع مدفوع **بلا كود مخزَّن** (نسخ ما
 * كانتش بتخزّن الكود) كان بيطلب كود جديد ويتقفل على عميل دافع. الترحيل بيكتب خط الأساس
 * (lastState/firstVerifiedAt/machineIdHash/legacyPaidAt) — وآلة الحالة بتستثني `code_missing`
 * من التصعيد **بس** لما الصف مدفوع والسجل فيه legacyPaidAt والبصمة مطابقة.
 */
const PAID_TYPES = new Set(['permanent', 'perm', 'lifetime', 'full', 'yearly']);

function backfillLegacyPaidRow(record, row, opts) {
  const o = opts || {};
  const r = record && typeof record === 'object' ? record : {};
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  if (r.legacyPaidAt) return { patch: {}, changed: false, reason: 'already_migrated' };
  if (!row || row.activated !== true) return { patch: {}, changed: false, reason: 'not_activated' };
  const type = String(row.type || '').trim().toLowerCase();
  if (!PAID_TYPES.has(type)) return { patch: {}, changed: false, reason: 'not_paid_type' };
  if (type === 'yearly') {
    const exp = Date.parse(String(row.expiresAt || ''));
    if (!Number.isFinite(exp) || exp <= now) return { patch: {}, changed: false, reason: 'yearly_expired' };
  }
  if (String(row.licenseCode || '').trim() || String(r.licenseCode || '').trim()) {
    return { patch: {}, changed: false, reason: 'code_present' };
  }
  const patch = { legacyPaidAt: new Date(now).toISOString() };
  if (!r.firstVerifiedAt) patch.firstVerifiedAt = patch.legacyPaidAt;
  if (!r.machineIdHash && o.machineIdHash) patch.machineIdHash = o.machineIdHash;
  return { patch, changed: true, reason: 'legacy_paid_without_code' };
}

module.exports = { read, write, backfillLegacyPaidRow, syncAcrossDirs, readFromDir, mergeRecords, recordPath, resetMemory, get lastWriteDir() { return lastWriteDir; } };
