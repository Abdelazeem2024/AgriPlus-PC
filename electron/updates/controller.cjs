'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { publicKey, compareVersion, versionFloor, fail } = require('./manifest.cjs');
const { RETIRED, buildRing, readSignedWithRing } = require('./trustRing.cjs');
const { fetchManifest } = require('./feed.cjs');
const MIN_CHECK_GAP = 12 * 60 * 60 * 1000;
const RETRY = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
function nextLocalDay(ms) {
  const d = new Date(ms);
  d.setHours(24, 0, 0, 0);
  return +d;
}
function nextDue(checkedAt, t) {
  if (!Number.isFinite(checkedAt) || checkedAt > t) return t;
  const guard = checkedAt + MIN_CHECK_GAP;
  return localDay(checkedAt) === localDay(t) ? Math.max(nextLocalDay(t), guard) : Math.max(t, guard);
}
function validState(value) {
  const result = {};
  if (typeof value?.autoUpdate === 'boolean') result.autoUpdate = value.autoUpdate;
  if (Number.isFinite(value?.snoozeUntil)) result.snoozeUntil = value.snoozeUntil;
  if (typeof value?.candidateRaw === 'string' && value.candidateRaw.length <= 40000) result.candidateRaw = value.candidateRaw;
  if (typeof value?.approvedVersion === 'string') result.approvedVersion = value.approvedVersion;
  if (Number.isFinite(value?.checkedAt)) result.checkedAt = value.checkedAt;
  if (Number.isSafeInteger(value?.sequence) && typeof value?.digest === 'string') {
    result.sequence = value.sequence;
    result.digest = value.digest;
  }
  for (const name of ['dismissed']) {
    try { compareVersion(value?.[name], value?.[name]); result[name] = value[name]; } catch { /* corrupt preference */ }
  }
  return result;
}
function createController({ appVersion, pem, retiredKeys = RETIRED, statePath, send, online, prepareInstall, makeUpdater, confirmInstall = async () => false,
  fetch = fetchManifest, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  // AGP-080 (الجزء التاني): مفتاح حالي + مفاتيح قديمة للتحقق بتاريخ انتهاء. القايمة الغلط (مفتاح قديم
  // بلا تاريخ، أو مفتاح مش Ed25519) بتوقف التحديث كله بدل ما تقبل مفتاح بلا صلاحية.
  try { publicKey(pem); buildRing({ current: pem, retired: retiredKeys }); }
  catch { return { snapshot: () => ({ phase: 'disabled' }) }; }
  let stored = {}, candidate, approved, checking, busy, timer, retryAfter = 0, failures = 0;
  let checkingManual = false;
  let lastAttempt = -Infinity;
  let storageQueue = Promise.resolve(), stopped = false, sessionSeen;
  let state = { phase: 'idle', autoUpdate: true };
  const snapshot = () => ({ ...state });
  const notify = (next) => { state = { ...state, ...next }; send(snapshot()); return snapshot(); };
  const loaded = fs.readFile(statePath, 'utf8').then(JSON.parse).then((obj) => {
    stored = validState(obj);
    state = { ...state, autoUpdate: stored.autoUpdate !== false };
    // R-148: المرشح ينجو من إعادة التشغيل — يُعاد التحقق من توقيعه قبل عرضه.
    if (stored.candidateRaw) {
      try {
        const raw = Buffer.from(stored.candidateRaw, 'utf8');
        const payload = accepted(raw);
        if (compareVersion(payload.version, appVersion) > 0) {
          candidate = { raw, payload };
          state = { ...state, phase: 'available', version: payload.version, banner: !(stored.snoozeUntil > now()) && stored.autoUpdate !== false };
        }
      } catch { candidate = null; }
    }
  }).catch(() => {});
  function persist(value) {
    const body = JSON.stringify(value);
    storageQueue = storageQueue.catch(() => {}).then(async () => {
      const tmp = `${statePath}.${randomBytes(8).toString('hex')}.tmp`;
      try {
        await fs.writeFile(tmp, body, { flag: 'wx', mode: 0o600 });
        await fs.rename(tmp, statePath);
      } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
    });
    return storageQueue;
  }
  const digestOf = (raw) => {
    const { payload, signature } = JSON.parse(raw.toString('utf8'));
    return require('node:crypto').createHash('sha256').update(`${payload}.${signature}`).digest('hex');
  };
  function accepted(raw) {
    const payload = readSignedWithRing(raw, now(), { current: pem, retired: retiredKeys }).payload;
    if (payload.sequence < versionFloor(appVersion)) fail('BELOW_BUILD_FLOOR');
    if (stored.sequence != null && (payload.sequence < stored.sequence ||
      (payload.sequence === stored.sequence && digestOf(raw) !== stored.digest))) fail('OLD_MANIFEST');
    return payload;
  }
  function sameReadyVersion(payload) {
    return approved && payload && approved.version === payload.version ? approved.version : stored.approvedVersion;
  }
  function schedule() {
    if (timer) clearTimer(timer);
    if (stopped || busy) return;
    const t = now();
    if (!online()) {
      timer = setTimer(() => { void check('timer'); }, 60_000);
      timer?.unref?.();
      return;
    }
    const due = nextDue(stored.checkedAt, t);
    const delay = Math.max(1_000, Math.max(due, retryAfter) - t);
    timer = setTimer(() => { void check('timer'); }, delay);
    timer?.unref?.();
  }
  function check(reason = 'auto') {
    if (checking) {
      // فحص يدوي أثناء فحص تلقائي: المحل يشوف «جاري البحث» والنتيجة
      // (أحدث نسخة/خطأ) — مش صمت لأن الفحص بدأ تلقائيًا.
      if (reason === 'manual') {
        checkingManual = true;
        notify({ phase: 'checking', error: null });
      }
      return checking;
    }
    checkingManual = reason === 'manual';
    checking = (async () => {
      await loaded;
      if (busy) return snapshot();
      const manual = reason === 'manual' || checkingManual;
      const t = now();
      if (!online() && !manual) return snapshot();
      if (!manual && stored.autoUpdate === false) return snapshot();
      // مرة في اليوم لكل مسار تلقائي بما فيه startup: إعادة تشغيل متكررة في نفس
      // اليوم ما بتجيبش من الشبكة تاني (المرشح المحفوظ بيظهر من غير جلب).
      if (!manual && t < nextDue(stored.checkedAt, t)) return snapshot();
      if (!manual && retryAfter > t && (reason !== 'reconnected' || t < lastAttempt + 5_000)) return snapshot();
      lastAttempt = t;
      if (manual) notify({ phase: 'checking', error: null });
      let raw;
      try {
        raw = await fetch();
        const payload = accepted(raw);
        const newer = compareVersion(payload.version, appVersion) > 0;
        const above = (threshold) => !threshold || compareVersion(payload.version, threshold) > 0;
        const sameBanner = state.version === payload.version && state.banner === true;
        // نسخة اتأجلت/اترفضت قبل كده ما بترجعش بانر تاني — الأحدث منها بس.
        const show = newer && stored.autoUpdate !== false && !(stored.snoozeUntil > now()) && above(stored.dismissed) && (sameBanner || above(sessionSeen) || reason === 'startup');
        const next = { ...stored, checkedAt: now(), sequence: payload.sequence, digest: digestOf(raw), candidateRaw: newer ? raw.toString('utf8') : undefined, approvedVersion: sameReadyVersion(payload) };
        await persist(next);
        if (show && (!sessionSeen || compareVersion(payload.version, sessionSeen) > 0)) sessionSeen = payload.version;
        stored = next;
        failures = retryAfter = 0;
        const sameReady = newer && approved?.version === payload.version && approved.sha512 === payload.sha512 && approved.url === payload.url && approved.size === payload.size;
        candidate = newer ? { raw, payload } : null;
        if (!sameReady) approved = null;
        return notify({ phase: sameReady ? 'ready' : newer ? 'available' : (manual || checkingManual) ? 'current' : 'idle', version: newer ? payload.version : null,
          banner: Boolean(show), error: null, percent: sameReady ? 100 : 0 });
      } catch (e) {
        retryAfter = now() + RETRY[Math.min(failures++, RETRY.length - 1)];
        if (raw) { candidate = approved = null; return notify({ phase: 'idle', version: null, banner: false, error: e?.code === 'UPDATE_EXPIRED' ? 'expired' : e?.code === 'UPDATE_KEY_EXPIRED' ? 'keyExpired' : e?.code === 'INVALID_SIGNATURE' ? 'signature' : (manual || checkingManual) ? 'check' : null }); }
        if (manual || checkingManual) return notify({ phase: approved ? 'ready' : candidate ? 'available' : 'idle', error: /HTTP_404/.test(String(e && e.message)) ? 'notPublished' : 'check' });
        return snapshot();
      }
    })().finally(() => { checking = null; checkingManual = false; schedule(); });
    return checking;
  }
  async function dismiss() {
    await loaded;
    if (!candidate || busy || checking) return snapshot();
    busy = 'dismiss';
    const v = candidate.payload.version;
    // «لاحقًا»: تأجيل يوم + تسجيل النسخة المؤجلة، فما ترجعش بانر بعد إعادة التشغيل.
    const next = { ...stored, dismissed: v, snoozeUntil: now() + 24 * 60 * 60 * 1000 };
    try { await persist(next); stored = next; return notify({ banner: false }); }
    catch { return notify({ error: 'savePreference' }); }
    finally { busy = null; schedule(); }
  }
  let updater;
  async function download() {
    if (busy || checking || !candidate) return snapshot();
    if (approved && approved.version === candidate.payload.version && approved.sha512 === candidate.payload.sha512 &&
      approved.url === candidate.payload.url && approved.size === candidate.payload.size) return snapshot();
    busy = 'download';
    try {
      accepted(candidate.raw);
      approved = null;
      updater ??= makeUpdater(pem, appVersion, retiredKeys);
      updater.removeAllListeners('download-progress');
      updater.on('download-progress', (ev) => {
        if (busy === 'download' && Number.isFinite(ev.percent)) notify({ percent: Math.min(100, Math.max(0, Math.floor(ev.percent))) });
      });
      notify({ phase: 'downloading', percent: 0, error: null });
      await updater.downloadApproved(candidate.raw);
      approved = candidate.payload;
      try { const next = { ...stored, approvedVersion: approved.version, candidateRaw: candidate.raw.toString('utf8') }; await persist(next); stored = next; } catch { /* الجاهزية في الذاكرة */ }
      return notify({ phase: 'ready', percent: 100 });
    } catch {
      return notify({ phase: 'available', error: 'download' });
    } finally { busy = null; schedule(); }
  }
  async function install() {
    if (busy || checking || !approved || !candidate) return snapshot();
    busy = 'install';
    const failure = () => {
      busy = null; schedule();
      if (!updater?.hasVerifiedInstaller?.(candidate?.payload)) { approved = null; return notify({ phase: 'available', error: 'install', percent: 0 }); }
      return notify({ phase: 'ready', error: 'install' });
    };
    const onError = () => { failure(); };
    try {
      const valid = accepted(candidate.raw);
      if (approved.version !== valid.version || approved.sha512 !== valid.sha512 || approved.url !== valid.url || approved.size !== valid.size) fail('STALE_INSTALLER');
      notify({ phase: 'installing', error: null });
      if (!(await confirmInstall(valid.version))) { busy = null; schedule(); return notify({ phase: 'ready' }); }
      if (!(await prepareInstall())) { busy = null; schedule(); return notify({ phase: 'ready', error: 'flush' }); }
      updater.offer = Buffer.from(candidate.raw);
      updater.once('error', onError);
      updater.quitAndInstallAuthorized();
      return snapshot();
    } catch {
      updater?.removeListener('error', onError);
      return failure();
    }
  }
  async function approve() {
    // موافق واحدة: تنزيل ثم تثبيت وإعادة تشغيل (confirmInstall في desktop هو نفس الموافقة).
    const before = snapshot();
    if (before.phase === 'ready') return install();
    const dl = await download();
    if (dl.phase !== 'ready') return dl;
    return install();
  }
  async function setAutoUpdate(enabled) {
    await loaded;
    const next = { ...stored, autoUpdate: enabled === true };
    try { await persist(next); stored = next; return notify({ autoUpdate: next.autoUpdate, banner: next.autoUpdate ? state.banner : false }); }
    catch { return notify({ error: 'savePreference' }); }
  }
  return { snapshot, check, dismiss, download, install, approve, setAutoUpdate, stop: () => { stopped = true; clearTimer(timer); } };
}
module.exports = { createController, localDay, nextLocalDay, nextDue };
