/**
 * tip25 (خطوة 3) — القرّاء: المجهول يفضل مجهول، ما بيتحوّلش صفراً في الطريق.
 *
 * قبل: `db.cjs:1021/1027` كانوا `totalValue: r.total_value || 0`، فاستلام مخزَّنه NULL
 * (نسخة قديمة أو سطر بلا تكلفة) كان بيوصل للشاشة صفراً. وتقرير `clearOrphanRepresentativeLinks`
 * كان بيرجّع `value: 0` مع `valueKnown: false` — رقم صفر جنب علم إنه مجهول.
 * بعد: NULL بيفضل NULL من القاعدة للـloader، والتقرير بيرجّع `value: null`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'readers-'));
const UD = path.join(TMP, 'ud');
fs.mkdirSync(path.join(UD, 'data'), { recursive: true });

class Compat {
  constructor(f, o = {}) { this._db = new DatabaseSync(f, { readOnly: !!o.readonly }); }
  exec(s) { return this._db.exec(s); }
  pragma(s, o = {}) { const r = this._db.prepare(`PRAGMA ${s}`).all(); return o.simple ? (r.length ? Object.values(r[0])[0] : undefined) : r; }
  prepare(s) {
    const st = this._db.prepare(s.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, ':$1'));
    const w = (a) => (a.length === 1 && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0]) && !(a[0] instanceof Uint8Array))
      ? [Object.fromEntries(Object.entries(a[0]).map(([k, v]) => [k, v === undefined ? null : v]))]
      : a.map((x) => (x === undefined ? null : x));
    return { run: (...a) => st.run(...w(a)), get: (...a) => st.get(...w(a)), all: (...a) => st.all(...w(a)) };
  }
  transaction(fn) { return (...a) => { this._db.exec('BEGIN IMMEDIATE'); try { const r = fn(...a); this._db.exec('COMMIT'); return r; } catch (e) { try { this._db.exec('ROLLBACK'); } catch {} throw e; } }; }
  close() { this._db.close(); }
}
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return { app: { getPath: () => UD, getName: () => 'agri', getVersion: () => '1.0.0' } };
  if (req === 'better-sqlite3') return Compat;
  return origLoad.call(this, req, parent, isMain);
};
const dbMod = require(path.join(ROOT, 'electron/db.cjs'));

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-11-01';
const DB = path.join(UD, 'data', 'agri-plus.db');
{
  const raw = new Compat(DB);
  dbMod.applySchemaAndMigrations(raw);
  raw.prepare(`INSERT INTO representatives (id,name,phone,created_at,updated_at) VALUES ('r1','مندوب','0100',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,10,?,?)`).run(D, D);
  // r-null: مجهول — سطوره بلا تكلفة، فالميجريشن ما بيعمّرهوش (يفضل NULL) | r-known: مخزَّن 1500
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('r-null','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":10}]',NULL,NULL,?,'',?)`).run(D, D);
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('r-known','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":10,"unitCost":150}]',1500,0,?,'',?)`).run(D, D);
  raw.prepare(`INSERT INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('rr-null','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":2}]',NULL,NULL,?,'',?)`).run(D, D);
  // استلام بلا مندوب، قيمته غير معروفة في مخطط أقدم
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('r-unassigned','','','[{"productId":"p1","productName":"مبيد","quantity":3,"unitCost":150}]',NULL,NULL,?,'',?)`).run(D, D);
  // r-text: نص مخزَّن غير مقروء كما كتبه المحل — يفضل نصاً بايت ببايت
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('r-text','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":2,"unitCost":150}]','150-200',NULL,?,'',?)`).run(D, D);
  raw.close();
}

await test('الـloader: NULL بيفضل null، والمخزَّن الموجب زي ما هو', () => {
  const data = dbMod.loadAllData();
  const byId = (id) => data.stockReceipts.find(r => r.id === id);
  console.log('      r-null.totalValue =', JSON.stringify(byId('r-null').totalValue),
    '| r-null.paidAmount =', JSON.stringify(byId('r-null').paidAmount),
    '| r-known.totalValue =', JSON.stringify(byId('r-known').totalValue),
    '| rr-null.totalValue =', JSON.stringify(data.representativeReturns.find(r => r.id === 'rr-null').totalValue));
  assert.equal(byId('r-null').totalValue, null, 'المجهول اتحوّل رقم');
  assert.equal(byId('r-null').paidAmount, null, 'paidAmount المجهول اتحوّل رقم');
  assert.equal(byId('r-known').totalValue, 1500, 'المخزَّن الموجب اتغيّر');
  assert.equal(data.representativeReturns.find(r => r.id === 'rr-null').totalValue, null, 'مرتجع مجهول اتحوّل رقم');
  const rText = byId('r-text');
  console.log('      r-text.totalValue =', JSON.stringify(rText.totalValue));
  assert.equal(rText.totalValue, '150-200', 'النص المخزَّن اتمسح أو اتحوّل');
});

await test('financialSummary: الرقم المعلوم + المستبعدون معدودين ومسمّين', () => {
  const raw = new Compat(DB, { readonly: true });
  const stats = dbMod.inspectDatabaseIntegrityAndStats(raw);
  raw.close();
  const fs2 = stats.financialSummary;
  const gaps = { stockReceipts: { count: fs2.stockReceiptsValueUnknownCount, ids: fs2.stockReceiptsValueUnknownIds }, representativeReturns: { count: fs2.representativeReturnsValueUnknownCount } };
  console.log('      totalStockReceiptsValue =', fs2.totalStockReceiptsValue,
    '| unknown =', gaps.stockReceipts.count, JSON.stringify(gaps.stockReceipts.ids));
  // المعلوم: r-known 1500 + r-unassigned 450 (سطوره بتكلفة فالميجريشن عمّره)
  // المستبعد: r-text (نص) وr-null (سطر بلا تكلفة) — معدودين ومسمّين، ومش داخلين الرقم
  assert.equal(fs2.totalStockReceiptsValue, 1950, 'المجموع المعلوم غلط');
  assert.equal(gaps.stockReceipts.count, 2, 'عدد المستندات المستبعدة غلط');
  assert.deepEqual(gaps.stockReceipts.ids.slice().sort(), ['r-null', 'r-text'], 'المستبعدون مش مسمّين');
  assert.equal(gaps.representativeReturns.count, 1, 'مرتجع مندوب مجهول ما اتعدّش');
});

await test('تقرير الروابط: value = null لما valueKnown false (مش صفر)', () => {
  const raw = new Compat(DB, { readonly: true });
  // مخطط أقدم: العمود مش موجود
  const v1 = path.join(TMP, 'v1.db');
  fs.copyFileSync(DB, v1);
  raw.close();
  const v1db = new Compat(v1);
  v1db.exec('ALTER TABLE stock_receipts DROP COLUMN total_value');
  const report = dbMod.clearOrphanRepresentativeLinks(v1db);
  v1db.close();
  console.log('      unassignedReceipts =', JSON.stringify(report.unassignedReceipts));
  assert.equal(report.unassignedReceipts.valueKnown, false);
  assert.equal(report.unassignedReceipts.value, null, 'التقرير بيرجّع صفراً مع علم إنه مجهول');
  const warnings = dbMod.restoreLinkWarnings(report).join(' | ');
  console.log('      التحذير:', warnings.slice(0, 200));
  assert.ok(!/بإجمالي 0\.00/.test(warnings), 'التحذير بيقول صفر معلوم');
  assert.match(warnings, /غير مقروء/, 'التحذير مش بيقول إن الإجمالي غير مقروء');
});

try { dbMod.closeDb(); } catch {}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
