/**
 * PC-079 (قرار ١٤ ديسمبر): (١) الإقرار يسمّي العملية المرفوضة برقم تسلسلها،
 * (٢) إعادة المحاولة ما تكررش سطر التعارض لنفس الحقل.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, startServer, pair, post, op, queue, makeReporter } from './helpers/sync-harness.mjs';
const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'pc079' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, url } = await startServer(db);
const session = await pair(server, database);
const BASE = '2026-11-02T09:15:00.000Z';

await test('عملية مرفوضة: الإقرار بيسمّيها بـseq، والتعارض بيتسجل مرة واحدة', async () => {
  database.prepare("UPDATE products SET sale_price = 300, updated_at = '2026-12-10T12:00:00.000Z' WHERE id = 'p1'").run();
  const older = op('product.update', 1, { productId: 'p1', fields: { salePrice: 180 }, baseUpdatedAt: BASE });
  older.at = '2026-12-10T09:00:00.000Z';
  const body1 = await (await post(url + '/v1/ops', session.token, { ops: [older] })).json();
  console.log('  الإقرار الأول:', JSON.stringify({ rejected: body1.rejected.map(r => ({ seq: r.seq, reason: r.reason })), rejectedSeqs: body1.rejectedSeqs, appliedSeq: body1.appliedSeq }));
  assert.equal(body1.rejected.length, 1, 'المفروض عملية واحدة مرفوضة');
  assert.equal(body1.rejected[0].seq, 1, 'الإقرار مش بيقول رقم التسلسل المرفوض');
  assert.ok(Array.isArray(body1.rejectedSeqs) && body1.rejectedSeqs.some(r => r.seq === 1), 'rejectedSeqs مش فيها العملية المرفوضة');
  const countAfterFirst = Number(database.prepare("SELECT COUNT(*) AS n FROM sync_conflicts WHERE field='salePrice'").get().n);
  assert.equal(countAfterFirst, 1, 'التعارض الأول مش متسجل');
  // إعادة المحاولة مرتين بنفس العملية (نفس الـid) ⇒ مفيش سطور تعارض زيادة
  const retry = { ...older, id: older.id + '-r' };
  await (await post(url + '/v1/ops', session.token, { ops: [{ ...retry, seq: 2 }] })).json();
  await (await post(url + '/v1/ops', session.token, { ops: [{ ...retry, id: older.id + '-r2', seq: 3 }] })).json();
  const countAfterRetries = Number(database.prepare("SELECT COUNT(*) AS n FROM sync_conflicts WHERE field='salePrice'").get().n);
  console.log('  سطور التعارض: بعد الأولى', countAfterFirst, '· بعد محاولتين زيادة', countAfterRetries);
  assert.equal(countAfterRetries, 1, 'التعارض بيتكرر مع كل محاولة');
});
await test('سيناريو واقعي: seq=1 مرفوضة + seq=2 مقبولة ⇒ appliedSeq ما يتخطاش المرفوضة', async () => {
  // ١٥ ديسمبر: الجهاز الأول ساب رفض مخزّن على seq=1 من التست اللي فوق، والإقرار بيحسب من
  // **أصغر رفض مخزّن** (صح) ⇒ appliedSeq بيرجع 0. عشان نقيس السيناريو الحقيقي لوحده،
  // جهاز جديد (جلسة جديدة) برقم تسلسل نضيف — ده اللي الموبايل بيعمله بعد إعادة ربط.
  const fresh = await pair(server, database);
  database.prepare("UPDATE products SET sale_price = 500, updated_at = '2026-12-11T12:00:00.000Z' WHERE id = 'p1'").run();
  const bad = op('product.update', 10, { productId: 'p1', fields: { salePrice: 120 }, baseUpdatedAt: BASE });
  bad.at = '2026-12-11T09:00:00.000Z';
  const good = op('collection.create', 11, { customerId: 'c1', customerName: 'مزارع أ', amount: 200, date: '2026-12-11', notes: '' });
  const body = await (await post(url + '/v1/ops', fresh.token, { ops: [bad, good] })).json();
  console.log('  الإقرار الواقعي:', JSON.stringify({ receivedSeq: body.receivedSeq, appliedSeq: body.appliedSeq, rejected: body.rejectedSeqs, accepted: body.accepted.length }));
  assert.equal(body.rejected.length, 1, 'المفروض واحدة مرفوضة');
  assert.equal(body.accepted.length, 1, 'المفروض واحدة مقبولة');
  assert.equal(body.appliedSeq, 9, 'appliedSeq عدّى العملية المرفوضة (seq=10) — الموبايل هيمسحها كأنها اتطبقت');
});
await finish();
