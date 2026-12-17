/**
 * AGP-146 (PC-028 · R-024) — «أخطاء تحميل صامتة ترجع ثم يمسحها الحفظ التالي».
 *
 * المقاس على البناء المسلَّم `04a47638` وعلى الشجرة: لكل خلية JSON (بنود الفواتير · بنود الاستلام ·
 * بنود مرتجع المندوب · مجموعات وبنود أول المدة) بنكتب صفاً سليمًا، بنخرّب الخلية نصاً مقطوعاً،
 * بنقرا `loadAllData()`، وبنحفظ اللي اتقرا (`saveAllData(loaded)` زي ما الشاشة بتعمل)، وبعدين
 * بنقرا الخلية الخام تاني. المقيس:
 *  ١) النص التالف **ما بيتمسحش** — الحفظ اللي بعده ما بيكتبش فوقه قيمة فاضية.
 *  ٢) الصف بيتعلّم `dataDamaged` والتحميل بيسجّل الخلية في `damagedJsonCells` — يعني التلف مش صامت.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'agp146-guard' });
const live = () => db.liveDatabase();
const now = new Date().toISOString();
const date = now.slice(0, 10);
const TORN = '{"id":"x","items":[{"productId":"p1","quantity":5';

const seed = () => {
  const payload = basePayload();
  payload.invoices = [{
    id: 'i1', number: 'INV-261201-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
    subtotal: 300, discount: 0, total: 300, notes: '', date, createdAt: now, updatedAt: now
  }];
  payload.stockReceipts = [{
    id: 'sr1', representativeId: 'r1', representativeName: 'مندوب', supplierName: 'مورد', date,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100, total: 500, unit: 'عبوة' }],
    totalValue: 500, paidAmount: 0, notes: '', paymentMethod: 'cash', createdAt: now
  }];
  payload.representativeReturns = [{
    id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', date,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100, unit: 'عبوة' }],
    totalValue: 100, paidAmount: 0, notes: '', type: 'cash', createdAt: now
  }];
  payload.openingInventoryDocs = [{
    id: 'od1', docNumber: 'OP-1', openingDate: date, createdAt: now, updatedAt: now, approvedAt: now,
    createdBy: 'owner', approvedBy: 'owner', status: 'approved', entryMode: 'groups',
    groups: [{ id: 'g1', name: 'مجموعة', lines: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }] }],
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100, total: 500, unit: 'عبوة' }],
    itemCount: 1, totalQuantity: 5, totalValuedAmount: 500, unknownCostCount: 0, notes: ''
  }];
  db.saveAllData(payload);
  db.resignDbSeal(db.initDatabase());
};

const CELLS = [
  { key: 'invoices', table: 'invoices', column: 'items_json', id: 'i1', list: 'invoices' },
  { key: 'stockReceipts', table: 'stock_receipts', column: 'items_json', id: 'sr1', list: 'stockReceipts' },
  { key: 'representativeReturns', table: 'representative_returns', column: 'items_json', id: 'rr1', list: 'representativeReturns' },
  { key: 'openingGroups', table: 'opening_inventory_docs', column: 'groups_json', id: 'od1', list: 'openingInventoryDocs' },
  { key: 'openingItems', table: 'opening_inventory_docs', column: 'items_json', id: 'od1', list: 'openingInventoryDocs' },
];

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

for (const cell of CELLS) {
  test(`${cell.table}.${cell.column}: النص التالف بيفضل بعد الحفظ اللي بعده`, () => {
    seed();
    const read = () => String(live().prepare(`SELECT ${cell.column} AS v FROM ${cell.table} WHERE id = ?`).get(cell.id)?.v ?? '');
    assert.ok(read().length > 0, 'التجهيز ما كتبش الخلية');
    live().prepare(`UPDATE ${cell.table} SET ${cell.column} = ? WHERE id = ?`).run(TORN, cell.id);
    db.resignDbSeal(db.initDatabase());
    const loaded = db.loadAllData();
    db.saveAllData(loaded);
    db.resignDbSeal(db.initDatabase());
    assert.equal(read(), TORN, 'الحفظ اللي بعد التلف كتب فوق الخلية — النص التالف اتمسح');
  });
}

test('التلف مش صامت: الصف بيتعلّم والتحميل بيسجّل الخلية التالفة', () => {
  seed();
  live().prepare("UPDATE invoices SET items_json = ? WHERE id = 'i1'").run(TORN);
  db.resignDbSeal(db.initDatabase());
  const loaded = db.loadAllData();
  const inv = (loaded.invoices || []).find((r) => r.id === 'i1');
  assert.equal(inv && inv.dataDamaged, true, 'الفاتورة التالفة ما اتعلّمتش dataDamaged');
  const flagged = Array.isArray(loaded.damagedJsonCells) ? loaded.damagedJsonCells : [];
  assert.ok(flagged.some((c) => c && c.table === 'invoices' && String(c.id) === 'i1'), 'الخلية التالفة مش في damagedJsonCells');
});

test('التلف مش صامت في بنود الاستلام والمرتجع كمان', () => {
  seed();
  live().prepare("UPDATE stock_receipts SET items_json = ? WHERE id = 'sr1'").run(TORN);
  live().prepare("UPDATE representative_returns SET items_json = ? WHERE id = 'rr1'").run(TORN);
  db.resignDbSeal(db.initDatabase());
  const loaded = db.loadAllData();
  const sr = (loaded.stockReceipts || []).find((r) => r.id === 'sr1');
  const rr = (loaded.representativeReturns || []).find((r) => r.id === 'rr1');
  assert.equal(sr && sr.dataDamaged, true, 'استلام ببنود تالفة ما اتعلّمش');
  assert.equal(rr && rr.dataDamaged, true, 'مرتجع ببنود تالفة ما اتعلّمش');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
