/**
 * AGP-158 (PC-042 · R-036) — «LAN HTTP نقل بـ صريح، واحتمال الربط بعنوان عام، وتوكن لا ينتهي».
 *
 * المقيس على البناء المسلَّم (`1.7.40-ca8a914db3f6`): `createSyncServer({host:'0.0.0.0'}).start()`
 * **بيفتح السيرفر على كل الواجهات** — «مفيش 0.0.0.0» كانت نية في تعليق، مش فحص. وأي عنوان عام
 * أو اسم مضيف كان بيعدّي، فالبرنامج يتكشف على الواي فاي العام أو على الـVPN.
 *
 * الحارس ده بيشغّل السيرفر الحقيقي (بدون قاعدة، بلا طلبات) وبيقيس:
 *  (١) عنوان عام أو «كل الواجهات» ⇒ رفض مسمّى بالكود `E_PUBLIC_BIND`، ومفيش استماع.
 *  (٢) عنوان شبكة محلية ⇒ بيفتح فعلًا وبيقبل الاتصال (يعني الرفض مش «كل حاجة مرفوضة»).
 *  (٣) التوكن بياخد مدة صلاحية، والمصادقة بترفض المنتهي بالاسم (ده الجزء التالت من البند).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const syncServer = require(path.join(ROOT, 'electron', 'sync', 'syncServer.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const testAsync = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const makeServer = (host) => syncServer.createSyncServer({
  getDb: () => null, host, port: 0, logger: () => {}
});

const refused = async (host) => {
  const server = makeServer(host);
  try {
    await server.start();
    const addr = server.address();
    await server.stop();
    return { refused: false, addr };
  } catch (e) {
    return { refused: true, code: e && e.code, message: String(e && e.message || '') };
  }
};

await testAsync('«كل الواجهات» 0.0.0.0 ⇒ مرفوض بالكود E_PUBLIC_BIND', async () => {
  const r = await refused('0.0.0.0');
  assert.equal(r.refused, true, 'السيرفر اتفتح على كل الواجهات: ' + JSON.stringify(r.addr));
  assert.equal(r.code, 'E_PUBLIC_BIND', 'الرفض مش مسمّى بالكود: ' + JSON.stringify(r));
  assert.match(r.message, /عنوان عام|كل الواجهات/, 'الرسالة مش بتقول السبب: ' + r.message);
});

await testAsync('عنوان عام 8.8.8.8 ⇒ مرفوض', async () => {
  const r = await refused('8.8.8.8');
  assert.equal(r.refused, true, 'عنوان عام اتربط: ' + JSON.stringify(r.addr));
  assert.equal(r.code, 'E_PUBLIC_BIND', 'الرفض مش مسمّى: ' + JSON.stringify(r));
});

await testAsync('اسم مضيف (مش عنوان شبكة محلية) ⇒ مرفوض', async () => {
  const r = await refused('evil.example');
  assert.equal(r.refused, true, 'اسم مضيف عدّى كعنوان ربط: ' + JSON.stringify(r.addr));
});

await testAsync('عنوان شبكة محلية 127.0.0.1 ⇒ بيفتح فعلًا وبيقبل الاتصال', async () => {
  const server = makeServer('127.0.0.1');
  const addr = await server.start();
  try {
    assert.ok(addr && addr.port > 0, 'مفيش منفذ: ' + JSON.stringify(addr));
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/ping`).catch((e) => ({ status: 0, err: e.message }));
    assert.ok(res.status > 0, 'الاتصال فشل: ' + JSON.stringify(res));
    assert.notEqual(res.status, 0, 'السيرفر مش بيقبل اتصال على عنوان محلي');
  } finally {
    await server.stop();
  }
});

await testAsync('192.168.x عنوان محل ⇒ مقبول كعنوان ربط', async () => {
  assert.equal(syncServer.isLanHost('192.168.1.20'), true, 'عنوان محل اترفض');
  assert.equal(syncServer.isLanHost('10.0.0.7'), true, 'عنوان 10/8 اترفض');
  assert.equal(syncServer.isLanHost('172.20.1.5'), true, 'عنوان 172.16/12 اترفض');
  assert.equal(syncServer.isLanHost('0.0.0.0'), false, 'كل الواجهات عدّت');
  assert.equal(syncServer.isLanHost('172.32.1.5'), false, 'عنوان بره نطاق 172.16/12 عدّى');
});

// (٣) التوكن: مدة صلاحية، ورفض المنتهي بالاسم — الجزء التالت من البند.
await testAsync('التوكن ليه مدة صلاحية، والمصادقة بترفض المنتهي بالاسم', async () => {
  const store = require(path.join(ROOT, 'electron', 'sync', 'syncStore.cjs'));
  const { db } = loadDbModule({ tag: 'agp158' });
  const database = db.liveDatabase();
  store.ensureSyncSchema(database);
  // مسار الاقتران الحقيقي (كود ربط ⇒ جهاز ⇒ توكن)، مش مسار اختباري.
  const code = store.createPairCode(database);
  const created = store.pairDevice(database, { code: code.code, ip: '192.168.1.30', label: 'جهاز' });
  assert.ok(created && created.ok && created.token, 'الاقتران فشل: ' + JSON.stringify(created));
  const live = store.authenticate(database, created.token, '192.168.1.30');
  assert.equal(live.ok, true, 'توكن جديد اترفض: ' + JSON.stringify(live));
  const row = database.prepare('SELECT token_expires_at FROM sync_devices WHERE id = ?').get(created.deviceId);
  assert.ok(row && row.token_expires_at, 'التوكن مكتوب بلا مدة صلاحية خالص');
  database.prepare("UPDATE sync_devices SET token_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(created.deviceId);
  const expired = store.authenticate(database, created.token, '192.168.1.30');
  assert.equal(expired.ok, false, 'توكن منتهي الصلاحية لسه بيفتح');
  assert.equal(expired.reason, 'expired_token', 'الرفض مش مسمّى expired_token: ' + JSON.stringify(expired));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
