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
const crypto = require('crypto');

let memory = null;

function recordPath(userDataDir) {
  return path.join(userDataDir, 'license-record.json');
}

// M10 (1.7.52): كود التفعيل ما يتخزنش نصاً صريحاً بره القاعدة. يتشفر AES-256-GCM
// بمفتاح سلامة الجهاز (DPAPI) لما متاح، وإلا بمفتاح مربوط ببصمة الجهاز المسجلة.
// النص الصريح القديم (1.7.51) يُقرأ للترحيل ويُعاد كتابته مشفراً في أول كتابة.
function recordKey(userDataDir, record) {
  const sk = safetyKeyOf(userDataDir);
  if (sk) return { key: crypto.createHash('sha256').update('agri-license-record|' + sk).digest(), keyId: crypto.createHash('sha256').update(sk).digest('hex').slice(0, 16) };
  // Fallback: random per-install key file beside userData (0600), never derivable from the record itself.
  try {
    const keyPath = path.join(userDataDir, '.license-record-key');
    let raw = '';
    try { raw = fs.readFileSync(keyPath, 'utf8').trim(); } catch { /* create below */ }
    if (!/^[0-9a-f]{64}$/.test(raw)) {
      raw = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(keyPath, raw, { mode: 0o600 });
      try { fs.chmodSync(keyPath, 0o600); } catch { /* windows */ }
    }
    return { key: Buffer.from(raw, 'hex'), keyId: 'install-key' };
  } catch {
    return { key: crypto.randomBytes(32), keyId: 'ephemeral' };
  }
}
function encryptRecordCode(record, userDataDir) {
  const out = { ...(record || {}) };
  const code = String(out.licenseCode || '').trim();
  delete out.licenseCode;
  if (!code) { delete out.licenseCodeEnc; return out; }
  try {
    const { key, keyId } = recordKey(userDataDir, out);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
    out.licenseCodeEnc = { v: 1, keyId, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ct.toString('base64') };
    out.recordSeal = crypto.createHmac('sha256', key).update('agri-record|' + String(out.machineIdHash || '') + '|' + String(out.licenseExpiresAt || '') + '|' + String(out.trialStart || '')).digest('hex');
    out.recordSealKey = keyId;
  } catch { out.licenseCode = code; }
  return out;
}
function decryptRecordCode(record, userDataDir) {
  const out = { ...(record || {}) };
  if (out.licenseCode) return out; // ترحيل من نص صريح قديم
  const enc = out.licenseCodeEnc;
  if (!enc || !enc.data) return out;
  try {
    const { key } = recordKey(userDataDir, out);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(enc.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(enc.tag, 'base64'));
    out.licenseCode = Buffer.concat([decipher.update(Buffer.from(enc.data, 'base64')), decipher.final()]).toString('utf8');
  } catch { /* مفتاح حساب تاني: الكود يفضل مشفراً ولا يُقرأ */ }
  return out;
}
function readFromDir(dir, userDataDir) {
  if (!dir) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(recordPath(dir), 'utf8'));
    return raw && typeof raw === 'object' ? decryptRecordCode(raw, userDataDir || dir) : {};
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

/**
 * A7: `lastSeenAt` في السجل المشترك — مرجع كشف إرجاع الساعة برّه قاعدة البيانات،
 * فاستعادة قاعدة قديمة وإرجاع الساعة ما بيرجّعش ترخيصاً منتهياً سارياً.
 * القاعدة: ما بينزلش أبداً (الأحدث من الشخصي/المشترك/الذاكرة بيكسب)، ومختوم
 * HMAC بمفتاح سلامة الجهاز لما يكون مقروءاً: تعديل القيمة في نسخة واحدة بيبطل
 * ختمها فتتسقط النسخة دي ويفضل الأحدث من النسخة التانية. بصمة المفتاح بتتسجل
 * مع الختم عشان حساب ويندوز تاني (مفتاح مختلف) ما يرفضش قيمة ما يقدرش يتحقق منها.
 */
