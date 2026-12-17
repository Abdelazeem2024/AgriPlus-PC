/**
 * حارس التصميم الأساسي: السيرفر ما بيكتبش في جداول الشغل.
 * لو السيرفر كتب فاتورة مباشرة في `invoices`، أول حفظ من الكمبيوتر (اللي بيستبدل الجداول من
 * ذاكرة الواجهة) هيمسحها. الحارس ده بيقيس الجداول قبل وبعد استلام العمليات.
 * كسره: خلّي enqueueOps تعمل INSERT في invoices أو UPDATE في products.current_stock.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, startServer, pair, post, op, invoicePayload, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-nowrite' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();
const { server, url } = await startServer(db);
const session = await pair(server, database);

const BUSINESS = ['customers', 'products', 'invoices', 'collections', 'returns', 'stock_receipts',
  'representative_returns', 'payments', 'stock_movements', 'inventory_layers', 'audit_logs', 'settings'];
const snapshot = () => Object.fromEntries(BUSINESS.map((t) => [t, JSON.stringify(database.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all())]));

await test('استلام ٤ عمليات ما بيغيّرش أي جدول شغل', async () => {
  const before = snapshot();
  const ledgerBefore = database.prepare('SELECT COUNT(*) AS n FROM stock_ledger').get().n;
  const ops = [
    op('invoice.create', 1, invoicePayload()),
    op('collection.create', 2, { customerId: 'c1', amount: 40 }),
    op('return.create', 3, { customerId: 'c1', items: [{ productId: 'p1', quantity: 1, unitPrice: 150 }], refundAmount: 0 }),
    op('product.update', 4, { productId: 'p1', fields: { salePrice: 175 }, baseUpdatedAt: '2026-11-02T09:15:00.000Z' })
  ];
  const res = await post(url + '/v1/ops', token(), { ops });
  const body = await res.json();
  assert.equal(body.accepted.length, 4, 'عمليات مرفوضة: ' + JSON.stringify(body.rejected));
  const after = snapshot();
  for (const t of BUSINESS) assert.equal(after[t], before[t], 'جدول الشغل اتغيّر: ' + t);
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM stock_ledger').get().n, ledgerBefore, 'سجل المخزون اتكتب من السيرفر');
  assert.equal(Number(database.prepare('SELECT COUNT(*) AS n FROM sync_ops').get().n), 4, 'الطابور مفيهوش العمليات');
});

function token() { return session.token; }

await test('القراءات بتقرأ المخزَّن، مش العمليات المعلّقة', async () => {
  const res = await fetch(url + '/v1/catalog', { headers: { authorization: 'Bearer ' + session.token } });
  const body = await res.json();
  const p1 = body.products.find((p) => p.id === 'p1');
  assert.equal(p1.currentStock, 10, 'الكتالوج بيوري مخزون مش مخزَّن');
  assert.equal(p1.salePrice, 150, 'سعر معلّق ظهر في الكتالوج قبل التطبيق');
});

await test('الـack بيفرّق بين «وصلت» و«اتطبقت»', async () => {
  const res = await fetch(url + '/v1/ack', { headers: { authorization: 'Bearer ' + session.token } });
  const body = await res.json();
  assert.equal(body.receivedSeq, 4, 'وصلت مش مسجّلة');
  assert.equal(body.appliedSeq, 0, 'appliedSeq ادّعى التطبيق قبل الحفظ');
});

finish('السيرفر ما بيكتبش شغل');
