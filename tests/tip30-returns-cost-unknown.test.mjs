/**
 * tip30-mب-ب — تكلفة المرتجع المجهولة كانت بتتدفن صفراً «معلوماً» عند الحفظ.
 *
 * `db.cjs:2308` كان بيكتب `totalCost: r.totalCost || 0` وجدول `returns` مالهوش عمود للوسم، فالوسم
 * اللي في الذاكرة كان بيضيع والحقيقة تفضل في `items_json` بس — والقارئ يشوف صفر تكلفة معروفة.
 * النمط المتبع: `inventory_layers.cost_unknown` (nullable بلا DEFAULT، مفيش تعمير للصفوف القديمة).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload, SqliteCompat } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const APP_SAVE = { destructiveConfirmed: true };

let shared = null;
function db() {
  if (!shared) shared = loadDbModule({ tag: 'retcu' + Math.random().toString(36).slice(2, 7) });
  return shared;
}

function saveReturns(returns) {
  const h = db();
  const p = basePayload();
  p.returns = returns;
  const conn = new DatabaseSync(h.db.getDbPath());
  try { conn.prepare('DELETE FROM returns').run(); } catch { /* first run */ }
  conn.close();
  // تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فيرفض الحفظ التالي برسالة «اتغيّرت من
  // برّه» قبل ما يقيس أي حاجة. إعادة الختم هي اللي البرنامج نفسه بيعمله بعد كاتب شرعي.
  h.db.resignDbSeal();
  const res = h.db.saveAllData(p, APP_SAVE);
  assert.equal(res.success, true, 'الحفظ فشل: ' + res.error);
  const raw = new DatabaseSync(h.db.getDbPath());
  const rows = raw.prepare('SELECT id, total_cost, cost_unknown FROM returns ORDER BY id').all();
  raw.close();
  return { rows, loaded: h.db.loadAllData().returns || [] };
}

const base = { invoiceId: '', customerId: 'c1', customerName: 'مزارع تجريبي', total: 450, refundAmount: 0, date: DAY, notes: '', createdAt: DAY };
const knownLine = { productId: 'p1', productName: 'مبيد تجريبي', quantity: 3, unitPrice: 150, total: 450, costAtSale: 100 };
const unknownLine = { productId: 'p1', productName: 'مبيد تجريبي', quantity: 3, unitPrice: 150, total: 450, costAtSale: 0, costUnknown: true };

test('العمود nullable وبلا DEFAULT — NULL معناها «معروفة»، مش صفر', () => {
  const h = db();
  const c0 = new SqliteCompat(h.db.getDbPath());
  h.db.applySchemaAndMigrations(c0);
  c0.close();
  const raw = new DatabaseSync(h.db.getDbPath());
  const cols = raw.prepare('PRAGMA table_info(returns)').all();
  raw.close();
  const c = cols.find((x) => x.name === 'cost_unknown');
  assert.ok(c, 'العمود cost_unknown مش موجود في جدول returns');
  console.log('      cost_unknown: type=' + c.type + ' notnull=' + c.notnull + ' dflt=' + JSON.stringify(c.dflt_value));
  assert.equal(Number(c.notnull), 0, 'العمود NOT NULL — لازم يبقى nullable');
  assert.equal(c.dflt_value, null, 'العمود عليه DEFAULT — ممنوع');
});

test('مرتجع مجهول التكلفة: العمود الخام = 1، والتحميل بيرجّع الوسم', () => {
  const { rows, loaded } = saveReturns([{ ...base, id: 'r1', totalCost: 0, costUnknown: true, items: [unknownLine] }]);
  const r1 = rows.find((r) => r.id === 'r1');
  assert.equal(r1.cost_unknown, 1, 'cost_unknown اتخزن ' + JSON.stringify(r1.cost_unknown));
  assert.equal(Number(r1.total_cost), 0, 'total_cost اتخزن ' + JSON.stringify(r1.total_cost));
  assert.equal(loaded.find((r) => r.id === 'r1')?.costUnknown, true, 'التحميل ما رجّعش الوسم');
});

test('الوسم على بند من بنود المرتجع كفاية — حتى لو المرتجع نفسه مش موسوم', () => {
  const { rows, loaded } = saveReturns([{ ...base, id: 'r2', totalCost: 0, items: [unknownLine] }]);
  assert.equal(rows.find((r) => r.id === 'r2').cost_unknown, 1, 'وسم البند ما وصلش للعمود');
  assert.equal(loaded.find((r) => r.id === 'r2')?.costUnknown, true, 'الوسم ضاع في التحميل');
});

test('الشكل القديم: totalCost غائب (null) يبقى مجهول موسوم، مش صفراً صامتاً', () => {
  const { rows, loaded } = saveReturns([{ ...base, id: 'r3', totalCost: null, items: [unknownLine] }]);
  assert.equal(rows.find((r) => r.id === 'r3').cost_unknown, 1);
  assert.equal(Number(rows.find((r) => r.id === 'r3').total_cost), 0);
  assert.equal(loaded.find((r) => r.id === 'r3')?.costUnknown, true);
});

test('كنترول: مرتجع تكلفته 300 يُخزَّن معروفاً (cost_unknown = NULL) والتحميل بلا وسم', () => {
  const { rows, loaded } = saveReturns([{ ...base, id: 'r4', totalCost: 300, items: [knownLine] }]);
  const r4 = rows.find((r) => r.id === 'r4');
  assert.equal(r4.cost_unknown, null, 'المرتجع المعروف اتوسم: ' + JSON.stringify(r4.cost_unknown));
  assert.equal(Number(r4.total_cost), 300);
  assert.ok(!loaded.find((r) => r.id === 'r4')?.costUnknown, 'المرتجع المعروف رجع موسوماً');
});

