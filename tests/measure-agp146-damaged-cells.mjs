/**
 * AGP-146 (PC-028 · R-024) — «أخطاء تحميل صامتة ترجع ثم يمسحها الحفظ التالي».
 *
 * القياس: لكل خلية JSON في القاعدة — بنكتب صفاً سليماً، بنخرّب الخلية نصاً مقطوعاً، بنقرا
 * `loadAllData()`، وبنحفظ اللي اتقرا (`saveAllData(loaded)` زي ما الشاشة بتعمل)، وبعدين بنقرا
 * الخلية الخام تاني: النص التالف فضل زي ما هو، ولا اتمسح وكتب فوقه قيمة فاضية؟
 */
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'agp146-cells' });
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
  { table: 'invoices', column: 'items_json', id: 'i1' },
  { table: 'stock_receipts', column: 'items_json', id: 'sr1' },
  { table: 'representative_returns', column: 'items_json', id: 'rr1' },
  { table: 'opening_inventory_docs', column: 'groups_json', id: 'od1' },
  { table: 'opening_inventory_docs', column: 'items_json', id: 'od1' },
];

const results = [];
for (const cell of CELLS) {
  seed();
  const read = () => String(live().prepare(`SELECT ${cell.column} AS v FROM ${cell.table} WHERE id = ?`).get(cell.id)?.v ?? '');
  const healthy = read();
  live().prepare(`UPDATE ${cell.table} SET ${cell.column} = ? WHERE id = ?`).run(TORN, cell.id);
  db.resignDbSeal(db.initDatabase());
  const loaded = db.loadAllData();
  db.saveAllData(loaded);
  db.resignDbSeal(db.initDatabase());
  const after = read();
  results.push({
    cell: `${cell.table}.${cell.column}`,
    healthyLen: healthy.length,
    preserved: after === TORN,
    afterPreview: after.slice(0, 40),
    loadedMentionsDamage: /damaged|تالف/.test(JSON.stringify(loaded)),
  });
}
console.log(JSON.stringify(results, null, 1));
