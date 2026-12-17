/**
 * حارس: العمليات ما بتتعلمش «اتطبقت» غير بعد التطبيق، والفشل بيسيبها في الطابور.
 * كسره: خلّي markApplied تعلم كل حاجة applied، أو خلّي appliedSeq يتحرك بمجرد الاستلام.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, startServer, pair, post, op, invoicePayload, queue, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-apply' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, url } = await startServer(db);
const session = await pair(server, database);

await test('٣ عمليات معلّقة، وappliedSeq صفر', async () => {
  const ops = [1, 2, 3].map((n) => op('collection.create', n, { customerId: 'c1', amount: 10 * n }));
  const body = await (await post(url + '/v1/ops', session.token, { ops })).json();
  assert.equal(body.accepted.length, 3);
  assert.equal(body.appliedSeq, 0);
  const pending = queue.pendingOps(database);
  assert.equal(pending.length, 3);
  assert.deepEqual(pending.map((p) => p.deviceSeq), [1, 2, 3]);
  assert.equal(pending[0].payload.amount, 10);
});

await test('تطبيق أول عمليتين: appliedSeq = 2 والباقي معلّق', async () => {
  const pending = queue.pendingOps(database);
  queue.markApplied(database, [pending[0].opId, pending[1].opId], new Date());
  const ack = queue.ackFor(database, session.deviceId);
  assert.equal(ack.receivedSeq, 3);
  assert.equal(ack.appliedSeq, 2, 'appliedSeq = ' + ack.appliedSeq);
  assert.equal(queue.pendingOps(database).length, 1);
});

// ١١ ديسمبر — **التوقّع اتغيّر عن قصد** (باتش `sync-apply-failure-keeps-pending`):
// التطبيق اللي فشل كان بيتعلّم `rejected` و`appliedSeq` بيتحرك، فالموبايل ياخد إقرار كاذب
// ويمسح العملية والفاتورة تضيع. السياسة الجديدة: الفشل يسجّل السبب ويسيب العملية **pending**
// (والمحاولات بتتحدّد بـ`SYNC_MAX_ATTEMPTS`)، و`appliedSeq` ما بيتحركش.
await test('فشل التطبيق: العملية تفضل معلّقة بسبب مسمّى، والـack ما بيتحركش', async () => {
  const pending = queue.pendingOps(database);
  queue.markApplied(database, [pending[0].opId], new Date(), 'apply_failed');
  const row = database.prepare('SELECT status, reason, attempts FROM sync_ops WHERE op_id = ?').get(pending[0].opId);
  assert.equal(row.status, 'pending', 'العملية اتقفلت على فشل تطبيق — الموبايل هياخد إقرار كاذب');
  assert.equal(row.reason, 'apply_failed');
  assert.equal(Number(row.attempts), 1, 'عدد المحاولات مش بيتسجّل');
  const ack = queue.ackFor(database, session.deviceId);
  assert.equal(ack.appliedSeq, 2, 'appliedSeq اتحرك لعملية ما اتطبقتش');
  assert.equal(queue.pendingOps(database).length, 1);
});

await test('الـack من الـAPI بيطابق الدالة', async () => {
  const body = await (await fetch(url + '/v1/ack', { headers: { authorization: 'Bearer ' + session.token } })).json();
  assert.equal(body.receivedSeq, 3);
  assert.equal(body.appliedSeq, 2);
});

// ١١ ديسمبر (قرار المسار، موافَق عليه): سياسة الرفض النهائي — ٥ محاولات (إعادة كل ١٥ ثانية،
// ~٧٥ ثانية)، وبعدها `failed` بسبب مسمّى، والعملية تفضل في الطابور، و«أعد المحاولة» يرجّعها pending.
await test('٥ محاولات فاشلة ⇒ failed بسبب مسمّى، والعملية لسه في الطابور', async () => {
  const pending = queue.pendingOps(database);
  assert.ok(pending.length > 0, 'مفيش عملية معلّقة نجرّب عليها');
  const opId = pending[0].opId;
  for (let i = 0; i < queue.SYNC_MAX_ATTEMPTS; i++) {
    queue.markApplied(database, [opId], new Date(), 'save_failed');
  }
  const row = database.prepare('SELECT status, reason, attempts FROM sync_ops WHERE op_id = ?').get(opId);
  assert.equal(Number(row.attempts), queue.SYNC_MAX_ATTEMPTS, 'عدد المحاولات: ' + row.attempts);
  assert.equal(row.status, 'failed', 'العملية لسه بتلف بعد ' + queue.SYNC_MAX_ATTEMPTS + ' محاولات');
  assert.match(String(row.reason), /٥|5/, 'السبب مش بيقول عدد المحاولات: ' + row.reason);
  assert.match(String(row.reason), /المساحة|الصلاحيات/, 'السبب مش بيقول للمحل يعمل إيه: ' + row.reason);
});

await test('«أعد المحاولة» بيرجّع العملية pending ويصفّر العدّاد', async () => {
  const failed = database.prepare("SELECT op_id FROM sync_ops WHERE status = 'failed'").all();
  assert.ok(failed.length > 0, 'مفيش عملية failed نجرّب عليها');
  const res = queue.retryFailed(database, failed.map((r) => r.op_id));
  assert.equal(res.retried, failed.length, 'مش كل العمليات رجعت');
  const row = database.prepare('SELECT status, attempts FROM sync_ops WHERE op_id = ?').get(failed[0].op_id);
  assert.equal(row.status, 'pending', 'العملية ما رجعتش pending');
  assert.equal(Number(row.attempts), 0, 'العدّاد ما اتصفّرش');
});

finish('طابور التطبيق');