test('تثبيت قديم بجدول returns بلا العمود: الميجريشن بيضيفه والحفظ بيشتغل بعده', () => {
  // قاعدة بشكل ما قبل العمود — نفس اللي عند محل شغّال من إصدار أقدم
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retcu-old-'));
  const file = path.join(dir, 'agri-plus.db');
  const seed = new DatabaseSync(file);
  seed.exec(`CREATE TABLE returns (
    id TEXT PRIMARY KEY, invoice_id TEXT DEFAULT '', customer_id TEXT NOT NULL, customer_name TEXT NOT NULL,
    items_json TEXT NOT NULL, total REAL DEFAULT 0, total_cost REAL DEFAULT 0, refund_amount REAL DEFAULT 0,
    date TEXT NOT NULL, notes TEXT DEFAULT '', created_at TEXT NOT NULL);`);
  seed.prepare(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,refund_amount,date,notes,created_at)
    VALUES ('old1','','c1','مزارع','[]',450,500,0,?,'',?)`).run(DAY, DAY);
  seed.close();

  const h = loadDbModule({ tag: 'retcu-old' + Math.random().toString(36).slice(2, 7), dbPath: file });
  const c = new SqliteCompat(file);
  h.db.applySchemaAndMigrations(c);
  c.close();

  const raw = new DatabaseSync(file);
  const col = raw.prepare('PRAGMA table_info(returns)').all().find((x) => x.name === 'cost_unknown');
  const old = raw.prepare(`SELECT total_cost, cost_unknown FROM returns WHERE id='old1'`).get();
  raw.close();
  assert.ok(col, 'الميجريشن ما ضافش العمود على تثبيت قديم');
  assert.equal(col.dflt_value, null, 'العمود اتضاف بـDEFAULT');
  assert.equal(old.cost_unknown, null, 'الصف القديم اتوسم: ' + JSON.stringify(old.cost_unknown));
  assert.equal(Number(old.total_cost), 500, 'الصف القديم اتغيّر: ' + JSON.stringify(old.total_cost));
});

test('مفيش UPDATE على صف قديم: إعادة الميجريشن ما بتلمسش cost_unknown ولا total_cost', () => {
  const h = db();
  const raw0 = new DatabaseSync(h.db.getDbPath());
  raw0.prepare(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,cost_unknown,refund_amount,date,notes,created_at)
    VALUES ('old1','','c1','مزارع تجريبي','[]',450,500,NULL,0,?, '',?)`).run(DAY, DAY);
  raw0.close();
  const c = new SqliteCompat(h.db.getDbPath());
  h.db.applySchemaAndMigrations(c);
  c.close();
  const raw1 = new DatabaseSync(h.db.getDbPath());
  const row = raw1.prepare(`SELECT total_cost, cost_unknown FROM returns WHERE id='old1'`).get();
  raw1.close();
  assert.equal(row.cost_unknown, null, 'الميجريشن كتب وسم على صف قديم: ' + JSON.stringify(row.cost_unknown));
  assert.equal(Number(row.total_cost), 500, 'الميجريشن غيّر total_cost القديم: ' + JSON.stringify(row.total_cost));
});

test('الغياب يفضل غياباً: مرتجع قديم بلا بنود و total_cost = NULL بيتحمّل مجهولاً', () => {
  const h = db();
  const raw0 = new DatabaseSync(h.db.getDbPath());
  raw0.prepare(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,cost_unknown,refund_amount,date,notes,created_at)
    VALUES ('old2','','c1','مزارع تجريبي','[]',450,NULL,NULL,0,?, '',?)`).run(DAY, DAY);
  raw0.close();
  const loaded = h.db.loadAllData().returns || [];
  const r = loaded.find((x) => x.id === 'old2');
  console.log('      totalCost =', r?.totalCost, '| costUnknown =', r?.costUnknown);
  assert.equal(r?.costUnknown, true, 'الغياب اتحول صفراً معروفاً في التحميل');
  assert.equal(Number(r?.totalCost), 0);
});

// §٢٠ (١١ ديسمبر): الفاصل هو الوسم الصريح، لا الصفر في `total_cost` (العمود `DEFAULT 0` فمش بيحمل
// نية). النص التاني (NULL) بيتوسم، ومقيس في `phase4-return-zero-cost` ٢٠.١.
test('مرتجع بلا بنود و`cost_unknown = 0` صريح يفضل معروفاً (كنترول: الوسم الصريح هو الفاصل)', () => {
  const h = db();
  const raw0 = new DatabaseSync(h.db.getDbPath());
  raw0.prepare(`INSERT INTO returns (id,invoice_id,customer_id,customer_name,items_json,total,total_cost,cost_unknown,refund_amount,date,notes,created_at)
    VALUES ('old3','','c1','مزارع تجريبي','[]',450,0,0,0,?, '',?)`).run(DAY, DAY);
  raw0.close();
  const r = (h.db.loadAllData().returns || []).find((x) => x.id === 'old3');
  assert.ok(!r?.costUnknown, 'الصفر الصريح اتوسم مجهولاً');
  assert.equal(Number(r?.totalCost), 0);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
