/**
 * tip25 — استعادة نسخة بمخطط أقدم (v1) ما تتكسرش من إصلاحات روابط المندوبين.
 *
 * اللي حصل: `clearOrphanRepresentativeLinks` بقت بتتنادى على القاعدة المستعادة **قبل** الميجريشن،
 * وهي بتقرا `stock_receipts.total_value` (وعمود `representative_id` في جداول) بلا حماية — والعمود
 * ده مش موجود في v1 (الميجريشن هو اللي بيضيفه). فالنسخة القديمة بترفض «no such column: total_value»
 * بدل ما تُستعاد: نفس الإصلاح اللي بيحمي النسخة هو اللي منعها.
 *
 * الحالة هنا مبنية بمخطط أقدم: قاعدة كاملة ثم الأعمدة اللي الميجريشن بيضيفها تُشال (DROP COLUMN)،
 * فالمخطط يبقى زي v1: stock_receipts بلا total_value، وreturns بلا total_cost.
 * (ده مش أرشيف مكتوب ببناء v1 — ده مخطط v1 على بيانات، والحالة اللي بتكسر مقيسة زي ما هي.)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'v1restore-'));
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
  transaction(fn) {
    return (...a) => { this._db.exec('BEGIN IMMEDIATE'); try { const r = fn(...a); this._db.exec('COMMIT'); return r; } catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; } };
  }
  async backup(d) { return nodeSqliteBackup(this._db, d); }
  close() { this._db.close(); }
}

const origLoad = Module._load;
Module._load = function (r, p, m) {
  if (r === 'electron') return { app: { getPath: () => UD, getVersion: () => '1.0.0', isPackaged: true } };
  if (r === 'better-sqlite3') return Compat;
  return origLoad.call(this, r, p, m);
};
const require = createRequire(import.meta.url);
const dbMod = require(path.join(ROOT, 'electron/db.cjs'));
const licenseMod = require(path.join(ROOT, 'electron/license.cjs'));
const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.0.0', appInstallDir: path.join(TMP, 'app') };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-11-01';
const DB = path.join(UD, 'data', 'agri-plus.db');

// ── قاعدة بمخطط v1: نبنيها كاملة، ثم نشيل الأعمدة اللي الميجريشن بيضيفها ──
function makeV1Db(filePath) {
  const raw = new Compat(filePath);
  dbMod.applySchemaAndMigrations(raw);
  raw.prepare(`INSERT INTO representatives (id,name,phone,created_at,updated_at) VALUES ('r1','مندوب','0100',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO customers (id,name,phone,address,opening_balance,representative_id,created_at,updated_at) VALUES ('c1','أحمد','0111','',0,'r1',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO customers (id,name,phone,address,opening_balance,representative_id,created_at,updated_at) VALUES ('c2','سالم','0112','',0,'ghost-rep',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,10,?,?)`).run(D, D);
  raw.prepare(`INSERT INTO invoices (id,number,customer_id,customer_name,subtotal,discount,total,items_json,date,notes,created_at,updated_at) VALUES ('i1','INV-1','c1','أحمد',400,0,400,'[{"productId":"p1","productName":"مبيد","quantity":2,"unitPrice":200,"total":400}]',?,'',?,?)`).run(D, D, D);
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s1','ghost-rep','','[{"productId":"p1","productName":"مبيد","quantity":10,"unitPrice":150,"total":1500}]',1500,0,?,'',?)`).run(D, D);
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s2','r1','مندوب','[{"productId":"p1","productName":"مبيد","quantity":5,"unitPrice":150,"total":750}]',750,0,?,'',?)`).run(D, D);
  // مخطط أقدم: الأعمدة اللي الميجريشن بيضيفها مش موجودة
  for (const sql of [
    'ALTER TABLE stock_receipts DROP COLUMN total_value',
    'ALTER TABLE stock_receipts DROP COLUMN paid_amount',
    'ALTER TABLE customers DROP COLUMN opening_balance',
    'ALTER TABLE returns DROP COLUMN total_cost',
    'ALTER TABLE returns DROP COLUMN refund_amount'
  ]) raw.exec(sql);
  raw.close();
}

makeV1Db(DB);

await test('the fixture really is an older schema (the migration-added columns are gone)', () => {
  const raw = new Compat(DB);
  const cols = (t) => raw.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  console.log('      stock_receipts:', cols('stock_receipts').join(','), '| returns:', cols('returns').join(','));
  assert.ok(!cols('stock_receipts').includes('total_value'), 'total_value لسه موجود — مش مخطط أقدم');
  assert.ok(!cols('returns').includes('total_cost'), 'total_cost لسه موجود');
  raw.close();
});

// ── أرشيف بمخطط v1 يُبنى باليد: القاعدة القديمة كما هي + مانيفست يوصفها كما هي ──
// (ما ينفعش نبنيه بـcreateBackupArchive: هي بتفتح القاعدة الحية بـinitDatabase اللي بيطبّق
// الميجريشن، فالأرشيف بيطلع محدَّثاً — وده بالظبط اللي كان بيخفي العيب.)
const zip = path.join(TMP, 'v1.agpbackup');
function buildOlderSchemaArchive() {
  const zipUtil = require(path.join(ROOT, 'electron/zipUtil.cjs'));
  const crypto = require('node:crypto');
  const dbBuf = fs.readFileSync(DB);
  const rawDb = new Compat(DB, { readonly: true });
  const stats = dbMod.inspectDatabaseIntegrityAndStats(rawDb);
  rawDb.close();
  const manifest = {
    format: 'agpbackup',
    formatVersion: 1,
    backupId: 'v1-fixture',
    createdAt: '2026-11-01T09:00:00.000Z',
    reason: 'manual',
    isAuto: false,
    appVersion: '1.0.0',
    schemaVersion: stats.schemaVersion,
    companyName: stats.companyName || '',
    encrypted: false,
    sourceMachineIdHash: '',
    integrityVerified: true,
    foreignKeysVerified: true,
    tableCounts: stats.tableCounts,
    financialSummary: stats.financialSummary,
    hasLogo: false,
    attachments: [],
    files: { 'database/agri-plus.db': { sha256: crypto.createHash('sha256').update(dbBuf).digest('hex'), size: dbBuf.length } },
    complete: true
  };
  const buf = zipUtil.buildZipBuffer([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), compress: true },
    { name: 'database/agri-plus.db', data: dbBuf, compress: false }
  ]);
  fs.writeFileSync(zip, buf);
}

await test('an archive whose database has the older schema is built (no migration applied to it)', () => {
  buildOlderSchemaArchive();
  assert.ok(fs.existsSync(zip), 'الأرشيف مش موجود');
  const zipUtil = require(path.join(ROOT, 'electron/zipUtil.cjs'));
  const entries = zipUtil.readOwnArchive(fs.readFileSync(zip), { format: 'agpbackup', allowanceBytes: zipUtil.HARD_CEILING_BYTES });
  const inner = entries.get('database/agri-plus.db');
  fs.writeFileSync(path.join(TMP, 'inside.db'), inner);
  const inside = new Compat(path.join(TMP, 'inside.db'));
  const cols = inside.prepare('PRAGMA table_info(stock_receipts)').all().map((c) => c.name);
  inside.close();
  console.log('      أعمدة الأرشيف الداخلي:', cols.join(','));
  assert.ok(!cols.includes('total_value'), 'الأرشيف الداخلي فيه total_value — مش مخطط v1');
});

await test('restoring the older-schema backup succeeds instead of failing on "no such column"', async () => {
  // الأرقام قبل الاستعادة من القاعدة المصدر نفسها، عشان نقارن بعدها
  const src = new Compat(DB, { readonly: true });
  const beforeSales = Number(src.prepare('SELECT COALESCE(SUM(total),0) AS v FROM invoices').get().v);
  const beforeStock = Number(src.prepare('SELECT COALESCE(SUM(current_stock),0) AS v FROM products').get().v);
  src.close();
  const res = await arch.restoreBackupArchive(ctx, { filePath: zip, backupBeforeRestore: false });
  console.log('      restore success =', res.success, '| error =', String(res.error || '').slice(0, 200));
  assert.equal(res.success, true, 'النسخة القديمة اترفضت: ' + String(res.error || ''));
  const data = dbMod.loadAllData();
  assert.equal(data.invoices.length, 1, 'الفاتورة مش موجودة بعد الاستعادة');
  assert.equal(Number(data.invoices[0].total), 400);
  const c2 = data.customers.find((c) => c.id === 'c2');
  console.log('      رابط العميل المقطوع بعد الاستعادة =', JSON.stringify(c2 && c2.representativeId));
  assert.equal(String(c2?.representativeId || ''), '', 'الرابط المقطوع ما اتنضفش');
  const s1 = data.stockReceipts.find((r) => r.id === 's1');
  assert.equal(String(s1?.representativeId || ''), '', 'استلام المندوب المحذوف ما اتنضفش');
  const s2 = data.stockReceipts.find((r) => r.id === 's2');
  assert.equal(String(s2?.representativeId || ''), 'r1', 'رابط المندوب الحيّ اتغيّر');
  const afterSales = data.invoices.reduce((a, i) => a + Number(i.total || 0), 0);
  const afterStock = data.products.reduce((a, pr) => a + Number(pr.currentStock || 0), 0);
  console.log(`      المبيعات قبل/بعد = ${beforeSales} / ${afterSales} | المخزون قبل/بعد = ${beforeStock} / ${afterStock}`);
  assert.equal(afterSales, beforeSales, 'إجمالي الفواتير اتغيّر بالاستعادة');
  assert.equal(afterStock, beforeStock, 'المخزون اتغيّر بالاستعادة');
});

await test('the cleared links are named, and the unassigned receipts are counted once (not twice)', async () => {
  // النسخة نفسها اتنضفت وقت إنشائها، فالتسمية بتكون على الاستلامات غير المسندة
  const res = await arch.restoreBackupArchive(ctx, { filePath: zip, backupBeforeRestore: false });
  assert.equal(res.success, true, String(res.error || ''));
  const w = (res.warnings || []).join(' | ');
  console.log('      تحذيرات الاستعادة:', w.slice(0, 300));
  assert.match(w, /بلا مندوب/, 'الاستلامات غير المسندة مش مسمّاة');
  const unassignedMentions = (w.match(/استلام[^|]*بلا مندوب مربوط/g) || []).length;
  console.log('      عدد مرات ذكر الاستلامات غير المسندة =', unassignedMentions);
  assert.equal(unassignedMentions, 1, 'الإحصاء اتكرر (جمع تقريرين)');
});

await test('the guard itself, on a v1 database built here: valueKnown = false and the amount is named unreadable', () => {
  // قاعدة v1 مبنية باليد جوه الحالة — مش نسخة من DB بعد الاستعادة (اللي بقت محدَّثة)
  const v1 = path.join(TMP, 'v1db-standalone.db');
  makeV1Db(v1);
  const raw = new Compat(v1);
  const cols = raw.prepare('PRAGMA table_info(stock_receipts)').all().map((c) => c.name);
  assert.ok(!cols.includes('total_value'), 'قاعدة الحالة مش v1: total_value موجود');
  const cleared = dbMod.clearOrphanRepresentativeLinks(raw);
  raw.close();
  const un = cleared && cleared.unassignedReceipts;
  console.log('      unassignedReceipts =', JSON.stringify(un));
  assert.ok(un, 'مفيش تقرير استلامات غير مسندة');
  assert.equal(un.count, 1, 'عدد الاستلامات غير المسندة غلط');
  assert.equal(un.valueKnown, false, 'valueKnown طلع true على قاعدة مفيهاش العمود — صفر مخترع');
  const w = (dbMod.restoreLinkWarnings(cleared) || []).join(' | ');
  console.log('      تحذيرات قاعدة v1:', w.slice(0, 240));
  assert.match(w, /بإجمالي غير مقروء في هذه النسخة/, 'النص مش بيقول إن الإجمالي غير مقروء');
  assert.ok(!/بإجمالي 0\.00/.test(w), 'النص اخترع إجمالي 0.00');
});

try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
