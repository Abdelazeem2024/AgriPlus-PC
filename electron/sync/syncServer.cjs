'use strict';
/**
 * سيرفر الربط المحلي — node:http فقط، بدون مكتبات، وبدون أي وصول للملفات.
 *
 * قواعد الأمان المنفَّذة هنا (ورقة التصميم §12):
 *  - بيربط على عنوان LAN واحد بس (المستدعي هو اللي بيدّي `host`) — مفيش 0.0.0.0.
 *  - كل طلب محتاج `Authorization: Bearer <token>` صحيح + نفس IP اللي الجهاز اتقرن بيه.
 *  - كود الربط: ٥ محاولات في الدقيقة على مستوى السيرفر، وبعدها 429.
 *  - فشل مصادقة: ٢٠ في الدقيقة لكل IP، وبعدها 429.
 *  - اللوج بيسجّل السبب بالاسم، ومفيش رمز ولا كود ربط بيتكتب في اللوج.
 *  - مفيش أي `require('fs')` في الملف ده: الـAPI ما بيقراش ملفات.
 */
const http = require('http');
const { URL } = require('url');
const store = require('./syncStore.cjs');
const queue = require('./syncQueue.cjs');
const net = require('net');
const transferCrypto = require('./transferCrypto.cjs');

const MAX_BODY_BYTES = 1024 * 1024;
const PAIR_LIMIT_PER_MIN = 5;
const AUTH_FAIL_LIMIT_PER_MIN = 20;


/**
 * AGP-158 (مقاس المشرف ١٥ ديسمبر): «بيربط على عنوان LAN واحد بس» كانت **نية مكتوبة في التعليق**
 * مش فحص. `createSyncServer({host:'0.0.0.0'})` كان بيفتح السيرفر على كل الواجهات، وأي عنوان عام
 * (أو اسم مضيف) كان بيعدّي — يعني البرنامج ممكن يتكشف على الواي فاي العام أو الـVPN.
 * الفحص بقى هنا: العنوان لازم يكون عنوان شبكة محلية/حلقة راجعة، وإلا رفض مسمّى.
 */
const PUBLIC_BIND_REFUSAL = 'الربط على عنوان عام أو على كل الواجهات (0.0.0.0) مرفوض — الربط على عنوان شبكة المحل بس.';

function isLanHost(host) {
  const h = String(host === undefined || host === null ? '' : host).trim();
  if (!h) return false;
  if (h === 'localhost') return true;
  const family = net.isIP(h);
  if (family === 4) {
    const parts = h.split('.').map((n) => Number(n));
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }
  if (family === 6) {
    const low = h.toLowerCase();
    if (low === '::1') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(low)) return true; // fc00::/7 — عنوان محلي فريد
    if (/^fe80:/.test(low)) return true;             // link-local
    return false;
  }
  // اسم مش عنوان IP: ما بيتحلّش هنا، ومينفعش يبقى عنوان ربط مقبول.
  return false;
}

function defaultLogger(line) {
  try { console.log('[sync] ' + line); } catch { /* لا شيء */ }
}

function createLimiter(limit, windowMs) {
  const hits = new Map();
  return {
    blocked(key, now) {
      const t = Number(now) || Date.now();
      const list = (hits.get(key) || []).filter((ts) => t - ts < windowMs);
      hits.set(key, list);
      return list.length >= limit;
    },
    hit(key, now) {
      const t = Number(now) || Date.now();
      const list = (hits.get(key) || []).filter((ts) => t - ts < windowMs);
      if (list.length >= limit) {
        hits.set(key, list);
        return false;
      }
      list.push(t);
      hits.set(key, list);
      return true;
    },
    reset() { hits.clear(); }
  };
}

function readBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        finish({ ok: false, reason: 'body_too_large', message: 'حجم الطلب أكبر من الحد' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return finish({ ok: true, body: {} });
      try { finish({ ok: true, body: JSON.parse(raw) }); }
      catch { finish({ ok: false, reason: 'bad_json', message: 'الطلب مش JSON صالح' }); }
    });
    req.on('error', () => finish({ ok: false, reason: 'bad_request', message: 'تعذّرت قراءة الطلب' }));
  });
}

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

/**
 * @param {{getDb:()=>any, logger?:Function, host:string, port:number, now?:()=>Date}} options
 */
