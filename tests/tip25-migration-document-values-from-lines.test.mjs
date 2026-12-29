/**
 * tip25 (خطوة 2) — الميجريشن يعمّر قيمة مستندات المندوبين من سطورها، وما يخترعش صفر.
 *
 * قبل: `stock_receipts.total_value` كان بيتضاف بـ`REAL DEFAULT 0`، فكل استلام قديم بقى «صفر معلوم»
 * بينما سطوره بتقول 1500، ومرتجع المندوب كان بيفضل NULL والقارئ بيحوّله صفراً.
 * بعد: التعمير بيشتق من السطور لما المخزَّن صفر/NULL وكل السطور فيها تكلفة، وإلا NULL مسمّى،
 * وعمره ما يكتب فوق قيمة موجبة، والتشغيل التاني ما بيغيّرش رقم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'migbf-'));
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
  async backup(d) { return nodeSqliteBackup(this._db, d); }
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
const raw = new Compat(DB);
dbMod.applySchemaAndMigrations(raw);
raw.prepare(`INSERT INTO representatives (id,name,phone,created_at,updated_at) VALUES ('r1','مندوب','0100',?,?)`).run(D, D);
raw.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,10,?,?)`).run(D, D);
// استلامات: s1 كل سطوره بتكلفة (10 × 150)، s2 سطر بحقل unitPrice (شكل ما بيكتبهوش البرنامج)، s3 كل سطوره بتكلفة (5 × 150)
raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s1','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":10,"unitCost":150}]',0,0,?,'',?)`).run(D, D);
raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s2','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":5,"unitPrice":150}]',0,0,?,'',?)`).run(D, D);
raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s3','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":5,"unitCost":150}]',750,0,?,'',?)`).run(D, D);
// مرتجعات: rr1 مخزَّنه موجب، rr2 مخزَّنه NULL وسطوره 2 × 150، rr3 سطر بلا سعر
raw.prepare(`INSERT INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('rr1','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":2,"unitPrice":150}]',300,0,?,'',?)`).run(D, D);
raw.prepare(`INSERT INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('rr2','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":2,"unitPrice":150}]',NULL,0,?,'',?)`).run(D, D);
raw.prepare(`INSERT INTO representative_returns (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('rr3','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":3,"unitPrice":100},{"productId":"p1","productName":"مبيد","quantity":1}]',0,0,?,'',?)`).run(D, D);
// مخطط قديم: الأعمدة اللي الميجريشن بيضيفها مش موجودة
for (const sql of ['ALTER TABLE stock_receipts DROP COLUMN total_value', 'ALTER TABLE stock_receipts DROP COLUMN paid_amount',
  'ALTER TABLE representative_returns DROP COLUMN paid_amount', 'ALTER TABLE customers DROP COLUMN opening_balance',
  'ALTER TABLE returns DROP COLUMN total_cost', 'ALTER TABLE returns DROP COLUMN refund_amount']) raw.exec(sql);
raw.close();

const read = (table, id, col) => { const c = new Compat(DB, { readonly: true }); const r = c.prepare(`SELECT ${col} AS v FROM ${table} WHERE id = ?`).get(id); c.close(); return r ? r.v : undefined; };

let summary;
await test('التعمير: القيمة من السطور لما المخزَّن صفر، والمجهول NULL مش صفر', () => {
  const c = new Compat(DB);
  const res = dbMod.applySchemaAndMigrations(c);
  c.close();
  summary = res && res.moneyBackfill;
  console.log('      ملخص التعمير:', JSON.stringify({ filled: summary.filled, leftUnknown: summary.leftUnknown, alreadyKnown: summary.alreadyKnown }));
  console.log('      صفوف اتعمّرت:', JSON.stringify(summary.rows));
  console.log('      صفوف فضلت مجهولة:', JSON.stringify(summary.unknownRows));
  const s1 = read('stock_receipts', 's1', 'total_value');
  const s2 = read('stock_receipts', 's2', 'total_value');
  const s3 = read('stock_receipts', 's3', 'total_value');
  const rr1 = read('representative_returns', 'rr1', 'total_value');
  const rr2 = read('representative_returns', 'rr2', 'total_value');
  const rr3 = read('representative_returns', 'rr3', 'total_value');
  console.log(`      s1=${s1} s2=${s2} s3=${s3} | rr1=${rr1} rr2=${rr2} rr3=${rr3}`);
  assert.equal(s1, 1500, 's1 ما اتعمّرش من سطوره');
  assert.equal(s2, null, 's2 المفروض NULL (سطر بلا تكلفة) مش صفر');
  assert.equal(s3, 750, 's3 مخزَّنه موجب فما اتغيّرش');
  assert.equal(rr1, 300, 'rr1 مخزَّنه موجب فما اتغيّرش');
  assert.equal(rr2, 300, 'rr2 ما اتعمّرش من سطوره');
  assert.equal(rr3, 0, 'rr3 صفر صريح مخزَّن لا يُلمس (R-068: التعبئة على NULL فقط)');
});

await test('paid_amount يتضاف NULL مش صفر', () => {
  const c = new Compat(DB, { readonly: true });
  const s = c.prepare('SELECT paid_amount FROM stock_receipts WHERE id = ?').get('s1');
  const r = c.prepare('SELECT paid_amount FROM representative_returns WHERE id = ?').get('rr1');
  c.close();
  console.log('      paid_amount:', JSON.stringify({ s: s && s.paid_amount, r: r && r.paid_amount }));
  assert.equal(s.paid_amount, null, 'paid_amount اتضاف صفر');
  assert.equal(r.paid_amount, null, 'paid_amount للمرتجع اتضاف صفر');
});

await test('التشغيل التاني ما بيغيّرش رقم (idempotent)', () => {
  const before = ['s1', 's2', 's3'].map(id => read('stock_receipts', id, 'total_value'))
    .concat(['rr1', 'rr2', 'rr3'].map(id => read('representative_returns', id, 'total_value')));
  const c = new Compat(DB);
  const res = dbMod.applySchemaAndMigrations(c);
  c.close();
  const after = ['s1', 's2', 's3'].map(id => read('stock_receipts', id, 'total_value'))
    .concat(['rr1', 'rr2', 'rr3'].map(id => read('representative_returns', id, 'total_value')));
  console.log('      تشغيل تاني:', JSON.stringify({ filled: res.moneyBackfill.filled, leftUnknown: res.moneyBackfill.leftUnknown, alreadyKnown: res.moneyBackfill.alreadyKnown }));
  console.log('      قبل:', JSON.stringify(before), '| بعد:', JSON.stringify(after));
  assert.deepEqual(after, before, 'التشغيل التاني غيّر رقماً');
  assert.equal(res.moneyBackfill.filled, 0, 'التشغيل التاني عمّر صفوفاً من جديد');
});

await test('التوأم: استعادة أرشيف v1 استلاماته بخطوط unitCost تنجح والقيمة تبان', async () => {
  // توأم الميجريشن: نفس الكود بيمر عليه مسار الاستعادة ببيانات أقدم. قبل التصحيح كان بيترفض
  // «متوقع 0، الفعلي 3000» لأن الترحيل بيكتب رقماً مش معلَن.
  const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
  const licenseMod = require(path.join(ROOT, 'electron/license.cjs'));
  const zipUtil = require(path.join(ROOT, 'electron/zipUtil.cjs'));
  const crypto = require('node:crypto');
  const V1 = path.join(TMP, 'v1db.db');
  const v1 = new Compat(V1);
  dbMod.applySchemaAndMigrations(v1);
  v1.prepare(`INSERT INTO representatives (id,name,phone,created_at,updated_at) VALUES ('r1','مندوب','0100',?,?)`).run(D, D);
  v1.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,10,?,?)`).run(D, D);
  v1.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s1','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":10,"unitCost":150}]',0,0,?,'',?)`).run(D, D);
  for (const sql of ['ALTER TABLE stock_receipts DROP COLUMN total_value', 'ALTER TABLE stock_receipts DROP COLUMN paid_amount',
    'ALTER TABLE representative_returns DROP COLUMN paid_amount']) v1.exec(sql);
  v1.close();
  const dbBuf = fs.readFileSync(V1);
  const stat = new Compat(V1, { readonly: true });
  const stats = dbMod.inspectDatabaseIntegrityAndStats(stat);
  stat.close();
  const manifest = {
    format: 'agpbackup', formatVersion: 1, backupId: 'v1-step2', createdAt: '2026-11-01T09:00:00.000Z',
    reason: 'manual', isAuto: false, appVersion: '1.0.0', schemaVersion: stats.schemaVersion, companyName: stats.companyName || '',
    encrypted: false, sourceMachineIdHash: '', integrityVerified: true, foreignKeysVerified: true,
    tableCounts: stats.tableCounts, financialSummary: stats.financialSummary, hasLogo: false, attachments: [],
    files: { 'database/agri-plus.db': { sha256: crypto.createHash('sha256').update(dbBuf).digest('hex'), size: dbBuf.length } },
    complete: true
  };
  const zip = path.join(TMP, 'v1.agpbackup');
  fs.writeFileSync(zip, zipUtil.buildZipBuffer([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), compress: true },
    { name: 'database/agri-plus.db', data: dbBuf, compress: false }
  ]));
  console.log('      مانيفست v1: totalStockReceiptsValue =', manifest.financialSummary.totalStockReceiptsValue);
  const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.0.0', appInstallDir: path.join(TMP, 'app') };
  const res = await arch.restoreBackupArchive(ctx, { filePath: zip, backupBeforeRestore: false });
  console.log('      الاستعادة: success =', res.success, '| error =', String(res.error || '').slice(0, 120));
  assert.equal(res.success, true, 'استعادة الأرشيف القديم اترفضت: ' + String(res.error || ''));
  const c = new Compat(DB, { readonly: true });
  const row = c.prepare('SELECT total_value FROM stock_receipts WHERE id = ?').get('s1');
  const sum = c.prepare('SELECT COALESCE(SUM(total_value),0) AS v FROM stock_receipts').get().v;
  c.close();
  console.log('      بعد الاستعادة: s1 =', row && row.total_value, '| SUM =', sum);
  assert.equal(row.total_value, 1500, 'قيمة الاستلام ما اتعمّرش في القاعدة المستعادة');
  assert.equal(sum, 1500, 'مجموع المشتريات مش 1500 بعد الاستعادة');
  const warn = (res.warnings || []).join(' | ');
  console.log('      تحذير الاستعادة:', warn.slice(0, 220));
  assert.match(warn, /قيم مستندات قديمة كانت غير محسوبة/, 'التعمير مش مذكور نصاً في نتيجة الاستعادة');
  assert.match(warn, /1 مستند بإجمالي 1500\.00/, 'العدد/الإجمالي في النص غلط');
});

await test('مسار استيراد JSON بيمشي على نفس التعمير وينطق بيه', () => {
  // نفس الدالة، مش نسخة تانية: ملف فيه استلام totalValue null وسطوره 10 × 150
  const payload = {
    customers: [{ id: 'c1', name: 'أحمد', phone: '0111', address: '', openingBalance: 0, representativeId: '', createdAt: D, updatedAt: D }],
    representatives: [{ id: 'r1', name: 'مندوب', phone: '0100', createdAt: D, updatedAt: D }],
    products: [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 10, createdAt: D, updatedAt: D }],
    invoices: [], collections: [], returns: [], payments: [], stockMovements: [], auditLogs: [],
    inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [], representativeReturns: [],
    stockReceipts: [{ id: 's9', representativeId: 'r1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 150 }], totalValue: null, paidAmount: null, date: D, notes: '', createdAt: D }]
  };
  const res = dbMod.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  console.log('      الاستيراد:', res.success, '|', (res.warnings || []).join(' | ').slice(0, 200));
  assert.equal(res.success, true, 'الاستيراد فشل');
  const c = new Compat(DB, { readonly: true });
  const row = c.prepare('SELECT total_value FROM stock_receipts WHERE id = ?').get('s9');
  c.close();
  console.log('      s9 بعد الاستيراد:', JSON.stringify(row));
  assert.equal(row.total_value, 1500, 'الاستيراد ما عمّرش قيمة الاستلام');
  assert.match((res.warnings || []).join(' | '), /قيم مستندات قديمة كانت غير محسوبة/, 'الاستيراد مش بينطق بالتعمير');
});

try { dbMod.closeDb(); } catch {}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
