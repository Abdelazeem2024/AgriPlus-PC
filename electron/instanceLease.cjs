'use strict';
/**
 * قفل نسخة واحدة على مجلد قاعدة البيانات نفسه.
 *
 * `app.requestSingleInstanceLock()` في Electron مربوط بمجلد userData:
 * نسخة تانية بحساب ويندوز تاني أو نسخة محمولة بمجلد مختلف تقدر تفتح
 * نفس ملف القاعدة (مجلد مشترك) وتحفظ فوق الأولى بلا إشعار. القفل هنا
 * على مجلد القاعدة ذاته: أول عملية تاخده، والتانية تُرفض برسالة عربية
 * واضحة وتقفل — لا حفظ قديم صامت ولا تلف.
 *
 * ملف القفل يحمل pid ورمزًا عشوائيًا ونبضة (heartbeat) كل 5 ثوانٍ.
 * عملية ماتت (pid غير موجود) أو نبضتها وقفت أكثر من 30 ثانية (انهيار/
 * إعادة استخدام pid) ⇒ القفل يتيم ويُستولى عليه. التحرير لا يمسح إلا
 * ملفًا رمزه هو رمزنا.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const LEASE_FILE = 'agri-plus-instance.lock.json';
const HEARTBEAT_MS = 5000;
const STALE_MS = 30000;

function leasePathFor(dbDir) {
  return path.join(String(dbDir), LEASE_FILE);
}

function pidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  if (n === process.pid) return true;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    // EPERM: العملية موجودة لكن بلا صلاحية إشارة (حساب تاني) — حية.
    return !!(e && e.code === 'EPERM');
  }
}

function readLease(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function leaseIsLive(holder, nowMs, aliveFn) {
  if (!holder) return false;
  const heartbeatAt = Number(holder.heartbeatAt) || 0;
  const fresh = heartbeatAt > 0 && (nowMs - heartbeatAt) < STALE_MS;
  if (!fresh) return false;
  // نفس الجهاز فقط: pid على جهاز تاني (مجلد شبكة) لا يُقاس محليًا،
  // والنبضة الطازجة وحدها تكفي للحكم إنه حي.
  if (holder.hostname && holder.hostname !== os.hostname()) return true;
  return aliveFn(holder.pid);
}

/**
 * محاولة أخذ القفل. ترجع { acquired:true, token, release, heartbeat }
 * أو { acquired:false, holder, message } برسالة عربية جاهزة للعرض.
 */
function acquireInstanceLease(dbDir, options = {}) {
  const dir = String(dbDir || '');
  const aliveFn = typeof options.pidAlive === 'function' ? options.pidAlive : pidAlive;
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const token = crypto.randomUUID();
  const file = leasePathFor(dir);
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* الحكم عند الكتابة */ }

  const payload = () => JSON.stringify({
    pid: process.pid,
    token,
    hostname: os.hostname(),
    startedAt: new Date(nowFn()).toISOString(),
    heartbeatAt: nowFn()
  });

  let timer = null;
  const heartbeat = () => {
    try {
      const current = readLease(file);
      if (!current || current.token !== token) return false;
      fs.writeFileSync(file, payload(), 'utf8');
      return true;
    } catch {
      return false;
    }
  };
  const release = () => {
    if (timer) { clearInterval(timer); timer = null; }
    try {
      const current = readLease(file);
      if (current && current.token === token) fs.unlinkSync(file);
      return true;
    } catch {
      return false;
    }
  };

  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      fs.writeFileSync(file, payload(), { encoding: 'utf8', flag: 'wx' });
      if (options.heartbeat !== false) {
        timer = setInterval(heartbeat, HEARTBEAT_MS);
        if (timer && typeof timer.unref === 'function') timer.unref();
      }
      return { acquired: true, token, file, release, heartbeat };
    } catch (e) {
      if (!e || e.code !== 'EEXIST') {
        return {
          acquired: false,
          holder: null,
          file,
          message: 'تعذّر فتح البرنامج: مجلد قاعدة البيانات مش قابل للكتابة (' + dir + '). ' +
            'اتأكد إن المجلد موجود ولك صلاحية عليه، وبعدها افتح البرنامج من جديد. لم يُكتب أي شيء.'
        };
      }
      const holder = readLease(file);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(file).mtimeMs; } catch { mtimeMs = 0; }
      const nowMs = nowFn();
      // ملف غير مقروء/تالف: نبضته هي زمن تعديله؛ طازج ⇒ حد شغال، قديم ⇒ يتيم.
      const live = holder
        ? leaseIsLive(holder, nowMs, aliveFn)
        : (mtimeMs > 0 && (nowMs - mtimeMs) < STALE_MS);
      if (live) {
        return {
          acquired: false,
          holder,
          file,
          message: 'البرنامج مفتوح أصلًا على نفس قاعدة البيانات' +
            (holder && holder.pid ? ' (عملية رقم ' + holder.pid + ')' : '') +
            '. النسخة دي هتقفل دلوقتي عشان ما تحفظش فوق شغل النسخة المفتوحة. ' +
            'اشتغل على النافذة المفتوحة، أو اقفلها الأول وبعدها افتح من جديد.'
        };
      }
      // يتيم: امسحه وحاول تاني. سباق متنافسين بيتحسم بـ'wx' في المحاولة الجاية.
      try { fs.unlinkSync(file); } catch {
        return {
          acquired: false,
          holder,
          file,
          message: 'البرنامج مفتوح أصلًا على نفس قاعدة البيانات، أو ملف قفل النسخة (' + file + ') مش قابل للمسح. ' +
            'اقفل أي نسخة مفتوحة الأول، ولو مفيش نسخة شغالة امسح ملف القفل ده يدويًا وبعدها افتح من جديد. لم يُكتب أي شيء.'
        };
      }
    }
  }
  return {
    acquired: false,
    holder: readLease(file),
    file,
    message: 'البرنامج مفتوح أصلًا على نفس قاعدة البيانات. النسخة دي هتقفل دلوقتي عشان ما تحفظش فوق شغل النسخة المفتوحة.'
  };
}

module.exports = { acquireInstanceLease, leasePathFor, pidAlive, LEASE_FILE, HEARTBEAT_MS, STALE_MS };