function lastSeenMs(value) {
  const t = value == null ? NaN : Date.parse(String(value));
  return Number.isFinite(t) ? t : null;
}
function maxLastSeenAt(...values) {
  let best = null;
  for (const v of values) {
    const t = lastSeenMs(v);
    if (t != null && (best == null || t > best)) best = t;
  }
  return best == null ? null : new Date(best).toISOString();
}
function safetyKeyOf(userDataDir) {
  try {
    if (!userDataDir) return '';
    return String(require('./safetyKey.cjs').readSafetyKey(userDataDir) || '');
  } catch { return ''; }
}
function sealLastSeen(record, userDataDir) {
  const out = { ...(record || {}) };
  const iso = maxLastSeenAt(out.lastSeenAt);
  if (!iso) { delete out.lastSeenAt; delete out.lastSeenSeal; delete out.lastSeenSealKey; return out; }
  out.lastSeenAt = iso;
  const key = safetyKeyOf(userDataDir);
  if (key) {
    out.lastSeenSealKey = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
    out.lastSeenSeal = crypto.createHmac('sha256', key)
      .update('agri-last-seen|' + iso + '|' + String(out.machineIdHash || '')).digest('hex');
  } else {
    delete out.lastSeenSeal; delete out.lastSeenSealKey;
  }
  return out;
}
/** نسخة ختمها باطل بنفس المفتاح = قيمة معدّلة يدوياً: تتسقط، والنسخة التانية تحكم. */
function dropForgedLastSeen(record, userDataDir) {
  const r = record && typeof record === 'object' ? { ...record } : {};
  if (!r.lastSeenAt || !r.lastSeenSeal) return r;
  const key = safetyKeyOf(userDataDir);
  if (!key) return r;
  const keyId = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  if (String(r.lastSeenSealKey || '') !== keyId) return r; // ختم حساب تاني: ما نقدرش نحكم
  const expected = crypto.createHmac('sha256', key)
    .update('agri-last-seen|' + String(r.lastSeenAt) + '|' + String(r.machineIdHash || '')).digest('hex');
  const got = String(r.lastSeenSeal || '');
  const same = got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  if (!same) { delete r.lastSeenAt; delete r.lastSeenSeal; delete r.lastSeenSealKey; }
  return r;
}

function mergeRecords(personal, shared) {
  const out = { ...personal };
  for (const [key, value] of Object.entries(shared || {})) {
    if (key === 'lastSeenAt' || key === 'lastSeenSeal' || key === 'lastSeenSealKey') continue;
    if (isPresent(value) || !isPresent(out[key])) out[key] = value;
  }
  const best = maxLastSeenAt(personal && personal.lastSeenAt, shared && shared.lastSeenAt);
  if (best) {
    out.lastSeenAt = best;
    const winner = lastSeenMs(shared && shared.lastSeenAt) === lastSeenMs(best) ? shared : personal;
    if (winner && winner.lastSeenSeal) { out.lastSeenSeal = winner.lastSeenSeal; out.lastSeenSealKey = winner.lastSeenSealKey; }
    else { delete out.lastSeenSeal; delete out.lastSeenSealKey; }
  } else {
    delete out.lastSeenAt; delete out.lastSeenSeal; delete out.lastSeenSealKey;
  }
  return out;
}

function read(userDataDir, sharedDir) {
  const personal = dropForgedLastSeen(readFromDir(userDataDir), userDataDir);
  const shared = dropForgedLastSeen(readFromDir(sharedDir), userDataDir);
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
    const merged = { ...sealLastSeen(mergeRecords(personal, shared), userDataDir), recordSync: { ...(shared.recordSync || {}), lastConflictAt: now, lastConflictKept: 'shared' } };
    writeToDir(userDataDir, JSON.stringify(encryptRecordCode(merged, userDataDir), null, 2));
    log.push({ at: now, action: 'conflict_shared_wins', personalCodeLen: personalCode.length });
    return { ok: true, action: 'conflict_shared_wins', log };
  }
  if (sharedCode) {
    if (personalCode !== sharedCode) writeToDir(userDataDir, JSON.stringify(encryptRecordCode(sealLastSeen(mergeRecords(personal, shared), userDataDir), userDataDir), null, 2));
    return { ok: true, action: 'shared_present', log };
  }
  if (personalCode) {
    const payload = { ...sealLastSeen(mergeRecords(personal, shared), userDataDir), recordSync: { ...(personal.recordSync || {}), migratedAt: now, migratedFrom: 'userData', migratedTo: 'shared' } };
    const text = JSON.stringify(encryptRecordCode(payload, userDataDir), null, 2);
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
  // A7: الكتابة ما تنزّلش lastSeenAt أبداً — حتى لو المستدعي بعت سجلاً أقدم من المخزَّن.
  const existing = mergeRecords(
    dropForgedLastSeen(readFromDir(userDataDir), userDataDir),
    dropForgedLastSeen(readFromDir(sharedDir), userDataDir));
  const sealed = sealLastSeen({
    ...(record || {}),
    lastSeenAt: maxLastSeenAt(record && record.lastSeenAt, existing.lastSeenAt, memory && memory.lastSeenAt)
  }, userDataDir);
  memory = { ...sealed };
  const payload = JSON.stringify(encryptRecordCode(sealed, userDataDir), null, 2);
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

module.exports = { read, write, encryptRecordCode, decryptRecordCode, backfillLegacyPaidRow, syncAcrossDirs, readFromDir, mergeRecords, maxLastSeenAt, sealLastSeen, recordPath, resetMemory, get lastWriteDir() { return lastWriteDir; } };
