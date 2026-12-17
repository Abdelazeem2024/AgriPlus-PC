/**
 * حارس: نفس العملية مرتين = صف واحد. نفس الـid بمحتوى مختلف = مرفوض. seq محجوز = مرفوض.
 * كسره: شيل المفتاح الأساسي op_id أو اسمح بالكتابة قبل فحص التكرار.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, startServer, pair, post, op, invoicePayload, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-idem' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, url } = await startServer(db);
const session = await pair(server, database);
const token = session.token;
const count = (sql) => Number(database.prepare(sql).get().n);

let firstOp = null;

await test('أول عملية: اتقبلت ووصلت، وما اتطبقتش', async () => {
  firstOp = op('invoice.create', 1, invoicePayload());
  const res = await post(url + '/v1/ops', token, { ops: [firstOp] });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.accepted.length, 1, 'العملية ما اتقبلتش: ' + JSON.stringify(body.rejected));
  assert.equal(body.receivedSeq, 1);
  assert.equal(body.appliedSeq, 0, 'appliedSeq اتحرك قبل التطبيق');
  assert.equal(count('SELECT COUNT(*) AS n FROM sync_ops'), 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM sync_ops WHERE status = 'pending'"), 1);
});

await test('نفس العملية تاني: duplicate، ومفيش صف جديد', async () => {
  const res = await post(url + '/v1/ops', token, { ops: [firstOp] });
  const body = await res.json();
  assert.deepEqual(body.duplicates, [firstOp.id]);
  assert.equal(body.accepted.length, 0);
  assert.equal(count('SELECT COUNT(*) AS n FROM sync_ops'), 1, 'التكرار عمل صف تاني');
});

await test('نفس الـid بمحتوى مختلف: مرفوض id_conflict', async () => {
  const changed = { ...firstOp, payload: invoicePayload({ discount: 5 }) };
  const res = await post(url + '/v1/ops', token, { ops: [changed] });
  const body = await res.json();
  assert.equal(body.rejected.length, 1);
  assert.equal(body.rejected[0].reason, 'id_conflict');
  assert.equal(count('SELECT COUNT(*) AS n FROM sync_ops'), 1);
});

await test('رقم تسلسل محجوز لعملية تانية: مرفوض seq_taken', async () => {
  const clash = op('collection.create', 1, { customerId: 'c1', amount: 50 });
  const res = await post(url + '/v1/ops', token, { ops: [clash] });
  const body = await res.json();
  assert.equal(body.rejected.length, 1);
  assert.equal(body.rejected[0].reason, 'seq_taken');
});

await test('عملية ناقصة (صنف مش موجود): مرفوضة بالاسم، ومفيش صف', async () => {
  const bad = op('invoice.create', 2, invoicePayload({ items: [{ productId: 'nope', quantity: 1, unitPrice: 5 }] }));
  const res = await post(url + '/v1/ops', token, { ops: [bad] });
  const body = await res.json();
  assert.equal(body.rejected.length, 1);
  assert.equal(body.rejected[0].reason, 'product_not_found');
  assert.equal(count('SELECT COUNT(*) AS n FROM sync_ops'), 1, 'العملية المرفوضة اتسجلت');
});

finish('منع التكرار');
