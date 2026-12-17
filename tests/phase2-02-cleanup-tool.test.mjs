/**
 * المرحلة 2 — البند 2: أداة تنضيف صريحة لبقايا صنف محذوف.
 *
 * العقد: دالة مُصدَّرة في electron/db.cjs، تُنادى بكائن أو (productId, {dryRun})، وتُرجع الصفوف
 * التي ستُحذف بعددها. التجربة الجافة تُسمّي L1,L2,m1,m2,m3 ولا تحذف. التشغيل الحقيقي يحذفها وحدها
 * ويكتب سطر تدقيق واحداً يحمل العددين. الثانية لا تفعل شيئاً. الطبقة التي يشير إليها إذن توريد
 * قائم تُترك. والصنف الحيّ لا تُمسّ صفوفه.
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
const LAYERS = [
  { id: 'L1', productId: 'p1', quantity: 6, unitCost: 100, receiptId: 'r1', date: DAY, seq: 1, createdAt: DAY },
  { id: 'L2', productId: 'p1', quantity: 4, unitCost: 120, receiptId: 'r2', date: DAY, seq: 2, createdAt: DAY }
];
const MOVES = [
  { id: 'm1', productId: 'p1', productName: 'مبيد حشري', type: 'in', quantity: 6, reference: 'r1', date: DAY, notes: '' },
  { id: 'm2', productId: 'p1', productName: 'مبيد حشري', type: 'in', quantity: 4, reference: 'r2', date: DAY, notes: '' },
  { id: 'm3', productId: 'p1', productName: 'مبيد حشري', type: 'out', quantity: 1, reference: 'i1', date: DAY, notes: '' }
];

/** قاعدة فيها صنف محذوف وبقاياه: طبقتان وثلاث حركات. */
function seedOrphan({ extraReceipt = null, keepProduct = false } = {}) {
  const { db } = loadDbModule({ tag: 'p2-02-' + Math.random().toString(36).slice(2, 8) });
  const products = keepProduct ? basePayload().products : [];
  const payload = basePayload({
    products,
    inventoryLayers: LAYERS,
    stockMovements: MOVES,
    stockReceipts: extraReceipt ? [extraReceipt] : [],
    collections: [], invoices: [], returns: [], representativeReturns: []
  });
  assert.equal(db.saveAllData(payload, { replaceAll: true }).success, true, 'تهيئة القاعدة فشلت');
  // قراءة من الملف نفسه: ما في الدفاتر فعلاً، لا ما في الذاكرة
  const dbPath = db.getDbPath();
  const ro = {
    prepare: (sql) => ({
      all: (...args) => { const d = new DatabaseSync(dbPath); try { return d.prepare(sql).all(...args); } finally { d.close(); } },
      get: (...args) => { const d = new DatabaseSync(dbPath); try { return d.prepare(sql).get(...args); } finally { d.close(); } }
    })
  };
  return { db, ro };
}

function rowsOf(ro, table, productId) {
  const out = ro.prepare(`SELECT id FROM ${table} WHERE product_id = ?`).all(productId);
  return out.map((r) => r.id).sort();
}

console.log('\n=== البند 2: أداة تنضيف بقايا صنف محذوف ===\n');

await test('2أ) اسم الدالة يحمل أحد الألفاظ المطلوبة وتقبل الصيغتين', async () => {
  const { db, ro } = seedOrphan();
  assert.equal(typeof db.cleanOrphanProductRows, 'function', 'لا دالة تنظيف مُصدَّرة');
  assert.match('cleanOrphanProductRows', /clean|orphan|purge|sweep|residue|leftover|stale/);
  const a = db.cleanOrphanProductRows({ productId: 'p1', dryRun: true });
  const b = db.cleanOrphanProductRows('p1', { dryRun: true });
  assert.deepEqual(a.rows, b.rows, 'الصيغتان لا تعطيان نفس الصفوف');
});

await test('2ب) تجربة جافة تُسمّي L1,L2,m1,m2,m3 ولا تحذف شيئاً', async () => {
  const { db, ro } = seedOrphan();
  const before = { layers: rowsOf(ro, 'inventory_layers', 'p1'), moves: rowsOf(ro, 'stock_movements', 'p1') };
  const auditsBefore = ro.prepare('SELECT id FROM audit_logs').all().length;
  const res = db.cleanOrphanProductRows({ productId: 'p1', dryRun: true });
  assert.equal(res.success, true, 'التجربة الجافة فشلت: ' + res.error);
  assert.deepEqual(res.rows.map((r) => r.id).sort(), ['L1', 'L2', 'm1', 'm2', 'm3'], 'الصفوف المسمّاة: ' + JSON.stringify(res.rows));
  assert.deepEqual(res.counts, { layers: 2, movements: 3, total: 5 }, 'العدّ: ' + JSON.stringify(res.counts));
  assert.deepEqual(rowsOf(ro, 'inventory_layers', 'p1'), before.layers, 'التجربة الجافة حذفت طبقة');
  assert.deepEqual(rowsOf(ro, 'stock_movements', 'p1'), before.moves, 'التجربة الجافة حذفت حركة');
  assert.equal(ro.prepare('SELECT id FROM audit_logs').all().length, auditsBefore, 'التجربة الجافة كتبت سطر تدقيق');
});

