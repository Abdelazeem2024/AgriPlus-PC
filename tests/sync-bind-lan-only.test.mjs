/**
 * حارس: السيرفر بيربط على عنوان شبكة المحل، مش 0.0.0.0 ومش localhost.
 * كسره: بدّل `host` في createSyncServer إلى '0.0.0.0' أو '127.0.0.1' جوه المدير.
 */
import assert from 'node:assert/strict';
import { netInfo, createSyncServer, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();

await test('اختيار العنوان: 192.168 قبل 10 قبل غيرها، واللوب-باك مرفوض', () => {
  const picked = netInfo.pickLanAddress({
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    wlan0: [{ address: '10.0.0.7', family: 'IPv4', internal: false }],
    eth0: [{ address: '192.168.1.5', family: 'IPv4', internal: false }]
  });
  assert.equal(picked.address, '192.168.1.5', 'العنوان المختار ' + picked.address);
});

await test('جهاز بلا شبكة: مفيش عنوان، ومفيش سيرفر', () => {
  assert.equal(netInfo.pickLanAddress({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] }), null);
  assert.equal(netInfo.pickLanAddress({}), null);
  assert.equal(netInfo.pickLanAddress({ eth0: [{ address: '0.0.0.0', family: 'IPv4', internal: false }] }), null, '0.0.0.0 اتعامل كعنوان LAN');
});

await test('السيرفر بيربط على العنوان اللي اتادى له بالحرف', async () => {
  const server = createSyncServer({ getDb: () => null, host: '127.0.0.1', port: 0, logger: () => {} });
  await server.start();
  const addr = server.address();
  assert.equal(addr.address, '127.0.0.1');
  assert.notEqual(addr.address, '0.0.0.0', 'السيرفر مفتوح على كل الواجهات');
  await server.stop();
});

await test('مدير بلا شبكة محلية: ما بيفتحش وبيقول السبب', async () => {
  const { loadDbModule, basePayload, store, createSyncManager } = await import('./helpers/sync-harness.mjs');
  const { db } = loadDbModule({ tag: 'sync-nolan' });
  db.saveAllData(basePayload(), { replaceAll: true });
  store.setMeta(db.initDatabase(), 'sync_enabled', '1');
  const manager = createSyncManager({
    getDb: () => db.initDatabase(),
    userData: '/tmp/sync-nolan-userdata',
    getWindow: () => null,
    networkInterfaces: () => ({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] })
  });
  const res = await manager.init();
  assert.equal(res.ok, false, 'السيرفر فتح من غير شبكة محلية');
  assert.match(String(res.error || ''), /مفيش شبكة محلية/, 'الرسالة مش بتسمّي السبب: ' + res.error);
  assert.equal(manager.status().listening, false);
});

finish('الربط على شبكة المحل');
