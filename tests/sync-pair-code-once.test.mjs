/**
 * حارس: كود الربط لمرة واحدة، وله صلاحية، ومحاولات الربط محدودة.
 * كسره: شيل `used_at`، أو ارفع حد المحاولات، أو خلي الصلاحية أبدية.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, store, startServer, post, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-pair' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();

await test('كود غلط: 401 bad_code', async () => {
  const { server, url } = await startServer(db);
  const res = await post(url + '/v1/pair', null, { code: 'AAAA-BBBB', deviceName: 'x' });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).reason, 'bad_code');
  await server.stop();
});

await test('الكود بيشتغل مرة واحدة بس', async () => {
  const { server, url } = await startServer(db);
  const { code } = store.createPairCode(database);
  const first = await post(url + '/v1/pair', null, { code, deviceName: 'أول مرة' });
  assert.equal(first.status, 200);
  const second = await post(url + '/v1/pair', null, { code, deviceName: 'تاني مرة' });
  assert.equal(second.status, 410, 'الكود اشتغل مرتين');
  assert.equal((await second.json()).reason, 'used_code');
  await server.stop();
});

await test('كود منتهي: 410 expired_code', async () => {
  const { server, url } = await startServer(db);
  const old = new Date(Date.now() - 10 * 60 * 1000);
  const { code, expiresAt } = store.createPairCode(database, old);
  assert.ok(Date.parse(expiresAt) < Date.now(), 'الكود المنتهي مش منتهي');
  const res = await post(url + '/v1/pair', null, { code, deviceName: 'متأخر' });
  assert.equal(res.status, 410);
  assert.equal((await res.json()).reason, 'expired_code');
  await server.stop();
});

await test('كود جديد بيبطّل القديم غير المستعمل', async () => {
  const a = store.createPairCode(database);
  const b = store.createPairCode(database);
  assert.notEqual(a.code, b.code);
  const res = store.pairDevice(database, { code: a.code, label: 'قديم', ip: '127.0.0.1' });
  assert.equal(res.ok, false, 'الكود القديم لسه شغّال');
  assert.equal(res.reason, 'bad_code');
});

await test('حدّ المحاولات: ٥ في الدقيقة وبعدها 429', async () => {
  const { server, url } = await startServer(db);
  const codes = [];
  for (let i = 0; i < 5; i++) {
    const res = await post(url + '/v1/pair', null, { code: 'ZZZZ-ZZZ' + i, deviceName: 'محاولة' });
    assert.equal(res.status, 401, 'المحاولة ' + (i + 1) + ' رجعت ' + res.status);
    codes.push(res.status);
  }
  const sixth = await post(url + '/v1/pair', null, { code: 'ZZZZ-ZZZZ', deviceName: 'سادسة' });
  assert.equal(sixth.status, 429, 'المحاولة السادسة عدّت (' + sixth.status + ')');
  assert.equal((await sixth.json()).reason, 'rate_limited');
  await server.stop();
});

finish('كود الربط');
