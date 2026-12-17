/**
 * tip30-items-json: مستند قديم `items_json` بتاعه **نص مش JSON صالح** (زي `null,null` في باكاب v1).
 *
 * قبل: `try { JSON.parse } catch { items = [] }` — القائمة الفاضية بتعدّي، فالسطر بيتحسب
 * **صفر صامت** ومحدَّد، وقيمة المستند بتتكتب 0.00. النص اللي فشل في القراءة ولّد رقماً.
 *
 * بعد: `items_json` مش JSON صالح ⇒ **مجهول مسمّى ومعدود**، والقيمة تفضل NULL.
 * «غير مقروء» ≠ «غير معروف» ≠ «صفر» — التلاتة حالات مختلفة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const ROOT = process.cwd();
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-itemsjson-'));
const USER_DATA = path.join(TEMP, 'userData');
const INSTALL = path.join(TEMP, 'program');
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(INSTALL, { recursive: true });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// محوّل توافق: better-sqlite3 مُجمَّع لـElectron، وnode:sqlite المدمج هو المتاح في CLI
class Compat {
  constructor(p, opts = {}) { this._db = new DatabaseSync(p, { readOnly: !!opts.readonly }); }
  exec(sql) { return this._db.exec(sql); }
  pragma(s, o = {}) {
    const rows = this._db.prepare(`PRAGMA ${s}`).all();
    if (o.simple) return rows.length ? Object.values(rows[0])[0] : undefined;
    return rows;
  }
  prepare(sql) { return this._db.prepare(sql); }
  transaction(fn) {
    return (...a) => {
      this._db.exec('BEGIN IMMEDIATE');
      try { const r = fn(...a); this._db.exec('COMMIT'); return r; }
      catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
    };
  }
  close() { this._db.close(); }
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        getPath: (k) => (k === 'exe' ? path.join(INSTALL, 'Agri Plus.exe') : k === 'temp' ? os.tmpdir() : USER_DATA),
        getVersion: () => '1.7.6',
        isPackaged: true
      }
    };
  }
  if (request === 'better-sqlite3') return Compat;
  return originalLoad.call(this, request, parent, isMain);
};

const { createRequire } = Module;
const req = createRequire(import.meta.url);
const db = req(path.join(ROOT, 'electron/db.cjs'));
process.on('exit', () => { try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const handle = db.initDatabase();
const now = new Date().toISOString();

function insertReceipt(id, itemsJson) {
  handle.prepare(
    `INSERT INTO stock_receipts (id, representative_id, representative_name, items_json, total_value, date, created_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`
  ).run(id, 'rep1', 'مندوب', itemsJson, '2026-01-01', now);
}

insertReceipt('bad', 'null,null');
insertReceipt('good', JSON.stringify([{ productId: 'p1', productName: 'سماد', quantity: 10, unitCost: 150 }]));
insertReceipt('empty', '[]');

const summary = db.backfillDocumentMoneyValues(handle);
console.log('      summary =', JSON.stringify({ filled: summary.filled, leftUnknown: summary.leftUnknown, unknownRows: summary.unknownRows }));

test('items_json مش JSON ⇒ مجهول مسمّى ومعدود، والقيمة تفضل NULL', () => {
  const row = summary.unknownRows.find(r => r.id === 'bad');
  assert.ok(row, 'السطر غير المقروء ما اتحسبش مجهولاً: ' + JSON.stringify(summary.unknownRows));
  assert.ok((row.names || []).length > 0, 'المجهول ما اتسمّاش');
  const stored = handle.prepare('SELECT total_value AS v FROM stock_receipts WHERE id = ?').get('bad');
  assert.equal(stored.v, null, 'القيمة اتكتبت صفر من نص فشل في القراءة: ' + JSON.stringify(stored));
});

test('items_json سليم ⇒ القيمة بتتحسب من السطور (150 × 10)', () => {
  const stored = handle.prepare('SELECT total_value AS v FROM stock_receipts WHERE id = ?').get('good');
  assert.equal(stored.v, 1500, 'القيمة ما اتحسبتش: ' + JSON.stringify(stored));
});

test('items_json = [] ⇒ صفر معلوم، مش مجهول', () => {
  const stored = handle.prepare('SELECT total_value AS v FROM stock_receipts WHERE id = ?').get('empty');
  assert.equal(stored.v, 0, 'المستند الفاضي ما اتسجّلش صفراً معلوماً: ' + JSON.stringify(stored));
  assert.ok(!summary.unknownRows.some(r => r.id === 'empty'), 'المستند الفاضي اتعدّ مجهولاً');
});

// القاعدة اللي المدقق طلبها: `items_json` مش JSON صالح ⇒ مجهول **بغضّ النظر عن `total_cost`**.
// `r3` في باكاب v1: مرتجع 300، `total_cost = 0`، وبنوده نص تالف — القاعدة القديمة كانت
// بتشترط غياب `total_cost`، فما لمستهوش، و`returnCostIsUnknown` شافته «معروف = 0».
handle.prepare(
  `INSERT INTO returns (id, invoice_id, customer_id, customer_name, items_json, total, total_cost, refund_amount, date, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
).run('r3', 'i1', 'c1', 'مزارع', 'null,null', 300, 0, 0, '2026-01-01', now);

test('مرتجع بنوده غير مقروءة ⇒ مجهول مهما كان total_cost المخزَّن', () => {
  const loaded = db.loadAllData();
  const r3 = (loaded.returns || []).find(r => r.id === 'r3');
  assert.ok(r3, 'المرتجع مش في التحميل');
  assert.equal(r3.costUnknown, true, 'مرتجع 300 ببنود تالفة وtotal_cost=0 اتحسب معروفاً: ' + JSON.stringify({ totalCost: r3.totalCost, costUnknown: r3.costUnknown }));
});

test('تحذير المستندات المجهولة بيسمّي العدد', () => {
  const w = db.unknownDocumentValuesWarning(summary);
  if (w) assert.match(String(w), /\d/, 'التحذير بلا رقم: ' + w);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
