/**
 * حارس: السيرفر مقفول افتراضيًا.
 * ما فيش منفذ مفتوح ولا استماع لحد ما المحل يفعّل الربط، والإيقاف بيقفل المنفذ فعلاً.
 * كسره: خلّي `sync_enabled` افتراضياً '1' أو ابدأ السيرفر في `init()` مهما كانت الحالة.
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload, store, createSyncManager, freePort, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-off' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const port = await freePort();
store.setMeta(database, 'sync_port', String(port));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-manager-'));

const manager = createSyncManager({
  getDb: () => db.initDatabase(),
  userData,
  getWindow: () => null,
  // عنوان قابل للربط في بيئة الاختبار؛ اختيار عنوان LAN الحقيقي محروس في sync-bind-lan-only.
  networkInterfaces: () => ({ eth0: [{ address: '127.0.0.1', family: 'IPv4', internal: false }] })
});

function portOpen(p) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port: p });
    const done = (v) => { try { sock.destroy(); } catch { /* ignore */ } resolve(v); };
    sock.on('connect', () => done(true));
    sock.on('error', () => done(false));
    setTimeout(() => done(false), 700);
  });
}

await test('الحالة الافتراضية: مقفول، ولا منفذ مفتوح', async () => {
  assert.equal(store.getMeta(database, 'sync_enabled'), null, 'العلم الافتراضي اتغيّر');
  const st = manager.status();
  assert.equal(st.enabled, false, 'الربط طالع مفعّل من غير ما المحل يفعّله');
  assert.equal(st.listening, false);
  assert.equal(await portOpen(port), false, 'فيه منفذ مفتوح قبل التفعيل');
});

await test('init() والقاعدة بتقول مقفول: ما بيفتحش', async () => {
  await manager.init();
  assert.equal(manager.status().listening, false, 'init() فتح السيرفر من غير تفعيل');
  assert.equal(await portOpen(port), false, 'init() فتح منفذ');
});

await test('التفعيل بيفتح، والإيقاف بيقفل', async () => {
  const on = await manager.enable(true);
  assert.equal(on.ok, true, 'التفعيل فشل: ' + (on.error || ''));
  assert.equal(manager.status().listening, true);
  assert.equal(await portOpen(port), true, 'المنفذ ما اتفتحش بعد التفعيل');
  const off = await manager.enable(false);
  assert.equal(off.ok, true);
  assert.equal(manager.status().listening, false);
  assert.equal(await portOpen(port), false, 'المنفذ فضل مفتوح بعد الإيقاف');
});

await test('الإقلاع التالي يحترم الاختيار: مقفول يفضل مقفول', async () => {
  const again = createSyncManager({
    getDb: () => db.initDatabase(),
    userData,
    getWindow: () => null,
    // عنوان قابل للربط في بيئة الاختبار؛ اختيار عنوان LAN الحقيقي محروس في sync-bind-lan-only.
  networkInterfaces: () => ({ eth0: [{ address: '127.0.0.1', family: 'IPv4', internal: false }] })
  });
  await again.init();
  assert.equal(again.status().listening, false, 'الإقلاع فتح السيرفر بعد ما المحل قفله');
});

finish('السيرفر مقفول افتراضيًا');
