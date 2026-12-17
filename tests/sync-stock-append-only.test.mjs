/**
 * حارس: سجل المخزون للإضافة فقط، وأي تغيير مخزون بيتسجل حركة، والمجموع يفضل مساوي للمخزَّن.
 * كسره: شيل الـtriggers، أو امنع recordStockDeltas من الكتابة في saveAllData.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();
const { db } = loadDbModule({ tag: 'sync-ledger' });
db.saveAllData(basePayload(), { replaceAll: true });
const database = db.initDatabase();

await test('UPDATE على السجل ممنوع', () => {
  assert.throws(() => database.prepare("UPDATE stock_ledger SET qty_delta = 99 WHERE product_id = 'p1'").run(), /للقراءة فقط|append-only/);
});

await test('DELETE على السجل ممنوع', () => {
  assert.throws(() => database.prepare('DELETE FROM stock_ledger').run(), /للقراءة فقط|append-only/);
});

await test('INSERT OR REPLACE ممنوع كمان (بيعمل حذف قبل الإضافة)', () => {
  const existing = database.prepare('SELECT id, product_id FROM stock_ledger LIMIT 1').get();
  assert.ok(existing, 'مفيش صف في السجل');
  assert.throws(() => database.prepare("INSERT OR REPLACE INTO stock_ledger (id,product_id,qty_delta,kind,source,at,created_at) VALUES (?,?,0,'x','y','z','z')").run(existing.id, existing.product_id), /للقراءة فقط|append-only|ممنوع/);
});

await test('بيع ٤ وحدات: حركة واحدة بالفرق، والمجموع = المخزَّن', () => {
  const before = database.prepare('SELECT COUNT(*) AS n FROM stock_ledger').get().n;
  const data = db.loadAllData();
  data.products.find((p) => p.id === 'p1').currentStock = 6;
  const res = db.saveAllData(data, {});
  assert.equal(res.success, true, 'الحفظ فشل: ' + (res.error || ''));
  assert.equal(res.stockLedgerMovements, 1, 'عدد الحركات ' + res.stockLedgerMovements);
  const after = database.prepare('SELECT COUNT(*) AS n FROM stock_ledger').get().n;
  assert.equal(after, Number(before) + 1);
  const last = database.prepare("SELECT qty_delta, kind FROM stock_ledger ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(last.qty_delta, -4);
  assert.equal(database.prepare("SELECT current_stock FROM products WHERE id='p1'").get().current_stock, 6);
  assert.equal(db.stockLedgerConsistency().ok, true);
});

await test('حفظ بلا تغيير في المخزون: مفيش حركة', () => {
  const data = db.loadAllData();
  const res = db.saveAllData(data, {});
  assert.equal(res.success, true);
  assert.equal(res.stockLedgerMovements, 0, 'الحفظ كتب حركات بلا تغيير');
});

await test('صنف جديد: حركة بكل الكمية', () => {
  const data = db.loadAllData();
  data.products.push({ id: 'p9', name: 'صنف جديد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 1, salePrice: 2, minStock: 0, currentStock: 4.5, category: 'insecticide', notes: '', createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z' });
  const res = db.saveAllData(data, {});
  assert.equal(res.success, true);
  const row = database.prepare("SELECT qty_delta, kind FROM stock_ledger WHERE product_id='p9'").get();
  assert.equal(row.qty_delta, 4.5);
  assert.equal(row.kind, 'product_created');
  assert.equal(db.stockLedgerConsistency().ok, true);
});

finish('سجل المخزون للإضافة فقط');
