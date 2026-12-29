/**
 * tip25 — مسار الاستيراد (زر الاستيراد، db.importJson) ومسار الأرشيف، بروابط مكسورة.
 *
 * قبل: فاتورة بتشير لعميل مش موجود في الملف عبر `importJson` كانت ترجع success:true وتُكتب
 * بصمت، والتحذيرات (استلام بلا مندوب / مستند لمندوب محذوف) كانت على مسار الأرشيف وحده.
 * وكمان النسخة كانت لسه بتُرفض كلها بسبب عميل مربوط بمندوب محذوف — وده مخالف لحكم د8.
 *
 * بعد: العميل الناقص يُرفض قبل أي كتابة في المسارين، والتحذيرات تُقال في الاستيراد كمان،
 * وعلاقة العميل بالمندوب المحذوف تُفرَّغ وتُسمّى والنسخة تُستعاد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'importlinks-'));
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

// مجلد المستخدم بيتغيّر في آخر اختبار، فالـmock بيقرأ المتغيّر لا القيمة المجمّدة
let activeUserData = UD;
const origLoad = Module._load;
Module._load = function (r, p, m) {
  if (r === 'electron') return { app: { getPath: () => activeUserData, getVersion: () => '1.7.6', isPackaged: true } };
  if (r === 'better-sqlite3') return Compat;
  return origLoad.call(this, r, p, m);
};
const require = createRequire(import.meta.url);
const dbMod = require(path.join(ROOT, 'electron/db.cjs'));
const licenseMod = require(path.join(ROOT, 'electron/license.cjs'));
const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.7.6', appInstallDir: path.join(TMP, 'app') };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-12-09';
function payload(over = {}) {
  return {
    customers: [{ id: 'c1', name: 'أحمد', phone: '0100', address: '', openingBalance: 0, createdAt: D, updatedAt: D }],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 10, createdAt: D, updatedAt: D }],
    invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: [], inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial' }, trialStart: D,
    ...over
  };
}
const invoiceFor = (customerId) => ({
  id: 'i1', number: 'INV-1', customerId, customerName: 'أحمد', date: D, subtotal: 400, discount: 0, total: 400,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }], createdAt: D, updatedAt: D
});
const receiptFor = (representativeId) => ({
  id: 's1', number: 'SR-1', date: D, representativeId,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitPrice: 150, total: 1500 }], totalValue: 1500, createdAt: D, updatedAt: D
});

// ── 1. زر الاستيراد: فاتورة لعميل مش موجود في الملف ──
await test('importJson refuses an invoice whose customer is missing, before writing anything', () => {
  const before = dbMod.loadAllData().invoices.length;
  const res = dbMod.importJson(JSON.stringify(payload({ invoices: [invoiceFor('ghost')] })), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  console.log('      الرسالة:', String(res.message || res.error || '').slice(0, 200));
  assert.equal(res.success, false, 'الاستيراد نجح على فاتورة بلا عميل');
  const msg = String(res.message || res.error || '');
  assert.match(msg, /الفواتير/, 'مش بتسمّي المستند');
  assert.match(msg, /العميل/, 'مش بتسمّي الحقل');
  assert.match(msg, /1 صف/, 'مش بتقول العدد');
  assert.equal(dbMod.loadAllData().invoices.length, before, 'الاستيراد كتب حاجة رغم الرفض');
});

// ── 2. زر الاستيراد: استلام بلا مندوب ──
await test('importJson names the unassigned receipt in its warnings', () => {
  const res = dbMod.importJson(JSON.stringify(payload({ stockReceipts: [receiptFor('')] })), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res.success, true, String(res.message || ''));
  const w = (res.warnings || []).join(' | ');
  console.log('      التحذيرات:', w.slice(0, 220));
  assert.match(w, /بلا مندوب/, 'الاستيراد ساكت عن الاستلام غير المسند');
  assert.match(w, /1500\.00/, 'مش بيسمّي القيمة');
});

// ── 3. زر الاستيراد: استلام لمندوب محذوف ──
await test('importJson clears an orphan representative link and names it', () => {
  const res = dbMod.importJson(JSON.stringify(payload({ stockReceipts: [receiptFor('ghost')] })), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res.success, true, String(res.message || ''));
  const w = (res.warnings || []).join(' | ');
  console.log('      التحذيرات:', w.slice(0, 220));
  assert.match(w, /كان يشير إلى مندوب محذوف/, 'الرابط المقطوع مش مسمّى');
  const saved = dbMod.loadAllData().stockReceipts.find((r) => r.id === 's1');
  assert.equal(String(saved?.representativeId || ''), '', 'الرابط المقطوع ما اتنضفش');
});

// ── 4. الأرشيف: عميل مربوط بمندوب محذوف — تُستعاد وتُسمّى، مش تترفض ──
await test('archive restore clears a customer link to a deleted representative instead of refusing the backup (d8)', async () => {
  // قاعدة فيها عميل رابطه مندوب مش موجود — مجلد مستخدم مستقل عشان ما يتلخبطش مع استيرادات فوق
  const UD2 = path.join(TMP, 'ud2');
  fs.mkdirSync(path.join(UD2, 'data'), { recursive: true });
  try { dbMod.closeDb(); } catch { /* ignore */ }
  activeUserData = UD2;
  const dbPath = path.join(UD2, 'data', 'agri-plus.db');
  const raw = new Compat(dbPath);
  dbMod.applySchemaAndMigrations(raw);
  raw.prepare(`INSERT INTO customers (id,name,phone,address,opening_balance,representative_id,created_at,updated_at) VALUES ('c1','سالم','0111','',0,'',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,0,?,?)`).run(D, D);
  raw.close();

  const zip = path.join(TMP, 'orphan-rep.agpbackup');
  const ctx2 = { ...ctx, userDataDir: UD2 };
  // إنشاء النسخة نفسها بيرفض قاعدة فيها رابط مندوب مقطوع (فحص العلاقات على اللقطة) — وده
  // مسار تاني، مش المطلوب هنا. فالنسخة تُنشأ نضيفة ثم يُحقن الرابط داخل قاعدتها في الأرشيف،
  // بلا تغيير في الأعداد ولا في المبالغ، عشان المانيفست يفضل صادقاً.
  const cleanZip = path.join(TMP, 'clean.agpbackup');
  const c = await arch.createBackupArchive(ctx2, { destFilePath: cleanZip });
  assert.equal(c.success, true, String(c.error || ''));
  const zipUtil = require(path.join(ROOT, 'electron/zipUtil.cjs'));
  const crypto = require('node:crypto');
  const outer = zipUtil.readOwnArchive(fs.readFileSync(cleanZip), { format: arch.ARCHIVE_FORMAT, allowanceBytes: zipUtil.HARD_CEILING_BYTES });
  const dbBuf = outer.get('database/agri-plus.db');
  assert.ok(dbBuf && dbBuf.length > 0, 'قاعدة البيانات مش جوه الأرشيف');
  const patchPath = path.join(TMP, 'patch.db');
  fs.writeFileSync(patchPath, dbBuf);
  const patchDb = new Compat(patchPath);
  patchDb.prepare("UPDATE customers SET representative_id = 'ghost' WHERE id = 'c1'").run();
  patchDb.close();
  const patchedDb = fs.readFileSync(patchPath);
  const manifest = JSON.parse(outer.get('manifest.json').toString('utf8'));
  const dbKey = Object.keys(manifest.files || {}).find((k) => k.endsWith('agri-plus.db')) || 'database/agri-plus.db';
  manifest.files[dbKey] = {
    ...(manifest.files[dbKey] || {}),
    size: patchedDb.length,
    sha256: crypto.createHash('sha256').update(patchedDb).digest('hex')
  };
  const rebuilt = [{ name: 'manifest.sha256', data: Buffer.from(arch.manifestDigestOf(manifest) + '\n', 'utf8'), compress: true }];
  for (const [name, buf] of outer.entries()) {
    if (name === 'manifest.sha256') continue;
    if (name === 'manifest.json') rebuilt.push({ name, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), compress: true });
    else if (name === 'database/agri-plus.db') rebuilt.push({ name, data: patchedDb, compress: false });
    else rebuilt.push({ name, data: buf, compress: false });
  }
  fs.writeFileSync(zip, zipUtil.buildZipBuffer(rebuilt));
  const insp = await arch.inspectBackupArchive(ctx2, zip);
  assert.match((insp.warnings || []).join(' | '), /عميل كان مربوطاً بمندوب محذوف/, 'الفحص المسبق مش بيسمّي العميل');

  const res = await arch.restoreBackupArchive(ctx2, { filePath: zip, backupBeforeRestore: false });
  console.log('      نتيجة الاستعادة:', res.success, '|', String(res.error || '').slice(0, 160));
  assert.equal(res.success, true, 'النسخة اترفضت بسبب رابط مندوب — مخالف لد8');
  assert.match((res.warnings || []).join(' | '), /عميل كان مربوطاً بمندوب محذوف/, 'الاستعادة ما سمّتش العميل');
  const cust = dbMod.loadAllData().customers.find((x) => x.id === 'c1');
  assert.equal(String(cust?.representativeId || ''), '', 'رابط العميل ما اتنضفش بعد الاستعادة');
});

try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
