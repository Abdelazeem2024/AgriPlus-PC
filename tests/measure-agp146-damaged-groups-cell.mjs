/**
 * قياس AGP-146 (PC-028 · R-024): خلية JSON تالفة في `opening_inventory_docs.groups_json`
 * — هل التحميل بيقول إنها تالفة، وهل الحفظ اللي بعدها بيكتب فوقها ويضيّع النص الأصلي؟
 *
 * بيعمل: صف سليم ⇒ يخرّب الخلية نصاً ⇒ `loadAllData()` ⇒ `saveAllData(loaded)` زي ما الشاشة بتعمل
 * ⇒ يقرا الخلية الخام تاني ويقارنها بالنص التالف.
 */
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'agp146' });
const live = () => db.liveDatabase();
const rawCell = () => String(live().prepare("SELECT groups_json AS v FROM opening_inventory_docs WHERE id = 'od1'").get()?.v ?? '');

const doc = {
  id: 'od1', docNumber: 'OP-1', openingDate: '2026-12-01', createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z', approvedAt: '2026-12-01T00:00:00.000Z',
  createdBy: 'owner', approvedBy: 'owner', status: 'approved', entryMode: 'groups',
  groups: [{ id: 'g1', name: 'مجموعة أولى', lines: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }] }],
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100, total: 500, unit: 'عبوة' }],
  itemCount: 1, totalQuantity: 5, totalValuedAmount: 500, unknownCostCount: 0, notes: ''
};
const payload = basePayload();
payload.openingInventoryDocs = [doc];
db.saveAllData(payload);
db.resignDbSeal(db.initDatabase());
const healthy = rawCell();

const TORN = '{"id":"g1","name":"مجموعة أولى","lines":[{"productId":"p1","quantity":5'; // JSON مقطوع
live().prepare("UPDATE opening_inventory_docs SET groups_json = ? WHERE id = 'od1'").run(TORN);
db.resignDbSeal(db.initDatabase());

const loaded = db.loadAllData();
const loadedDoc = (loaded.openingInventoryDocs || []).find((d) => d.id === 'od1');
const reportedDamage = JSON.stringify(loaded).match(/damaged|تالف|غير مقروء/g) || [];

db.saveAllData(loaded);
db.resignDbSeal(db.initDatabase());
const afterSave = rawCell();

console.log(JSON.stringify({
  healthyLen: healthy.length,
  tornLen: TORN.length,
  loadedGroups: JSON.stringify(loadedDoc?.groups ?? null).slice(0, 60),
  damageMentionedInLoad: reportedDamage.slice(0, 4),
  cellAfterNextSave: afterSave.slice(0, 60),
  originalPreserved: afterSave === TORN,
  contentLost: afterSave !== TORN,
}, null, 1));
