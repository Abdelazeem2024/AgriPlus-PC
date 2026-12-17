/**
 * AGP-043 (متبقية من السابق): «HTTP IP DHCP — الربط بعنوان ينكسر مع تغيّر الـIP».
 * قبل الإصلاح: السيرفر كان بيختار عنوان المحل مرة واحدة وقت الفتح ويفضل ماسكه للأبد. لو الراوتر
 * عمل ريستارت أو اللييز اتجدد، العنوان القديم ما بقاش موجود — التليفون المحفوظ عنده الـURL يفصل،
 * والشاشة تفضل تقول عنوان مش موجود، ومفيش أي إشارة إن السبب تغيّر IP.
 *
 * الحارس بيشغّل المدير على شبكة مزيفة بعنوانين قابلين للربط (127.0.0.1 و127.0.0.2)، بيغيّر العنوان
 * وهو شغال، وبيقيس: إشعار بالقديم والجديد، إعادة ربط فعلية على الجديد، والقديم بقى مقفول.
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload, store, createSyncManager, freePort, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'agp043' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const port = await freePort();
store.setMeta(database, 'sync_port', String(port));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-agp043-'));

const netAddr = { address: '127.0.0.1' };
const events = [];
const manager = createSyncManager({
  getDb: () => db.initDatabase(),
  userData,
  getWindow: () => ({ isDestroyed: () => false, webContents: { send: (_ch, payload) => events.push(payload) } }),
  networkInterfaces: () => ({ eth0: [{ address: netAddr.address, family: 'IPv4', internal: false }] }),
  // نفس المسار الإنتاجي (مراقب دوري)، بفترة قصيرة عشان الحارس ما يستناش ٣٠ ثانية
  addressWatchMs: 60
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const portOpen = (host) => new Promise((resolve) => {
  const sock = net.connect({ host, port });
  const done = (v) => { try { sock.destroy(); } catch { /* ignore */ } resolve(v); };
  sock.on('connect', () => done(true));
  sock.on('error', () => done(false));
  setTimeout(() => done(false), 700);
});
const changes = () => events.filter((e) => e && e.kind === 'server-address-changed');

await test('العنوان بيتغيّر والسيرفر بيلحقه', async () => {
  const started = await manager.enable(true);
  assert.equal(started.ok, true, 'السيرفر ما فتحش: ' + started.error);
  assert.equal(manager.status().url, `http://127.0.0.1:${port}`);
  assert.equal(await portOpen('127.0.0.1'), true, 'العنوان الأول مش شغال');

  netAddr.address = '127.0.0.2';
  for (let i = 0; i < 40 && changes().length === 0; i++) await sleep(50);
  const first = changes()[0];
  assert.ok(first, 'مفيش إشعار بتغيّر العنوان — السيرفر فضل ماسك عنوان مش موجود');
  assert.equal(first.from, '127.0.0.1', 'الإشعار مش بيسمّي القديم');
  assert.equal(first.to, '127.0.0.2', 'الإشعار مش بيسمّي الجديد');
  assert.equal(first.ok, true, 'إعادة الربط فشلت: ' + first.error);
  assert.equal(manager.status().url, `http://127.0.0.2:${port}`, 'الحالة لسه بتقول العنوان القديم');
  assert.equal(manager.status().listening, true, 'السيرفر مقفول بعد التغيير');
  assert.equal(await portOpen('127.0.0.2'), true, 'العنوان الجديد مش شغال');
  assert.equal(await portOpen('127.0.0.1'), false, 'السيرفر لسه ماسك العنوان القديم');
});

await test('ورجوع العنوان بيرجّع السيرفر عليه', async () => {
  netAddr.address = '127.0.0.1';
  for (let i = 0; i < 40 && changes().length < 2; i++) await sleep(50);
  const second = changes()[1];
  assert.ok(second, 'الرجوع للعنوان القديم ما اترصدش');
  assert.equal(second.from, '127.0.0.2');
  assert.equal(second.to, '127.0.0.1');
  assert.equal(manager.status().url, `http://127.0.0.1:${port}`);
  assert.equal(await portOpen('127.0.0.1'), true);
});

await test('وعنوان ثابت ما بيعملش إشعارات كدّابة', async () => {
  const before = changes().length;
  await sleep(400);
  assert.equal(changes().length, before, 'إشعارات بتتكرر والعنوان ما اتغيّرش');
  assert.equal(manager.status().listening, true);
});

await manager.stop();
finish('الربط بيلحق تغيّر عنوان الشبكة');
process.exit(0);
