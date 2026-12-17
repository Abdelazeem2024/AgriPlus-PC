/**
 * المرحلة 2 — د3 (حدّ الكتابة): لا كسر قرش يُخزَّن، والتقريب مرة واحدة لكل صف.
 *
 * القاعدة (قرار المالك): التقريب يقع عند حدّ التخزين، لكل صف، مرة واحدة؛ والرصيد مجموع الصفوف
 * المقرَّبة. الفحص النهائي على القاعدة نفسها: لا عمود فلوس فيه أكثر من قرشين، بعد كل مسارات الكتابة.
 */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const MONEY = /(price|amount|total|cost|discount|balance|value)/i;

function open(db) {
  const dbPath = db.getDbPath();
  const d = new DatabaseSync(dbPath);
  return { d, close: () => d.close() };
}

/** يمسح كل الأعمدة النقدية في كل الجداول ويردّ ما فيه أكثر من قرشين */
function subPiasterCells(d) {
  const out = [];
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
  for (const t of tables) {
    if (/^(sqlite_|meta$|settings$|license$)/.test(t)) continue;
    for (const col of d.prepare('PRAGMA table_info(' + t + ')').all().map((r) => r.name)) {
      if (/_json$/i.test(col) || !MONEY.test(col)) continue;
      // المعدَّلات (سعر الوحدة وتكلفتها) تُخزَّن بأربع خانات، والمبالغ بقرشين — قرار المالك 10 ديسمبر.
      const isRate = /(unit_price|unit_cost|purchase_price|sale_price|cost_at_sale)/i.test(col);
      const scale = isRate ? 10000 : 100;
      for (const row of d.prepare(`SELECT ${col} AS v FROM ${t} WHERE ${col} IS NOT NULL`).all()) {
        const v = Number(row.v);
        if (!Number.isFinite(v)) continue;
        if (Math.abs(v * scale - Math.round(v * scale)) > 1e-6) out.push(`${t}.${col} = ${row.v}`);
      }
    }
  }
  return out;
}

console.log('\n=== د3: حدّ الكتابة — لا كسر قرش مخزَّن ===\n');

await test('د3أ) رصيد افتتاحي 1.005 يُخزَّن 1.01 (تقريب مرة واحدة)', async () => {
  const { db } = loadDbModule({ tag: 'd3-round-a' });
  const payload = basePayload({
    customers: [{ ...basePayload().customers[0], openingBalance: 1.005 }],
    invoices: [], collections: [], returns: []
  });
  assert.equal(db.saveAllData(payload, { replaceAll: true }).success, true);
  const h = open(db);
  const v = h.d.prepare("SELECT opening_balance AS v FROM customers WHERE id = 'c1'").get().v;
  h.close();
  assert.equal(v, 1.01, 'المخزَّن ' + v);
});

await test('د3ب) مرتجع بإجماليه وسطره 0.145: الاثنان يُقرَّبان ولا يبقى كسر قرش', async () => {
  const { db } = loadDbModule({ tag: 'd3-round-b' });
  const payload = basePayload({
    returns: [{
      id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 0.145, total: 0.145, costAtSale: 0.1 }],
      total: 0.145, totalCost: 0.1, refundAmount: 0.145, date: DAY, notes: '', createdAt: DAY
    }]
  });
  assert.equal(db.saveAllData(payload, { replaceAll: true }).success, true);
  const h = open(db);
  const row = h.d.prepare("SELECT total, refund_amount FROM returns WHERE id = 'ret1'").get();
  const items = JSON.parse(h.d.prepare("SELECT items_json AS j FROM returns WHERE id = 'ret1'").get().j);
  h.close();
  assert.equal(row.total, 0.15, 'إجمالي المرتجع ' + row.total);
  assert.equal(row.refund_amount, 0.15, 'المسترد ' + row.refund_amount);
  assert.equal(items[0].total, 0.15, 'سطر المرتجع ' + items[0].total);
  // سعر الوحدة معدَّل لا مبلغ: يُقرَّب إلى أربع خانات (0.145) ويُحسب المبلغ منه.
  assert.equal(items[0].unitPrice, 0.145, 'سعر السطر ' + items[0].unitPrice);
});

await test('د3ج) خمسة مسارات كتابة ثم مسح القاعدة: صفر خلية تحت القرش', async () => {
  const { db } = loadDbModule({ tag: 'd3-round-c' });
  const p0 = basePayload();
  const payload = basePayload({
    customers: [{ ...p0.customers[0], openingBalance: 10.005 }],
    products: [{ ...p0.products[0], purchasePrice: 60.004, salePrice: 100.995 }],
    invoices: [{ ...p0.invoices[0], total: 300.005, subtotal: 300.005, items: [{ ...p0.invoices[0].items[0], unitPrice: 150.0025, total: 300.005 }] }],
    collections: [{ ...p0.collections[0], amount: 100.004 }],
    returns: [{ id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 0.145, total: 0.145 }], total: 0.145, totalCost: 0.1, refundAmount: 0.145, date: DAY, notes: '', createdAt: DAY }],
    payments: [{ id: 'pay1', representativeId: 'rep1', representativeName: 'مندوب', amount: 50.005, date: DAY, notes: '', createdAt: DAY }],
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 1, unitCost: 100.0049, receiptId: 'r1', date: DAY, seq: 1, createdAt: DAY }]
  });
  const res = db.saveAllData(payload, { replaceAll: true });
  assert.equal(res.success, true, 'الحفظ رُفض: ' + JSON.stringify(res.error || res.refusals || {}));
  const h = open(db);
  const bad = subPiasterCells(h.d);
  h.close();
  assert.deepEqual(bad, [], 'خلايا تحت القرش: ' + JSON.stringify(bad));
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
