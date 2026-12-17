/**
 * حارس: مفيش طلب من غير رمز صحيح، والرفض مسمّى في اللوج، ومفيش رمز ولا كود ربط في اللوج.
 * كسره: اقبل الطلب من غير token، أو اكتب `token=` في سطر اللوج.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, store, startServer, pair, get, post, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-auth' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, logs, url } = await startServer(db);

let token = '';
let code = '';
let deviceId = '';

await test('الربط بكود صحيح بيرجّع رمز جهاز', async () => {
  const created = store.createPairCode(database);
  code = created.code;
  const res = await post(url + '/v1/pair', null, { code, deviceName: 'موبايل الاختبار' });
  const body = await res.json();
  assert.equal(res.status, 200, 'الربط فشل: ' + JSON.stringify(body));
  assert.equal(body.ok, true);
  assert.ok(typeof body.token === 'string' && body.token.length >= 64, 'الرمز قصير أو مش موجود');
  token = body.token;
  deviceId = body.deviceId;
});

await test('طلب من غير رمز: 401 والسبب مسمّى', async () => {
  const res = await get(url + '/v1/catalog');
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.reason, 'missing_token');
  assert.ok(logs.some((l) => l.includes('reason=missing_token')), 'الرفض مش مسجّل في اللوج');
});

await test('رمز غلط: 401 unknown_token', async () => {
  const res = await get(url + '/v1/catalog', 'a'.repeat(64));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).reason, 'unknown_token');
  assert.ok(logs.some((l) => l.includes('reason=unknown_token')), 'unknown_token مش مسجّل');
});

await test('رمز صحيح: الطلب بيعدي', async () => {
  const res = await get(url + '/v1/ping', token);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.deviceId, deviceId);
});

await test('جهاز ملغي: 401 revoked فوراً', async () => {
  store.revokeDevice(database, deviceId);
  const res = await get(url + '/v1/ping', token);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).reason, 'revoked');
  assert.ok(logs.some((l) => l.includes('reason=revoked')), 'revoked مش مسجّل');
});

await test('IP مختلف عن IP الربط: مرفوض ip_mismatch', () => {
  const created = store.createPairCode(database);
  const paired = store.pairDevice(database, { code: created.code, label: 'جهاز تاني', ip: '192.168.1.10' });
  assert.equal(paired.ok, true, 'ربط الجهاز التاني فشل: ' + paired.reason);
  assert.equal(store.authenticate(database, paired.token, '192.168.1.10').ok, true, 'نفس IP الربط اترفض');
  const other = store.authenticate(database, paired.token, '192.168.1.99');
  assert.equal(other.ok, false);
  assert.equal(other.reason, 'ip_mismatch', 'جهاز من IP تاني عدّى');
});

await test('اللوج مافيهوش رمز ولا كود ربط', () => {
  const all = logs.join('\n');
  assert.ok(logs.length > 0, 'مفيش لوج أصلاً');
  assert.equal(all.includes(token), false, 'الرمز مكتوب في اللوج');
  assert.equal(all.includes(code), false, 'كود الربط مكتوب في اللوج');
  assert.equal(all.includes(code.replace('-', '')), false, 'كود الربط مكتوب في اللوج بدون شرطة');
});

finish('المصادقة واللوج');
