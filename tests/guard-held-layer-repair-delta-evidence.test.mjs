/**
 * محتجزة ٣٠ ديسمبر — ترميم البيانات القديمة المتضررة في كل مسارات الحفظ:
 * الحفظ التفاضلي يحمل الطبقات وحدها، فأدلة الاستنتاج تُقرأ من القاعدة؛
 * وتنبيه الفتح يظهر إشعارًا لا «تعذّر حفظ آخر تعديل».
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
let checks = 0; const eq = (a, b, m) => { checks++; assert.equal(a, b, m); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const DAY = '2026-12-01';
const rep = { id: 'r1', name: 'مندوب', phone: '', address: '', region: '', notes: '', status: 'active', createdAt: DAY, updatedAt: DAY };
const receipts = [
  { id: 'R1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-01', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: DAY },
  { id: 'R2', representativeId: 'r1', representativeName: 'مندوب', date: '2026-11-20', items: [{ productId: 'p1', productName: 'p1', quantity: 5, unitCost: 200 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: DAY }
];
const healthy = [
  { id: 'L1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY },
  { id: 'L2', productId: 'p1', quantity: 5, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY }
];
const damaged = [
  { id: 'L1', productId: 'undefined', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-11-01', seq: 1, createdAt: DAY },
  { id: 'L2', productId: 'p1', quantity: 4, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY },
  { id: 'L2', quantity: 1, unitCost: 200, receiptId: 'R2', date: '2026-11-20', seq: 2, createdAt: DAY }
];
const payload = (layers) => basePayload({ representatives: [rep], stockReceipts: receipts, inventoryLayers: layers,
  products: [{ id: 'p1', name: 'p1', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
  invoices: [], collections: [], stockMovements: [] });

const { db } = loadArchiveModule({ tag: 'guard-held-layer-delta' });
ok(db.saveAllData(payload(healthy), { destructiveConfirmed: true }).success, 'حفظ سليم أولي');
const r = db.saveDeltaData({ __delta: { tables: { inventoryLayers: { upsert: damaged, deleteIds: [] } } } }, { destructiveConfirmed: true });
ok(r.success, 'حفظ تفاضلي متضرر نجح ' + JSON.stringify(r).slice(0, 200));
ok((r.warnings || []).some((w) => w.includes('ترميم')), 'تحذير ترميم تفاضلي');
ok(!(r.warnings || []).some((w) => w.includes('بلا صنف قابل للاستنتاج')), 'لا يتيمة بلا دليل والدليل في القاعدة');
const ls = db.liveDatabase().prepare('SELECT id, product_id, quantity, unit_cost, cost_unknown FROM inventory_layers ORDER BY id').all();
eq(JSON.stringify(ls.map((l) => [l.id, l.product_id, l.quantity, l.cost_unknown])),
  JSON.stringify([['L1', 'p1', 5, null], ['L2', 'p1', 5, null]]), 'يتيمة التفاضلي رجع صنفها والمكررة اتدمجت');
eq(ls.reduce((a, l) => a + l.quantity * l.unit_cost, 0), 1500, 'القيمة 1500 محفوظة');

const ctx = fs.readFileSync('src/store/AppContext.tsx', 'utf8');
ok(/layerNotice\) setSaveNotice/.test(ctx), 'تنبيه الفتح في قناة الإشعارات');
ok(!/layerNotice\) setSaveError/.test(ctx), 'لا يظهر كفشل حفظ');
console.log(`guard-held-layer-repair-delta-evidence: ${checks} checks passed`);
process.exit(0);