function createSyncServer(options) {
  const getDb = options.getDb;
  const logger = typeof options.logger === 'function' ? options.logger : defaultLogger;
  const nowFn = typeof options.now === 'function' ? options.now : () => new Date();
  const host = String(options.host || '');
  // 0 = منفذ عشوائي من النظام (للاختبار). `|| 47821` كان بيحوّل 0 للافتراضي وبيخلّي الاختبارات تتصادم.
  const port = options.port === 0 ? 0 : (Number(options.port) || 47821);
  const pairLimiter = createLimiter(PAIR_LIMIT_PER_MIN, 60 * 1000);
  const authLimiter = createLimiter(AUTH_FAIL_LIMIT_PER_MIN, 60 * 1000);
  let server = null;
  let bound = null;
  const transferKeys = transferCrypto.generateTransferKeyPair(); // نقل v2 (X25519) — v1 يبقى للتوافق

  const log = (event, fields = {}) => {
    const parts = Object.entries(fields)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${String(v).replace(/[\r\n\t]/g, ' ')}`);
    logger(`${new Date(nowFn().getTime()).toISOString()} ${event}${parts.length ? ' ' + parts.join(' ') : ''}`);
  };

  const tokenOf = (req) => {
    const header = String(req.headers.authorization || '');
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match ? match[1].trim() : '';
  };

  const auth = (req) => {
    const ip = store.normalizeIp(req.socket && req.socket.remoteAddress);
    const token = tokenOf(req);
    if (authLimiter.blocked(ip || 'unknown', nowFn().getTime())) {
      return { ok: false, reason: 'rate_limited' };
    }
    const result = store.authenticate(getDb(), token, ip);
    if (!result.ok) {
      authLimiter.hit(ip || 'unknown', nowFn().getTime());
      return result;
    }
    return result;
  };

  const handle = async (req, res) => {
    const url = new URL(req.url || '/', 'http://' + (host || 'localhost'));
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = String(req.method || 'GET').toUpperCase();
    const ip = store.normalizeIp(req.socket && req.socket.remoteAddress);

    if (method === 'POST' && path === '/v1/pair') {
      if (!pairLimiter.hit(ip || 'unknown', nowFn().getTime())) {
        log('pair_rejected', { reason: 'rate_limited', ip });
        return send(res, 429, { ok: false, reason: 'rate_limited', message: 'محاولات كتير — استنى دقيقة وجرب تاني' });
      }
      const parsed = await readBody(req);
      if (!parsed.ok) {
        log('pair_rejected', { reason: parsed.reason, ip });
        return send(res, 400, { ok: false, reason: parsed.reason, message: parsed.message });
      }
      const body = parsed.body || {};
      const paired = store.pairDevice(getDb(), { code: body.code, label: body.deviceName, ip, now: nowFn() });
      if (!paired.ok) {
        log('pair_rejected', { reason: paired.reason, ip });
        const status = paired.reason === 'expired_code' || paired.reason === 'used_code' ? 410 : 401;
        return send(res, status, { ok: false, reason: paired.reason, message: paired.message });
      }
      const shop = (() => {
        try { return String(getDb().prepare('SELECT name FROM settings WHERE id = 1').get()?.name || ''); } catch { return ''; }
      })();
      log('pair_ok', { device: paired.deviceId, ip });
      return send(res, 200, { ok: true, deviceId: paired.deviceId, token: paired.token, shopName: shop, apiVersion: store.API_VERSION });
    }

    // نقل v2 مشفّر: hello يعطي مفتاح الخادم العام، وenvelope يغلّف الطلب والرد (التوكن داخل المغلّف).
    if (method === 'GET' && path === '/v2/hello') {
      return send(res, 200, { ok: true, apiVersion: 2, alg: transferCrypto.ALG, publicKey: transferKeys.publicKeyPem });
    }
    if (method === 'POST' && path === '/v2/envelope') {
      const parsed = await readBody(req);
      if (!parsed.ok) return send(res, 400, { ok: false, reason: parsed.reason, message: parsed.message });
      let inner;
      try { inner = JSON.parse(transferCrypto.decryptWith(transferKeys.privateKey, parsed.body && parsed.body.envelope, 'request')); }
      catch { log('v2_rejected', { reason: 'bad_envelope', ip }); return send(res, 400, { ok: false, reason: 'bad_envelope', message: 'مغلّف مشفّر غير صالح' }); }
      const reply = (status, payload) => send(res, status, {
        ok: payload.ok !== false,
        envelope: transferCrypto.encryptTo(String(parsed.body.envelope.epk), JSON.stringify(payload), 'response')
      });
      const innerPath = String(inner.path || '');
      const innerMethod = String(inner.method || 'GET').toUpperCase();
      if (innerMethod === 'POST' && innerPath === '/v1/pair') {
        if (!pairLimiter.hit(ip || 'unknown', nowFn().getTime())) return reply(429, { ok: false, reason: 'rate_limited', message: 'محاولات كتير — استنى دقيقة وجرب تاني' });
        const paired = store.pairDevice(getDb(), { code: inner.body && inner.body.code, label: inner.body && inner.body.deviceName, ip, now: nowFn() });
        if (!paired.ok) return reply(paired.reason === 'expired_code' || paired.reason === 'used_code' ? 410 : 401, { ok: false, reason: paired.reason, message: paired.message });
        return reply(200, { ok: true, deviceId: paired.deviceId, token: paired.token, apiVersion: 2 });
      }
      const authResult = store.authenticate(getDb(), String(inner.token || ''), ip);
      if (!authResult.ok) { authLimiter.hit(ip || 'unknown', nowFn().getTime()); return reply(401, { ok: false, reason: authResult.reason, message: 'الجهاز غير مصرّح' }); }
      const dev = authResult.device;
      const q = inner.query || {};
      try {
        if (innerMethod === 'GET' && innerPath === '/v1/ping') return reply(200, { ok: true, serverTime: nowFn().toISOString(), apiVersion: 2, deviceId: dev.id });
        if (innerMethod === 'GET' && innerPath === '/v1/catalog') return reply(200, { ok: true, products: queue.catalog(getDb(), q.since || '') });
        if (innerMethod === 'GET' && innerPath === '/v1/customers') return reply(200, { ok: true, customers: queue.customers(getDb(), q.since || '') });
        if (innerMethod === 'GET' && innerPath === '/v1/balances') return reply(200, { ok: true, balances: queue.balances(getDb()) });
        if (innerMethod === 'GET' && innerPath === '/v1/stock') return reply(200, { ok: true, ...queue.stockView(getDb(), q.productId || '') });
        if (innerMethod === 'GET' && innerPath === '/v1/ack') return reply(200, { ok: true, ...queue.ackFor(getDb(), dev.id) });
        if (innerMethod === 'GET' && innerPath === '/v1/conflicts') return reply(200, { ok: true, conflicts: queue.listConflicts(getDb(), true) });
        if (innerMethod === 'POST' && innerPath === '/v1/ops') {
          const result = queue.enqueueOps(getDb(), dev, inner.body && inner.body.ops, nowFn());
          if (typeof options.onOpsEnqueued === 'function') { try { options.onOpsEnqueued(result); } catch { /* الإشعار مش حرج */ } }
          return reply(200, { ok: true, ...result });
        }
      } catch (err) {
        log('v2_failed', { device: dev.id, reason: 'store_error' });
        return reply(503, { ok: false, reason: 'store_error', message: 'القاعدة مشغولة — أعد المحاولة' });
      }
      return reply(404, { ok: false, reason: 'not_found', message: 'مسار غير معروف' });
    }

    const authed = auth(req);
    if (!authed.ok) {
      log('request_rejected', { reason: authed.reason, path, ip });
      const status = authed.reason === 'rate_limited' ? 429 : 401;
      const message = authed.reason === 'rate_limited'
        ? 'محاولات كتير — استنى دقيقة وجرب تاني'
        : 'الجهاز غير مصرّح — امسح الكود من الكمبيوتر تاني';
      return send(res, status, { ok: false, reason: authed.reason, message });
    }
    const device = authed.device;

    if (method === 'GET' && path === '/v1/ping') {
      const shop = (() => {
        try { return String(getDb().prepare('SELECT name FROM settings WHERE id = 1').get()?.name || ''); } catch { return ''; }
      })();
      return send(res, 200, { ok: true, shopName: shop, serverTime: nowFn().toISOString(), apiVersion: store.API_VERSION, deviceId: device.id });
    }

    if (method === 'GET' && path === '/v1/catalog') {
      const since = url.searchParams.get('since') || '';
      return send(res, 200, { ok: true, products: queue.catalog(getDb(), since) });
    }
    if (method === 'GET' && path === '/v1/customers') {
      const since = url.searchParams.get('since') || '';
      return send(res, 200, { ok: true, customers: queue.customers(getDb(), since) });
    }
    if (method === 'GET' && path === '/v1/balances') {
      return send(res, 200, { ok: true, balances: queue.balances(getDb()) });
    }
    if (method === 'GET' && path === '/v1/stock') {
      const productId = url.searchParams.get('productId') || '';
      return send(res, 200, { ok: true, ...queue.stockView(getDb(), productId) });
    }
    if (method === 'GET' && path === '/v1/ack') {
      return send(res, 200, { ok: true, ...queue.ackFor(getDb(), device.id) });
    }
    if (method === 'GET' && path === '/v1/conflicts') {
      return send(res, 200, { ok: true, conflicts: queue.listConflicts(getDb(), true) });
    }
    if (method === 'POST' && path === '/v1/ops') {
      const parsed = await readBody(req);
      if (!parsed.ok) {
        log('ops_rejected', { reason: parsed.reason, device: device.id, ip });
        return send(res, 400, { ok: false, reason: parsed.reason, message: parsed.message });
      }
      const body = parsed.body || {};
      const ops = body.ops;
      try {
        const result = queue.enqueueOps(getDb(), device, ops, nowFn());
        if (typeof options.onOpsEnqueued === 'function') {
          try { options.onOpsEnqueued(result); } catch { /* الإشعار مش حرج */ }
        }
        log('ops_received', {
          device: device.id, accepted: result.accepted.length, duplicates: result.duplicates.length,
          rejected: result.rejected.length, receivedSeq: result.receivedSeq, appliedSeq: result.appliedSeq
        });
        return send(res, 200, { ok: true, ...result });
      } catch (err) {
        log('ops_failed', { device: device.id, reason: 'store_error', detail: String((err && err.message) || 'unknown').slice(0, 160) });
        return send(res, 503, { ok: false, reason: 'store_error', message: 'القاعدة مشغولة — أعد المحاولة' });
      }
    }

    log('request_rejected', { reason: 'not_found', path, device: device.id, ip });
    return send(res, 404, { ok: false, reason: 'not_found', message: 'مسار غير معروف' });
  };

  const instance = {
    start() {
      return new Promise((resolve, reject) => {
        if (server) return resolve(instance.address());
        if (!host) return reject(new Error('مفيش عنوان شبكة محلية — السيرفر ما بيفتحش'));
        if (!isLanHost(host)) {
          return reject(Object.assign(new Error(PUBLIC_BIND_REFUSAL), { code: 'E_PUBLIC_BIND', host: String(host) }));
        }
        server = http.createServer((req, res) => {
          handle(req, res).catch((err) => {
            log('handler_error', { reason: 'internal' });
            try { send(res, 500, { ok: false, reason: 'internal', message: 'خطأ داخلي' }); } catch { /* العميل قفل */ }
            void err;
          });
        });
        server.on('error', (err) => {
          server = null;
          const message = err && err.code === 'EADDRINUSE'
            ? 'المنفذ ' + port + ' مشغول — اقفل البرنامج التاني أو غيّر المنفذ'
            : (err && err.message) || 'تعذّر فتح السيرفر';
          reject(Object.assign(new Error(message), { code: err && err.code }));
        });
        server.listen(port, host, () => {
          bound = server.address();
          log('server_started', { host: bound.address, port: bound.port });
          resolve(instance.address());
        });
      });
    },
    stop() {
      return new Promise((resolve) => {
        if (!server) return resolve({ stopped: false });
        const closing = server;
        server = null;
        bound = null;
        try {
          closing.close(() => resolve({ stopped: true }));
        } catch { resolve({ stopped: false }); }
      });
    },
    address() {
      if (!bound) return null;
      return { address: bound.address, port: bound.port, family: bound.family };
    },
    url() {
      const a = instance.address();
      return a ? `http://${a.address}:${a.port}` : null;
    },
    get listening() { return !!server; },
    _limiters: { pairLimiter, authLimiter }
  };
  return instance;
}

module.exports = {
  createSyncServer,
  isLanHost,
  PUBLIC_BIND_REFUSAL,
  MAX_BODY_BYTES,
  PAIR_LIMIT_PER_MIN,
  AUTH_FAIL_LIMIT_PER_MIN,
  createLimiter
};
