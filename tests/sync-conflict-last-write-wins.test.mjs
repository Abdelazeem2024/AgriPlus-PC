/**
 * حارس التعارض: الأحدث بالوقت يكسب، والصف بيتسجّل للمراجعة، والشاشة بتقول العبارة بالحرف.
 * كسره: خلّي resolveUpdates تختار المحلي دايماً، أو تمنع تسجيل الصف.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, startServer, pair, post, op, queue, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-conf' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, url } = await startServer(db);
const session = await pair(server, database);
const BASE = '2026-11-02T09:15:00.000Z';

await test('الموبايل أحدث: قيمته هي اللي بتتطبق، والتعارض مسجّل', async () => {
  // الكمبيوتر عدّل السعر بعد ما الموبايل شاف الصف
  database.prepare("UPDATE products SET sale_price = 200, updated_at = '2026-12-10T10:00:00.000Z' WHERE id = 'p1'").run();
  const update = op('product.update', 1, { productId: 'p1', fields: { salePrice: 250 }, baseUpdatedAt: BASE });
  const body = await (await post(url + '/v1/ops', session.token, { ops: [update] })).json();
  assert.equal(body.accepted.length, 1, JSON.stringify(body.rejected));
  const pending = queue.pendingOps(database);
  assert.equal(pending[0].payload.fields.salePrice, 250, 'القيمة الأحدث (الموبايل) ما اتطبقتش');
  const conflict = database.prepare("SELECT * FROM sync_conflicts WHERE field='salePrice'").get();
  assert.ok(conflict, 'مفيش صف تعارض');
  assert.equal(conflict.winner, 'remote');
  assert.equal(String(conflict.local_value), '200');
  assert.equal(String(conflict.remote_value), '250');
});

await test('الكمبيوتر أحدث: قيمته تفضل، والعملية مرفوضة باسمها، والتعارض مسجّل', async () => {
  database.prepare("UPDATE products SET sale_price = 300, updated_at = '2026-12-10T12:00:00.000Z' WHERE id = 'p1'").run();
  const older = op('product.update', 2, { productId: 'p1', fields: { salePrice: 180 }, baseUpdatedAt: BASE });
  older.at = '2026-12-10T09:00:00.000Z';
  const body = await (await post(url + '/v1/ops', session.token, { ops: [older] })).json();
  assert.equal(body.rejected.length, 1);
  assert.equal(body.rejected[0].reason, 'local_newer');
  assert.equal(database.prepare("SELECT sale_price FROM products WHERE id='p1'").get().sale_price, 300, 'قيمة الكمبيوتر اتغيّرت');
  const conflict = database.prepare("SELECT * FROM sync_conflicts WHERE field='salePrice' ORDER BY detected_at DESC").get();
  assert.equal(conflict.winner, 'local');
  assert.equal(Number(conflict.remote_value), 180);
});

await test('الشاشة بتقرا العبارة والقيمتين', () => {
  const list = queue.listConflicts(database, true);
  assert.ok(list.length >= 2, 'قايمة التعارضات فاضية');
  assert.equal(list[0].message, 'الحقل ده اتعدّل من جهازين — راجع');
  assert.ok(list.some((c) => c.localValue === '200' && c.remoteValue === '250'));
});

await test('«راجعت» بتقفل الصف وما بيرجعش في المفتوح', () => {
  const open = queue.listConflicts(database, true);
  queue.reviewConflict(database, open[0].id);
  const stillOpen = queue.listConflicts(database, true);
  assert.equal(stillOpen.length, open.length - 1, 'الصف المقروء فضل مفتوح');
});

finish('تعارض التعديل');
