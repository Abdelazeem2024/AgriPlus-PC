/**
 * المرحلة 2 — طبقة مخزون تكلفتها غير معروفة تُحفظ موسومة، وتُستبعد من التقييم، وتُسمّى على الورقة.
 *
 * العطل اللي بيقيسه: العمود unit_cost لا يقبل null، فالطبقة اللي ما اتحسبتش كانت بتتكتب 0 وترجع
 * «مقيّمة بصفر»، والتقييم والورقة يقولوا إن كل الطبقات مقيّمة. العمود الجديد cost_unknown يحمل
 * الحقيقة: 1 = غير معروفة، غائب = معروفة (فالبيانات القديمة ما بتتغيّرش).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const APP_SAVE = { destructiveConfirmed: true };

const bundlePath = path.join(os.tmpdir(), `agri-layer-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/accounting.ts'))};\nexport * from ${JSON.stringify(path.resolve('src/lib/booksSheet.ts'))};`,
    resolveDir: process.cwd(),
    loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath, logLevel: 'silent'
});
const { getInventoryValuation, buildCostSheet } = await import(bundlePath);
process.on('exit', () => { try { fs.unlinkSync(bundlePath); } catch { /* ignore */ } });

let shared = null;
function saveLayers(layers) {
  if (!shared) shared = loadDbModule({ tag: 'layer' + Math.random().toString(36).slice(2, 7) });
  const p = basePayload();
  p.inventoryLayers = layers;
  const conn = new DatabaseSync(shared.db.getDbPath());
  try { conn.prepare('DELETE FROM inventory_layers').run(); } catch { /* first run */ }
  conn.close();
  // ١٥ ديسمبر: الكتابة المباشرة دي بتغيّر ملف القاعدة بعد آخر ختم، فأول حفظ بعدها كان بيترفض
  // «البيانات اتغيّرت من برّه البرنامج» — كل تأكيدات التست كانت بتفشل لسبب مش بتقيسه.
  // الختم بيتجدّد بعد ما المقبض المباشر يتقفل (الإغلاق بيكتب checkpoint).
  try { shared.db.resignDbSeal(shared.db.initDatabase()); } catch { /* ignore */ }
  const res = shared.db.saveAllData(p, APP_SAVE);
  assert.equal(res.success, true, 'الحفظ فشل: ' + res.error);
  const raw = new DatabaseSync(shared.db.getDbPath());
  const rows = raw.prepare('SELECT id, unit_cost, cost_unknown FROM inventory_layers ORDER BY id').all();
  raw.close();
  return { rows, loaded: shared.db.loadAllData().inventoryLayers || [] };
}

const known = { id: 'L1', productId: 'p1', quantity: 8, unitCost: 100, receiptId: 'r1', date: DAY, seq: 1, createdAt: DAY };
const unknown = { id: 'L2', productId: 'p1', quantity: 5, unitCost: 0, costUnknown: true, receiptId: 'r2', date: DAY, seq: 2, createdAt: DAY };

test('طبقة تكلفتها غير معروفة: العمود الخام cost_unknown = 1 والتحميل يقول costUnknown', () => {
  const { rows, loaded } = saveLayers([known, unknown]);
  const l2 = rows.find((r) => r.id === 'L2');
  assert.equal(l2.cost_unknown, 1, 'cost_unknown اتخزن ' + JSON.stringify(l2.cost_unknown));
  const back = loaded.find((l) => l.id === 'L2');
  assert.equal(back.costUnknown, true);
});

test('التقييم يستبعدها ولا يحسبها صفراً', () => {
  const { loaded } = saveLayers([known, unknown]);
  const v = getInventoryValuation(loaded);
  assert.equal(v.value, 800, 'التقييم صار ' + v.value);
  assert.equal(v.unknownLayers, 1);
  assert.deepEqual(v.unknownLayerProductIds, ['p1']);
});

test('الورقة بتسمّي الطبقة المستبعدة باسم صنفها', () => {
  const { loaded } = saveLayers([known, unknown]);
  const v = getInventoryValuation(loaded);
  const sheet = buildCostSheet({
    costOfSales: 200,
    valuation: { ...v, unknownLayerNames: ['مبيد حشري'] },
    openingStock: { value: 1000, units: 10, lines: 1, heldByRepsValue: 1000, unknownLines: 0 },
    unknownSaleLines: { count: 0, names: [] }
  });
  const scope = sheet.scope.join(' | ');
  assert.match(scope, /تقييم المخزون: طبقة واحدة بتكلفة غير معروفة خارج التقييم — مبيد حشري \(من أصل طبقتين\)/);
});

test('الشكل القديم: طبقة unitCost null بلا وسم تُكتب موسومة غير معروفة، مش صفراً صامتاً', () => {
  const oldShape = { id: 'L3', productId: 'p1', quantity: 5, unitCost: null, receiptId: 'r3', date: DAY, seq: 3, createdAt: DAY };
  const { rows, loaded } = saveLayers([known, oldShape]);
  const l3 = rows.find((r) => r.id === 'L3');
  assert.equal(l3.cost_unknown, 1, 'cost_unknown اتخزن ' + JSON.stringify(l3.cost_unknown));
  assert.equal(l3.unit_cost, 0, 'unit_cost اتخزن ' + JSON.stringify(l3.unit_cost));
  const back = loaded.find((l) => l.id === 'L3');
  assert.equal(back.costUnknown, true, 'التحميل ما رجعش الوسم');
  const v = getInventoryValuation(loaded);
  assert.equal(v.value, 800);
  assert.equal(v.unknownLayers, 1);
});

test('الشكلان مع بعض: الصريح والقديم بيتوسموا، والمعروف بيفضل معروف', () => {
  const oldShape = { id: 'L3', productId: 'p1', quantity: 5, unitCost: null, receiptId: 'r3', date: DAY, seq: 3, createdAt: DAY };
  const { rows, loaded } = saveLayers([known, unknown, oldShape]);
  assert.equal(rows.find((r) => r.id === 'L1').cost_unknown, null);
  assert.equal(rows.find((r) => r.id === 'L2').cost_unknown, 1);
  assert.equal(rows.find((r) => r.id === 'L3').cost_unknown, 1);
  const v = getInventoryValuation(loaded);
  assert.equal(v.value, 800);
  assert.equal(v.unknownLayers, 2);
});

test('كنترول: طبقة تكلفتها 100 تُخزَّن معروفة وتُقيَّم بـ800 — الاختبار مش بيلغي كل التكاليف', () => {
  const { rows, loaded } = saveLayers([known]);
  assert.equal(rows[0].cost_unknown, null, 'cost_unknown اتخزن ' + JSON.stringify(rows[0].cost_unknown));
  const v = getInventoryValuation(loaded);
  assert.equal(v.value, 800);
  assert.equal(v.unknownLayers, 0);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
