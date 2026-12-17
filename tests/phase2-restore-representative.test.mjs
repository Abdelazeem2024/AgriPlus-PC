/**
 * المرحلة 2 — ص9ب: سطر حذف المندوب كامل، وإعادة المندوب منه على سياق التطبيق.
 *
 * الهوية: الحذف المسموح بيكتب كل ما كان للسجل في لحظته (الاسم والمعرّف والهاتف والمنطقة وعهدته)،
 * والإعادة بترجّع الصف بمعرّفه من السطر ده وتكتب سطرها، وما بتكتبش رصيداً ولا طبقة ولا كمية:
 * عهدة المندوب ترجع من سطر مستند أول المدة اللي بيلاقي صاحبه — مرة واحدة، لا مضاعفة.
 * ومعرّف ملهوش سطر حذف يُرفض، والإعادة التانية تُرفض.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadDbModule } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const rep = { id: 'rep1', name: 'مندوب أول', phone: '0111', company: 'شركة', region: 'مركز', notes: '', createdAt: DAY, updatedAt: DAY };
const product = { id: 'p1', name: 'مبيد حشري', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const openingDoc = (repId) => ({
  id: 'o1', docNumber: 'OPEN-1', openingDate: DAY, notes: '', status: 'approved', createdAt: DAY, updatedAt: DAY,
  items: [{ id: 'oi1', productId: 'p1', productName: 'مبيد حشري', quantity: 10, unitCost: 100, total: 1000, representativeId: repId }]
});
const shop = (reps, docs, auditLogs) => ({
  customers: [], representatives: reps, products: [product], invoices: [], collections: [], returns: [],
  stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [], inventoryLayers: [],
  openingInventoryDocs: docs, openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' },
  auditLogs: auditLogs || [], trialStart: DAY
});

console.log('\n=== ص9ب: سطر حذف المندوب وإعادة إنشائه ===\n');

await test('ص9ب.1 حذف مندوب مسموح: السطر يحمل الاسم والمعرّف والهاتف والمنطقة والعهدة صراحةً', async () => {
  const h = await mountAppProvider({ initialData: shop([rep], [], []) });
  await h.ctx().deleteRepresentative('rep1');
  await h.settle(80);
  const payload = h.saveCalls[h.saveCalls.length - 1] || {};
  const line = (payload.auditLogs || [])[0] || {};
  const details = String(line.details || '');
  assert.equal(line.action, 'delete');
  assert.equal(line.entity, 'representative');
  assert.ok(details.includes('مندوب أول'), 'بلا اسم: ' + details);
  assert.ok(details.includes('rep1'), 'بلا معرّف: ' + details);
  assert.ok(details.includes('0111'), 'بلا هاتف: ' + details);
  assert.ok(details.includes('مركز'), 'بلا منطقة: ' + details);
  assert.match(details, /عهدة أول المدة عند الحذف:\s*لا شيء \(0 وحدة بقيمة 0\.00\)/, 'العهدة مش مكتوبة صراحةً: ' + details);
});

// ── على قاعدة حقيقية: مندوب محذوف، مستند أول المدة بيشير لمعرّفه، ثم الإعادة ──
const { db } = loadDbModule({ tag: 'p9b-app' });
const database = db.initDatabase();
const deleteLine = {
  id: 'ad1', action: 'delete', entity: 'representative', entityId: 'rep1',
  details: 'الاسم: مندوب أول | معرّف المندوب: rep1 | الهاتف: 0111 | المنطقة: مركز | عهدة أول المدة عند الحذف: 10 وحدة بقيمة 1000.00',
  timestamp: DAY + 'T10:00:00.000Z'
};
db.saveAllData(shop([], [openingDoc('rep1')], [deleteLine]), { replaceAll: true });
const loaded = db.loadAllData();
const docJsonBefore = database.prepare("SELECT items_json FROM opening_inventory_docs WHERE id='o1'").get().items_json;
const layersBefore = Number(database.prepare('SELECT COUNT(*) AS n FROM inventory_layers').get().n);
const stockBefore = Number(database.prepare("SELECT current_stock FROM products WHERE id='p1'").get().current_stock);

const mountReal = async () => mountAppProvider({
  initialData: loaded,
  dbSave: async (payload, options) => db.saveAllData(payload, options && typeof options === 'object' ? options : {})
});

let restored;
await test('ص9ب.2 الإعادة ترجّع الصف بمعرّفه واسمه وهاتفه ومنطقته على القاعدة', async () => {
  const h = await mountReal();
  restored = await h.ctx().restoreRepresentative('rep1');
  await h.settle(120);
  assert.equal(restored, true, 'الإعادة اترفضت');
  const row = database.prepare('SELECT * FROM representatives WHERE id = ?').get('rep1');
  assert.ok(row, 'الصف مش في القاعدة');
  assert.equal(row.name, 'مندوب أول');
  assert.equal(row.phone, '0111');
  assert.equal(row.region, 'مركز');
});

await test('ص9ب.3 لا مضاعفة: قيمة العهدة 1000 مش 2000، وطبقة واحدة زي ما كانت، والمخزون 10', async () => {
  const docJsonAfter = database.prepare("SELECT items_json FROM opening_inventory_docs WHERE id='o1'").get().items_json;
  assert.equal(docJsonAfter, docJsonBefore, 'سطر مستند أول المدة اتغيّر — القيمة اتضاعفت أو اتحركت');
  const layersAfter = Number(database.prepare('SELECT COUNT(*) AS n FROM inventory_layers').get().n);
  assert.equal(layersAfter, layersBefore, 'اتكتبت طبقة مخزون بالإعادة');
  const stockAfter = Number(database.prepare("SELECT current_stock FROM products WHERE id='p1'").get().current_stock);
  assert.equal(stockAfter, stockBefore, 'المخزون اتغيّر بالإعادة');
  const items = JSON.parse(docJsonAfter);
  assert.equal(items[0].total, 1000, 'قيمة السطر بقت ' + items[0].total);
});

await test('ص9ب.4 سطر تدقيق للإعادة: بيسّمّي المندوب وسطر الحذف اللي اتعاد منه', async () => {
  const line = database.prepare("SELECT * FROM audit_logs WHERE action = 'restore' AND entity = 'representative'").get();
  assert.ok(line, 'مفيش سطر تدقيق للإعادة');
  assert.equal(line.entity_id, 'rep1');
  assert.match(String(line.details), /ad1/);
  assert.match(String(line.details), /مندوب أول/);
});

await test('ص9ب.5 الإعادة التانية مرفوضة، ومفيش سطر تدقيق زايد', async () => {
  // الشاشة تُفتح من جديد على القاعدة بعد الإعادة — الصف موجود، فالإعادة التانية مرفوضة
  const h = await mountAppProvider({ initialData: db.loadAllData(), dbSave: async (payload, options) => db.saveAllData(payload, options && typeof options === 'object' ? options : {}) });
  const auditBefore = Number(database.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n);
  const again = await h.ctx().restoreRepresentative('rep1');
  await h.settle(80);
  assert.equal(again, false, 'الإعادة التانية عدّت');
  assert.equal(Number(database.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n), auditBefore, 'اتكتب سطر لإعادة ما حصلتش');
});

await test('ص9ب.6 معرّف ملهوش سطر حذف: مرفوض ولا صف جديد', async () => {
  const h = await mountReal();
  const res = await h.ctx().restoreRepresentative('ghost-9');
  await h.settle(80);
  assert.equal(res, false, 'الإصلاح اخترع مندوباً');
  assert.equal(database.prepare('SELECT id FROM representatives WHERE id = ?').get('ghost-9'), undefined);
});

await test('ص9ب.7 مندوب بلا بضاعة أول المدة يرجع وهو مش حامل حاجة', async () => {
  const rep2 = { ...rep, id: 'rep2', name: 'مندوب تاني' };
  const line2 = { id: 'ad2', action: 'delete', entity: 'representative', entityId: 'rep2',
    details: 'الاسم: مندوب تاني | معرّف المندوب: rep2 | الهاتف: 0222 | المنطقة: غرب | عهدة أول المدة عند الحذف: لا شيء (0 وحدة بقيمة 0.00)',
    timestamp: DAY + 'T11:00:00.000Z' };
  const h = await mountAppProvider({
    initialData: { ...shop([], [], [line2]), products: [product] },
    dbSave: async (payload, options) => db.saveAllData(payload, options && typeof options === 'object' ? options : {})
  });
  const ok = await h.ctx().restoreRepresentative('rep2');
  await h.settle(120);
  assert.equal(ok, true, 'إعادة مندوب بلا عهدة اترفضت');
  assert.equal(h.ctx().data.representatives.find(r => r.id === 'rep2')?.name, 'مندوب تاني');
  assert.equal(Number(database.prepare('SELECT COUNT(*) AS n FROM inventory_layers').get().n), layersBefore, 'الإعادة كتبت طبقة');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
