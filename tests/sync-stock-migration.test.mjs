/**
 * حارس الترحيل: ممنوع أي رقم مخزون يتغير بسبب الترحيل.
 * بنبني قاعدة بإصدار 3 (قبل الربط) بأرقام مخزون حقيقية — كسور، سالب، صفر، كبير، NULL، ونص —
 * وبعد فتحها بالكود الجديد بنقارن **نفس الخانات** قبل وبعد، ونقارن مجموع الحركات بالمخزَّن.
 * كسره: أي UPDATE على products.current_stock في ensureStockBaseline، أو صف أساس بكمية مش مطابقة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, store, makeReporter } from './helpers/sync-harness.mjs';

const { test, finish } = makeReporter();

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-legacy-'));
const userData = path.join(work, 'userData');
const dbDir = path.join(userData, 'data');
fs.mkdirSync(dbDir, { recursive: true });
const dbPath = path.join(dbDir, 'agri-plus.db');

const legacy = new DatabaseSync(dbPath);
legacy.exec(`
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO meta (key, value) VALUES ('schema_version', '3'), ('invoice_seq', '7');
  CREATE TABLE products (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, trade_name TEXT DEFAULT '', active_ingredient TEXT DEFAULT '',
    concentration TEXT DEFAULT '', company TEXT DEFAULT '', unit TEXT DEFAULT 'عبوة',
    purchase_price REAL DEFAULT 0, sale_price REAL DEFAULT 0, min_stock REAL DEFAULT 0,
    current_stock REAL DEFAULT 0, category TEXT DEFAULT 'insecticide', notes TEXT DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
`);
const rows = [
  ['p1', 'كسر', 12.5],
  ['p2', 'سالب', -3],
  ['p3', 'صفر', 0],
  ['p4', 'كبير', 1000000.75],
  ['p5', 'مجهول', null],
  ['p6', 'نص', '7']
];
const insert = legacy.prepare('INSERT INTO products (id,name,current_stock,created_at,updated_at) VALUES (?,?,?,?,?)');
for (const [id, name, stock] of rows) insert.run(id, name, stock, '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z');
const before = legacy.prepare('SELECT id, current_stock, typeof(current_stock) AS kind FROM products ORDER BY id').all();
legacy.close();

const { db } = loadDbModule({ tag: 'sync-mig', userData });

await test('فتح قاعدة 1.7.18: مفيش رقم مخزون اتغير', () => {
  const database = db.initDatabase();
  const after = database.prepare('SELECT id, current_stock, typeof(current_stock) AS kind FROM products ORDER BY id').all();
  assert.equal(after.length, before.length);
  for (let i = 0; i < before.length; i++) {
    assert.equal(after[i].id, before[i].id);
    assert.equal(after[i].current_stock, before[i].current_stock, 'رقم المخزون اتغيّر في ' + before[i].id + ': ' + before[i].current_stock + ' → ' + after[i].current_stock);
    assert.equal(after[i].kind, before[i].kind, 'نوع الخانة اتغيّر في ' + before[i].id);
  }
});

await test('صف أساس واحد لكل صنف، بكمية = المخزَّن', () => {
  const database = db.initDatabase();
  const baseline = database.prepare("SELECT product_id, qty_delta FROM stock_ledger WHERE kind = 'migration_baseline' ORDER BY product_id").all();
  assert.equal(baseline.length, 6, 'عدد صفوف الأساس ' + baseline.length);
  const byId = new Map(baseline.map((b) => [b.product_id, b.qty_delta]));
  assert.equal(byId.get('p1'), 12.5);
  assert.equal(byId.get('p2'), -3);
  assert.equal(byId.get('p3'), 0);
  assert.equal(byId.get('p4'), 1000000.75);
  assert.equal(byId.get('p5'), 0);
  assert.equal(byId.get('p6'), 7);
});

await test('المخزون المحسوب = المخزَّن لكل صنف', () => {
  const c = db.stockLedgerConsistency();
  assert.equal(c.ok, true, 'عدم مطابقة: ' + JSON.stringify(c.mismatched));
  assert.equal(c.mismatched.length, 0);
  assert.equal(c.unknown.length, 1, 'الصنف المجهول ما اتسمّاش');
  assert.equal(c.unknown[0].id, 'p5');
});

await test('إعادة الفتح ما بتضاعفش صف الأساس', () => {
  const database = db.initDatabase();
  const before2 = database.prepare('SELECT COUNT(*) AS n FROM stock_ledger').get().n;
  store.ensureStockBaseline(database);
  const after2 = database.prepare('SELECT COUNT(*) AS n FROM stock_ledger').get().n;
  assert.equal(after2, before2, 'الترحيل اشتغل مرتين');
});

await test('الإصدار بقى 4 والصفوف القديمة زي ما هي', () => {
  const database = db.initDatabase();
  assert.equal(database.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value, db.CURRENT_SCHEMA_VERSION);
  const p4 = database.prepare("SELECT current_stock FROM products WHERE id='p4'").get();
  assert.equal(p4.current_stock, 1000000.75);
});

finish('ترحيل المخزون');
