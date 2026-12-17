/**
 * حزمة اختبار ربط الموبايل: قاعدة مؤقتة (db-harness) + سيرفر حقيقي على 127.0.0.1 بمنفذ عشوائي.
 * السيرفر في الإنتاج بيربط على عنوان LAN؛ الاختبار بيحقن 127.0.0.1 عشان يشتغل في أي بيئة.
 */
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './db-harness.mjs';

const require = createRequire(import.meta.url);
export const store = require('../../electron/sync/syncStore.cjs');
export const queue = require('../../electron/sync/syncQueue.cjs');
export const netInfo = require('../../electron/sync/netInfo.cjs');
export const qr = require('../../electron/sync/qr.cjs');
export const { createSyncServer } = require('../../electron/sync/syncServer.cjs');
export const { createSyncManager } = require('../../electron/sync/syncManager.cjs');
export { loadDbModule, basePayload };

export async function startServer(db, opts = {}) {
  const logs = [];
  const server = createSyncServer({
    getDb: () => db.initDatabase(),
    host: opts.host || '127.0.0.1',
    port: opts.port === undefined ? 0 : opts.port,
    logger: (line) => logs.push(String(line)),
    now: opts.now,
    onOpsEnqueued: opts.onOpsEnqueued
  });
  await server.start();
  return { server, logs, url: server.url() };
}

export function post(url, token, body) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {})
    },
    body: JSON.stringify(body)
  });
}

export function get(url, token) {
  return fetch(url, { headers: token ? { authorization: 'Bearer ' + token } : {} });
}

export async function pair(server, database, label = 'موبايل المحل') {
  const { code } = store.createPairCode(database);
  const res = await post(server.url() + '/v1/pair', null, { code, deviceName: label });
  const body = await res.json();
  return { status: res.status, ...body };
}

export function op(kind, seq, payload, extra = {}) {
  return {
    id: 'op-' + kind.replace('.', '-') + '-' + seq + '-' + Math.random().toString(36).slice(2, 8),
    seq,
    kind,
    at: new Date().toISOString(),
    payload,
    ...extra
  };
}

export const invoicePayload = (over = {}) => ({
  customerId: 'c1',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150 }],
  discount: 0,
  paidAmount: 0,
  ...over
});

export async function freePort() {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

export function makeReporter() {
  let passed = 0;
  let failed = 0;
  const test = async (name, fn) => {
    try { await fn(); console.log('  ✓', name); passed++; }
    catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
  };
  const finish = (label) => {
    console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل — ${label}\n`);
    // خروج صريح: السيرفر واتصالات fetch بيفضلوا مفتوحين، والعملية كانت هتستنى للأبد.
    process.exit(failed > 0 ? 1 : 0);
  };
  return { test, finish, counts: () => ({ passed, failed }) };
}
