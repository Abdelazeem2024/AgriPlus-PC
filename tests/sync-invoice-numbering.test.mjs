/**
 * حارس: فواتير الموبايل ببادئة MOB بعدّاد منفصل، وعدّاد الكمبيوتر ما بيتأثرش، ومفيش تصادم.
 * كسره: خلّي allocateMobileInvoiceNumber تستعمل نفس `invoice_seq`، أو شيل استثناء MOB من عدّاد الكمبيوتر.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, startServer, pair, post, op, invoicePayload, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-num' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, url } = await startServer(db);
const session = await pair(server, database);

await test('٣ فواتير من الموبايل: MOB بترقيم متزايد بلا تكرار', async () => {
  const ops = [1, 2, 3].map((n) => op('invoice.create', n, invoicePayload()));
  const res = await post(url + '/v1/ops', session.token, { ops });
  const body = await res.json();
  assert.equal(body.accepted.length, 3, 'مرفوض: ' + JSON.stringify(body.rejected));
  const numbers = body.accepted.map((a) => a.invoiceNumber);
  assert.equal(new Set(numbers).size, 3, 'أرقام مكررة: ' + numbers.join(', '));
  for (const n of numbers) assert.match(n, /^MOB-\d{6}-\d{4}$/, 'الصيغة غلط: ' + n);
  assert.deepEqual(numbers.map((n) => Number(n.split('-').pop())), [1, 2, 3]);
});

await test('إعادة إرسال نفس العملية ما بتحجزش رقم جديد', async () => {
  const before = database.prepare('SELECT COUNT(*) AS n FROM sync_ops').get().n;
  const first = database.prepare('SELECT * FROM sync_ops ORDER BY recv_seq LIMIT 1').get();
  const replay = { id: first.op_id, seq: first.device_seq, kind: first.kind, at: first.at, payload: JSON.parse(first.payload_json) };
  const res = await post(url + '/v1/ops', session.token, { ops: [replay] });
  const body = await res.json();
  assert.deepEqual(body.duplicates, [first.op_id]);
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM sync_ops').get().n, Number(before));
  assert.equal(Number(database.prepare("SELECT value FROM meta WHERE key='invoice_seq_mob'").get().value), 3, 'العدّاد اتحرك بإعادة الإرسال');
});

await test('عدّاد الكمبيوتر ما بيتأثرش بأرقام الموبايل', () => {
  const next = db.allocateNextInvoiceNumber();
  assert.match(next, /^INV-\d{6}-\d{4}$/, 'رقم الكمبيوتر طالع بصيغة تانية: ' + next);
  assert.equal(Number(next.split('-').pop()), 2, 'عدّاد الكمبيوتر اتحرك بأرقام الموبايل: ' + next);
});

await test('فاتورة MOB مخزَّنة بأعلى رقم ما بترفعش عدّاد الكمبيوتر', () => {
  database.prepare(`INSERT INTO invoices (id,number,customer_id,customer_name,items_json,subtotal,discount,total,notes,date,created_at,updated_at)
    VALUES ('imob','MOB-261211-0099','c1','مزارع تجريبي','[]',0,0,0,'','2026-12-11','2026-12-11T00:00:00.000Z','2026-12-11T00:00:00.000Z')`).run();
  const next = db.allocateNextInvoiceNumber();
  assert.equal(Number(next.split('-').pop()), 2, 'رقم MOB رفع عدّاد الكمبيوتر إلى ' + next);
});

finish('ترقيم الفواتير');
