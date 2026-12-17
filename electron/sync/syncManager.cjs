'use strict';
/**
 * مدير الربط: بيملك عمر السيرفر، وحالة التشغيل، وكود الربط، واللوج.
 * النداءات من الواجهة بتمر هنا عبر IPC — والسيرفر ما بيعرفش حاجة عن الواجهة غير إشعار واحد.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./syncStore.cjs');
const queue = require('./syncQueue.cjs');
const { createSyncServer } = require('./syncServer.cjs');
const { pickLanAddress } = require('./netInfo.cjs');
const qr = require('./qr.cjs');

const DEFAULT_PORT = 47821;
const MAX_LOG_BYTES = 1024 * 1024;

function createSyncManager(options) {
  const getDb = options.getDb;
  const userData = options.userData;
  const getWindow = typeof options.getWindow === 'function' ? options.getWindow : () => null;
  // نقطة حقن للاختبار: شبكة مزيفة بدل شبكة الجهاز. الإنتاج بياخد os.networkInterfaces زي ما هو.
  const interfaces = typeof options.networkInterfaces === 'function' ? options.networkInterfaces : () => os.networkInterfaces();
  const logDir = path.join(userData, 'logs');
  const logPath = path.join(logDir, 'sync.log');
  let server = null;
  let lastError = null;
  let lastLan = null;
  // AGP-043: عنوان المحل DHCP بيتغيّر (راوتر اتعمل له ريستارت، أو اللييز اتجدد) والسيرفر كان
  // فاضل ماسك العنوان القديم — فالتليفون المحفوظ عنده الـURL يفصل، والشاشة تفضل تقول عنوان
  // مش موجود. مراقب العنوان بيرصد التغيير ويعيد الربط على العنوان الجديد ويقول الجديد والقديم.
  const addressWatchMs = Number.isFinite(Number(options.addressWatchMs)) ? Number(options.addressWatchMs) : 30000;
  let addressTimer = null;

  const writeLog = (line) => {
    try {
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      try {
        if (fs.statSync(logPath).size > MAX_LOG_BYTES) fs.renameSync(logPath, logPath + '.1');
      } catch { /* مفيش ملف بعد */ }
      fs.appendFileSync(logPath, line + '\n', 'utf8');
    } catch { /* اللوج مش حرج */ }
  };

  const notify = (kind, payload = {}) => {
    try {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send('sync:event', { kind, ...payload });
    } catch { /* الواجهة مش موجودة */ }
  };

  const db = () => getDb();

  const port = () => {
    const raw = Number(store.getMeta(db(), 'sync_port'));
    return Number.isInteger(raw) && raw > 0 && raw < 65536 ? raw : DEFAULT_PORT;
  };

  const enabled = () => store.getMeta(db(), 'sync_enabled') === '1';

  const setEnabled = (value) => {
    store.setMeta(db(), 'sync_enabled', value ? '1' : '0');
    return enabled();
  };

  const status = () => {
    let devices = [];
    let conflicts = [];
    let pending = 0;
    let stock = { ok: true, products: 0, mismatched: [] };
    try {
      devices = store.listDevices(db());
      conflicts = queue.listConflicts(db(), true);
      pending = Number(db().prepare("SELECT COUNT(*) AS n FROM sync_ops WHERE status = 'pending'").get().n) || 0;
      const c = store.stockConsistency(db());
      stock = { ok: c.ok, products: c.products, mismatched: c.mismatched };
    } catch (err) {
      lastError = err && err.message ? err.message : String(err);
    }
    return {
      enabled: enabled(),
      listening: !!server && server.listening,
      host: server && server.address() ? server.address().address : (lastLan ? lastLan.address : null),
      port: port(),
      url: server ? server.url() : null,
      devices,
      conflicts,
      pendingOps: pending,
      stock,
      error: lastError
    };
  };

  const stopAddressWatch = () => {
    if (addressTimer) { clearInterval(addressTimer); addressTimer = null; }
  };
  const startAddressWatch = () => {
    stopAddressWatch();
    if (!(addressWatchMs > 0)) return;
    addressTimer = setInterval(() => { checkAddress().catch(() => {}); }, addressWatchMs);
    if (typeof addressTimer.unref === 'function') addressTimer.unref();
  };

  const stop = async () => {
    stopAddressWatch();
    if (!server) return { stopped: false };
    const current = server;
    server = null;
    try { await current.stop(); } catch { /* اتعالج */ }
    writeLog(`${new Date().toISOString()} server_stopped`);
    notify('server-stopped', {});
    return { stopped: true };
  };

  /**
   * AGP-043: يقارن العنوان اللي السيرفر ماسكه بالعنوان الحالي للشبكة.
   * اتغيّر ⇒ يقفل السيرفر ويفتحه على العنوان الجديد، ويقول القديم والجديد في اللوج والإشعار.
   * العنوان رجع تاني لنفسه أو مفيش شبكة خالص ⇒ مفيش لمس للسيرفر الشغال.
   */
  const checkAddress = async () => {
    if (!server || !server.listening) return { changed: false, reason: 'not_listening' };
    const bound = server.address();
    const current = bound && bound.address;
    const lan = pickLanAddress(interfaces());
    if (!lan) {
      lastError = 'الشبكة المحلية اختفت — التليفون مش هيوصل لحد ما ترجع';
      return { changed: false, reason: 'no_lan', bound: current };
    }
    if (lan.address === current) return { changed: false, bound: current, lan: lan.address };
    const from = current;
    const to = lan.address;
    const old = server;
    server = null;
    stopAddressWatch();
    try { await old.stop(); } catch { /* اتعالج */ }
    writeLog(`${new Date().toISOString()} address_changed from=${from} to=${to}`);
    const res = await start();
    notify('server-address-changed', { from, to, url: res && res.url, ok: !!(res && res.ok) });
    return { changed: true, from, to, ok: !!(res && res.ok), url: res && res.url, error: res && res.error };
  };

  const start = async () => {
    if (server && server.listening) return { ok: true, ...status() };
    const lan = pickLanAddress(interfaces());
    if (!lan) {
      lastError = 'مفيش شبكة محلية — وصّل الكمبيوتر بالواي فاي أو الكابل وافتح الربط تاني';
      lastLan = null;
      return { ok: false, error: lastError, ...status() };
    }
    lastLan = lan;
    const instance = createSyncServer({
      getDb: db,
      host: lan.address,
      port: port(),
      logger: (line) => writeLog(line),
      onOpsEnqueued: (result) => notify('ops-pending', { count: (result.accepted || []).length })
    });
    try {
      await instance.start();
      server = instance;
      lastError = null;
      startAddressWatch();
      notify('server-started', { url: instance.url() });
      return { ok: true, ...status() };
    } catch (err) {
      lastError = err && err.message ? err.message : String(err);
      writeLog(`${new Date().toISOString()} server_failed reason=${lastError}`);
      return { ok: false, error: lastError, ...status() };
    }
  };

  const enable = async (value) => {
    setEnabled(!!value);
    if (value) return start();
    await stop();
    return { ok: true, ...status() };
  };

  const pairing = () => {
    if (!server || !server.listening) return { ok: false, error: 'الربط مقفول — افتحه الأول' };
    const { code, expiresAt } = store.createPairCode(db());
    const address = server.address();
    const payload = { v: 1, h: address.address, p: address.port, c: code };
    const text = JSON.stringify(payload);
    const matrix = qr.encode(text);
    return {
      ok: true,
      code,
      expiresAt,
      payload,
      text,
      url: `http://${address.address}:${address.port}`,
      qrDataUrl: qr.toDataUrl(matrix, { scale: 6, border: 4 })
    };
  };

  const revoke = (deviceId) => {
    const result = store.revokeDevice(db(), deviceId);
    writeLog(`${new Date().toISOString()} device_revoked device=${String(deviceId)} ok=${result.revoked}`);
    notify('devices-changed', {});
    return result;
  };

  const pending = (limit) => ({ ops: queue.pendingOps(db(), limit || 100) });
  // ١١ ديسمبر (تحقق مستقل): `retryFailed` كان موجود ومصدَّر ومحدش وصّله — «العملية تفضل معروضة
  // للمحل وزر أعد المحاولة» كان كلام في تقرير مش في البرنامج. بقى موصول IPC + preload + شاشة.
  const failed = (limit) => ({ ops: queue.failedOps(db(), limit || 100) });
  const retryFailed = (ids) => queue.retryFailed(db(), ids);

  const markApplied = (ids, failure) => {
    const result = queue.markApplied(db(), ids, new Date(), failure);
    notify('ops-applied', { count: result.marked });
    return result;
  };

  const conflicts = () => queue.listConflicts(db(), true);

  const reviewConflict = (id) => {
    const result = queue.reviewConflict(db(), id, 'المحل');
    notify('conflicts-changed', {});
    return result;
  };

  const init = async () => {
    store.ensureSyncSchema(db());
    if (enabled()) return start();
    return { ok: true, ...status() };
  };

  return {
    init,
    enable,
    start,
    stop,
    status,
    checkAddress,
    pairing,
    revoke,
    pending,
    failed,
    retryFailed,
    markApplied,
    conflicts,
    reviewConflict,
    logPath,
    notify
  };
}

module.exports = { createSyncManager, DEFAULT_PORT };
