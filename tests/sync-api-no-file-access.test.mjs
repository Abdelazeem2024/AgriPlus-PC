/**
 * حارس: الـAPI ما بيقراش ملفات، والمدخلات الغلط بترفض بالاسم.
 * كسره: ضيف require('fs') في syncServer.cjs، أو اقبل جسم أكبر من الحد، أو بلّع JSON غلط كأنه طلب سليم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload, startServer, pair, post, get, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-api' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, url } = await startServer(db);
const session = await pair(server, database);

await test('كود السيرفر مافيهوش وصول للملفات', () => {
  // الكومنتات بتتحذف قبل الفحص: تعليق بيقول «مفيش require('fs')» مش استيراد.
  const src = fs.readFileSync(path.join(process.cwd(), 'electron', 'sync', 'syncServer.cjs'), 'utf8')
    .split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
  assert.equal(/require\(['"](node:)?fs['"]\)/.test(src), false, 'syncServer.cjs بيستورد fs');
  assert.equal(/\bfs\.(readFile|readdir|stat|createReadStream)/.test(src), false, 'syncServer.cjs بيقرا ملفات');
});

await test('مسار غير معروف: 404 مسمّى', async () => {
  const res = await get(url + '/v1/files?path=/etc/passwd', session.token);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).reason, 'not_found');
});

await test('JSON غلط: 400 bad_json', async () => {
  const res = await fetch(url + '/v1/ops', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + session.token, 'content-type': 'application/json' },
    body: '{ ops: [ '
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).reason, 'bad_json');
});

await test('جسم أكبر من الحد: 413/400 بلا تعليق', async () => {
  const big = 'x'.repeat(1024 * 1024 + 10);
  const res = await fetch(url + '/v1/ops', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + session.token, 'content-type': 'application/json' },
    body: JSON.stringify({ ops: [], pad: big })
  }).catch((e) => ({ status: 0, json: async () => ({ reason: String(e.message) }) }));
  assert.ok(res.status === 400 || res.status === 413 || res.status === 0, 'الرد ' + res.status);
});

await test('عملية بحقل غير مسموح: مرفوضة بالاسم', async () => {
  const res = await post(url + '/v1/ops', session.token, {
    ops: [{ id: 'op-badfield-1', seq: 1, kind: 'product.update', at: new Date().toISOString(), payload: { productId: 'p1', fields: { currentStock: 999 } } }]
  });
  const body = await res.json();
  assert.equal(body.rejected.length, 1);
  assert.equal(body.rejected[0].reason, 'field_not_allowed', JSON.stringify(body.rejected));
  assert.equal(database.prepare("SELECT current_stock FROM products WHERE id='p1'").get().current_stock, 10, 'المخزون اتغيّر من عملية مرفوضة');
});

await test('تعديل صنف حامل currentStock مختلف مع سعر بيع: يتقبل والسعر بس اللي يدخل الطابور', async () => {
  // ملاحظة قبل التسليم (٣٠ ديسمبر): الموبايل بيبعت الصف كله أحياناً؛ رفض
  // العملية كلها كان بيعلّقها في الطابور. الرصيد ما يتكتبش أبداً.
  const res = await post(url + '/v1/ops', session.token, {
    ops: [{ id: 'op-echo-stock-1', seq: 2, kind: 'product.update', at: new Date().toISOString(), payload: { productId: 'p1', fields: { currentStock: 999, salePrice: 175 }, baseUpdatedAt: '2026-11-02T09:15:00.000Z' } }]
  });
  const body = await res.json();
  assert.equal((body.rejected || []).length, 0, 'اترفضت: ' + JSON.stringify(body));
  assert.equal(database.prepare("SELECT current_stock FROM products WHERE id='p1'").get().current_stock, 10, 'المخزون اتغيّر من حقل صدى');
  const queued = database.prepare("SELECT payload_json FROM sync_ops WHERE op_id='op-echo-stock-1'").get();
  assert.ok(queued, 'العملية مش في الطابور');
  const fields = JSON.parse(queued.payload_json).fields;
  assert.equal(fields.salePrice, 175, 'سعر البيع المشروع ما وصلش الطابور');
  assert.equal('currentStock' in fields, false, 'currentStock دخل الطابور');
});

finish('حدود الـAPI');