await test('2ج) التشغيل الحقيقي يحذف تلك وحدها ويكتب سطراً واحداً بالعددين', async () => {
  const { db, ro } = seedOrphan();
  const res = db.cleanOrphanProductRows({ productId: 'p1', dryRun: false });
  assert.equal(res.success, true, 'التشغيل فشل: ' + res.error);
  assert.deepEqual(rowsOf(ro, 'inventory_layers', 'p1'), [], 'طبقات باقية');
  assert.deepEqual(rowsOf(ro, 'stock_movements', 'p1'), [], 'حركات باقية');
  const lines = ro.prepare("SELECT details FROM audit_logs WHERE entity = 'product-cleanup'").all();
  assert.equal(lines.length, 1, 'عدد أسطر التدقيق ' + lines.length);
  assert.match(String(lines[0].details), /2/, 'السطر بلا عدد الطبقات: ' + lines[0].details);
  assert.match(String(lines[0].details), /3/, 'السطر بلا عدد الحركات: ' + lines[0].details);
});

await test('2د) التشغيل الثاني لا يحذف ولا يكتب سطراً', async () => {
  const { db, ro } = seedOrphan();
  db.cleanOrphanProductRows({ productId: 'p1', dryRun: false });
  const auditsAfterFirst = ro.prepare('SELECT id FROM audit_logs').all().length;
  const second = db.cleanOrphanProductRows({ productId: 'p1', dryRun: false });
  assert.equal(second.success, true, 'التشغيل الثاني فشل: ' + second.error);
  assert.deepEqual(second.rows, [], 'التشغيل الثاني يرى صفوفاً');
  assert.equal(ro.prepare('SELECT id FROM audit_logs').all().length, auditsAfterFirst, 'التشغيل الثاني كتب سطراً');
});

await test('2هـ) طبقة يشير إليها إذن توريد قائم تُترك ويُسمّى سببها', async () => {
  const { db, ro } = seedOrphan({ extraReceipt: { id: 'r1', representativeId: 'rep1', representativeName: 'مندوب', items: [], totalValue: 600, paidAmount: 0, date: DAY, notes: '', createdAt: DAY } });
  const res = db.cleanOrphanProductRows({ productId: 'p1', dryRun: true });
  // الطبقة والحركة اللتان يشير إليهما الإذن القائم تُتركان معاً، ويُسمّى سببهما.
  assert.deepEqual(res.rows.map((r) => r.id).sort(), ['L2', 'm2', 'm3'], 'المسمّى: ' + JSON.stringify(res.rows));
  assert.deepEqual(res.skippedLayers.map((r) => r.id), ['L1'], 'الطبقة المرتبطة بإذن لم تُسمَّ: ' + JSON.stringify(res.skippedLayers));
  assert.deepEqual(res.skippedMovements.map((r) => r.id), ['m1'], 'الحركة المرتبطة بإذن لم تُسمَّ: ' + JSON.stringify(res.skippedMovements));
  const real = db.cleanOrphanProductRows({ productId: 'p1', dryRun: false });
  assert.equal(real.success, true, real.error);
  assert.deepEqual(rowsOf(ro, 'inventory_layers', 'p1'), ['L1'], 'الطبقة المرتبطة بإذن حُذفت');
  assert.deepEqual(rowsOf(ro, 'stock_movements', 'p1'), ['m1'], 'الحركة المرتبطة بإذن حُذفت');
});

await test('2و) الصنف الحيّ لا تُمسّ صفوفه: الطلب يُرفض ويُقال السبب', async () => {
  const { db, ro } = seedOrphan({ keepProduct: true });
  const res = db.cleanOrphanProductRows({ productId: 'p1', dryRun: false });
  assert.equal(res.success, false, 'الطلب قُبل لصنف حيّ');
  assert.equal(res.refused, true, 'لم يُعلَن الرفض');
  assert.ok(res.error && res.error.length > 5, 'لا سبب مكتوب');
  assert.deepEqual(rowsOf(ro, 'inventory_layers', 'p1'), ['L1', 'L2'], 'حُذفت طبقة لصنف حيّ');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
