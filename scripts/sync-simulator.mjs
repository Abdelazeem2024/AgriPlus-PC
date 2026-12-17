#!/usr/bin/env node
/**
 * عميل محاكي للموبايل — بيعمل بالظبط اللي التطبيق هيعمله، بدون أي واجهة.
 *
 *   node scripts/sync-simulator.mjs --url http://192.168.1.5:47821 --code 7KQ4-2M9X
 *   node scripts/sync-simulator.mjs --selftest        # بيقلع قاعدة وسيرفر مؤقتين ويجرب لوحده
 *
 * الخطوات: يربط ← يقرأ ← يبعت فاتورة ← يعيد نفس الفاتورة (لازم تترفض كتكرار) ←
 *          يجهّز ٣ عمليات وهو «مش متوصل» ← يبعتها بالترتيب ← يقرأ الـack.
 */
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const argOf = (name, fallback = '') => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const selftest = args.includes('--selftest');
const log = (msg) => console.log(msg);
let failures = 0;
const check = (ok, label, detail = '') => {
  log((ok ? '  ✓ ' : '  ✗ ') + label + (detail ? ' — ' + detail : ''));
  if (!ok) failures++;
};

async function call(url, path, { method = 'GET', token, body } = {}) {
  const res = await fetch(url + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, body: json };
}

async function run(baseUrl, code, opts = {}) {
  log('\n== ١) الربط ==');
  const pair = await call(baseUrl, '/v1/pair', { method: 'POST', body: { code, deviceName: 'محاكي الموبايل' } });
  check(pair.status === 200 && pair.body.ok, 'الربط بكود صحيح', 'status=' + pair.status);
  if (pair.status !== 200) return;
  const token = pair.body.token;
  check(typeof token === 'string' && token.length >= 64, 'استلم رمز جهاز دائم');

  log('\n== ٢) القراءة ==');
  const catalog = await call(baseUrl, '/v1/catalog', { token });
  check(catalog.status === 200 && Array.isArray(catalog.body.products), 'قراءة الأصناف', 'عدد: ' + (catalog.body.products || []).length);
  const customers = await call(baseUrl, '/v1/customers', { token });
  check(customers.status === 200 && customers.body.customers.length > 0, 'قراءة العملاء');
  const balances = await call(baseUrl, '/v1/balances', { token });
  check(balances.status === 200 && Array.isArray(balances.body.balances), 'قراءة الأرصدة');
  const noToken = await call(baseUrl, '/v1/catalog', {});
  check(noToken.status === 401, 'طلب بلا رمز اترفض', 'reason=' + noToken.body.reason);

  const product = (catalog.body.products || [])[0];
  const customer = (customers.body.customers || [])[0];
  if (!product || !customer) { check(false, 'مفيش صنف أو عميل في القاعدة'); return; }

  log('\n== ٣) فاتورة بيع ==');
  const invoiceId = randomUUID();
  const invoiceOp = {
    id: invoiceId,
    seq: 1,
    kind: 'invoice.create',
    at: new Date().toISOString(),
    payload: {
      customerId: customer.id,
      items: [{ productId: product.id, quantity: 2, unitPrice: Number(product.salePrice) || 0 }],
      discount: 0,
      paidAmount: 0,
      notes: 'من المحاكي'
    }
  };
  const first = await call(baseUrl, '/v1/ops', { method: 'POST', token, body: { ops: [invoiceOp] } });
  check(first.status === 200 && first.body.accepted.length === 1, 'الفاتورة اتقبلت', 'رقم: ' + (first.body.accepted?.[0]?.invoiceNumber || '—'));
  const invoiceNumber = first.body.accepted?.[0]?.invoiceNumber || '';
  check(/^MOB-\d{6}-\d{4}$/.test(invoiceNumber), 'رقم الفاتورة ببادئة MOB', invoiceNumber);

  log('\n== ٤) إعادة نفس الفاتورة ==');
  const again = await call(baseUrl, '/v1/ops', { method: 'POST', token, body: { ops: [invoiceOp] } });
  check(again.status === 200 && again.body.duplicates.length === 1 && again.body.accepted.length === 0, 'اترفضت كتكرار', 'duplicates=' + JSON.stringify(again.body.duplicates));

  log('\n== ٥) ٣ عمليات والمobile «مش متوصل» ==');
  const queue = [
    { id: randomUUID(), seq: 2, kind: 'collection.create', at: new Date().toISOString(), payload: { customerId: customer.id, amount: 25, notes: 'دفعة أولى' } },
    { id: randomUUID(), seq: 3, kind: 'collection.create', at: new Date().toISOString(), payload: { customerId: customer.id, amount: 30, notes: 'دفعة تانية' } },
    { id: randomUUID(), seq: 4, kind: 'invoice.create', at: new Date().toISOString(), payload: { customerId: customer.id, items: [{ productId: product.id, quantity: 1, unitPrice: Number(product.salePrice) || 0 }], discount: 0, paidAmount: 0, notes: 'فاتورة أوفلاين' } }
  ];
  log('  … اتحفظوا محلياً (ما اتبعتوش)');
  // إعادة الاتصال: بيتبعتوا بالترتيب، واحد واحد زي ما التطبيق بيعمل
  const sent = [];
  for (const op of queue) {
    const res = await call(baseUrl, '/v1/ops', { method: 'POST', token, body: { ops: [op] } });
    sent.push(res.body.accepted?.length === 1 ? 'ok' : 'fail');
    check(res.status === 200 && res.body.accepted.length === 1, 'العملية seq=' + op.seq + ' اتبعتت واتقبلت', JSON.stringify(res.body.rejected || []));
  }
  check(sent.every((s) => s === 'ok'), 'الترتيب اتحفظ: ٢ ← ٣ ← ٤');

  log('\n== ٦) الـack ==');
  const ack = await call(baseUrl, '/v1/ack', { token });
  check(ack.status === 200 && ack.body.receivedSeq === 4, 'الكمبيوتر وصل لغاية ٤', 'receivedSeq=' + ack.body.receivedSeq + ' appliedSeq=' + ack.body.appliedSeq);
  if (opts.expectApplied) {
    check(ack.body.appliedSeq === 4, 'الواجهة طبّقت وحفظت', 'appliedSeq=' + ack.body.appliedSeq);
  } else {
    log('  (appliedSeq=' + ack.body.appliedSeq + ' — التطبيق على الكمبيوتر هو اللي بيطبّق؛ السيرفر ما بيكتبش شغل)');
  }

  log('\nالنتيجة: ' + (failures === 0 ? 'كله تمام' : failures + ' فشل'));
  return failures;
}

if (selftest) {
  const { loadDbModule, basePayload, store, startServer } = await import('../tests/helpers/sync-harness.mjs');
  const { db } = loadDbModule({ tag: 'simulator' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const database = db.initDatabase();
  const { server, url } = await startServer(db);
  const { code } = store.createPairCode(database);
  log('سيرفر مؤقت على ' + url + ' — كود الربط ' + code);
  const fails = await run(url, code, { expectApplied: false });
  await server.stop();
  process.exit(fails ? 1 : 0);
} else {
  const url = argOf('--url');
  const code = argOf('--code');
  if (!url || !code) {
    console.error('محتاج --url و--code (أو --selftest)');
    process.exit(2);
  }
  const fails = await run(url.replace(/\/+$/, ''), code, { expectApplied: args.includes('--expect-applied') });
  process.exit(fails ? 1 : 0);
}
