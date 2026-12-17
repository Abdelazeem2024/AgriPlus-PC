/**
 * tip25 — رفض النسخة ذات العلاقة المكسورة كان يسمّي أسماء جداول إنجليزية، وفي مسار الأرشيف
 * ما كانش يسمّي حاجة أصلاً: «قاعدة البيانات داخل النسخة تحتوي أخطاء في العلاقات المرجعية».
 * المحل يقف على نسخة مرفوضة وما يعرفش أي مستند ولا أي حقل ولا كام صف.
 *
 * بعد: رسالة واحدة (integrityRefusalMessage) يقرأها المساران، تسمّي المستند بالعربي، والحقل
 * اللي فيه الوصلة («العميل» / «المندوب»)، والعدد، ونموذجاً من معرّفات الصفوف.
 * الضابط: نفس الملف بأبيه موجود → يُستعاد بنجاح (الرفض مش شامل).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'refusal-'));
const USER_DATA = path.join(TMP, 'userData');
fs.mkdirSync(USER_DATA, { recursive: true });

function CompatClass() {
  return class Compat {
    constructor(filePath, options = {}) { this._db = new DatabaseSync(filePath, { readOnly: !!options.readonly }); }
    exec(sql) { return this._db.exec(sql); }
    pragma(stmt, options = {}) {
      const rows = this._db.prepare(`PRAGMA ${stmt}`).all();
      if (options.simple) return rows.length ? Object.values(rows[0])[0] : undefined;
      return rows;
    }
    prepare(sql) {
      const st = this._db.prepare(sql.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, ':$1'));
      const wrap = (args) => (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && !(args[0] instanceof Uint8Array))
        ? [Object.fromEntries(Object.entries(args[0]).map(([k, v]) => [k, v === undefined ? null : v]))]
        : args.map((a) => (a === undefined ? null : a));
      return { run: (...a) => st.run(...wrap(a)), get: (...a) => st.get(...wrap(a)), all: (...a) => st.all(...wrap(a)) };
    }
    transaction(fn) {
      return (...args) => {
        this._db.exec('BEGIN IMMEDIATE');
        try { const r = fn(...args); this._db.exec('COMMIT'); return r; }
        catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
      };
    }
    async backup(dest) { return nodeSqliteBackup(this._db, dest); }
    close() { this._db.close(); }
  };
}
const Compat = CompatClass();

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return { app: { getPath: (k) => (k === 'userData' ? USER_DATA : USER_DATA), getVersion: () => '1.7.6', isPackaged: true } };
  }
  if (request === 'better-sqlite3') return Compat;
  return origLoad.call(this, request, parent, isMain);
};

const require = createRequire(import.meta.url);
const dbMod = require(path.join(ROOT, 'electron', 'db.cjs'));
const licenseMod = require(path.join(ROOT, 'electron', 'license.cjs'));
const backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));

const ctx = { dbMod, licenseMod, userDataDir: USER_DATA, appVersion: '1.7.6', appInstallDir: path.join(TMP, 'app') };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-12-09';
function payloadWithCustomer(customerId) {
  return {
    customers: customerId ? [{ id: customerId, name: 'أحمد', phone: '0100', address: '', openingBalance: 0, createdAt: D, updatedAt: D }] : [],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 100, createdAt: D, updatedAt: D }],
    invoices: [{
      id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', date: D,
      subtotal: 400, discount: 0, total: 400,
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }],
      createdAt: D, updatedAt: D
    }],
    collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: [], inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial' }, trialStart: D
  };
}

// ── 1. المسار الفعلي: ملف JSON فيه فاتورة لعميل غير موجود في الملف ──
await test('JSON restore refuses an invoice whose customer is missing — and names the document, the field and the count', async () => {
  const file = path.join(TMP, 'orphan-invoice.json');
  fs.writeFileSync(file, JSON.stringify(payloadWithCustomer(null), null, 2), 'utf8');
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath: file, backupBeforeRestore: false });
  assert.equal(res.success, false, 'الاستعادة لا تنجح على علاقة مكسورة');
  const err = String(res.error || '');
  console.log('      رسالة الرفض:', err);
  assert.match(err, /الفواتير/, 'تسمّي المستند بالعربي');
  assert.match(err, /العميل/, 'تسمّي الحقل اللي فيه الوصلة');
  assert.match(err, /1 صف/, 'تقول العدد');
  assert.doesNotMatch(err, /\binvoices\b/, 'ما تسرّبش اسم الجدول الإنجليزي');
  assert.doesNotMatch(err, /\bcustomers\b/, 'ما تسرّبش اسم الجدول الأب الإنجليزي');
  assert.notEqual(err.trim(), 'قاعدة البيانات داخل النسخة تحتوي أخطاء في العلاقات المرجعية', 'مش الجملة العامة بلا اسم');
});

// ── 2. الضابط: نفس الملف وعميله موجود ──
await test('control: the same file with its customer present restores cleanly', async () => {
  const file = path.join(TMP, 'clean.json');
  fs.writeFileSync(file, JSON.stringify(payloadWithCustomer('c1'), null, 2), 'utf8');
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath: file, backupBeforeRestore: false });
  assert.equal(res.success, true, 'ملف سليم يُستعاد: ' + String(res.error || ''));
});

// ── 3. الرسالة نفسها كوحدة: حقل + عدد + نموذج، وبلا أسماء جداول إنجليزية ──
// قرار مسمّى (PC-032، ١٤ ديسمبر): الصف اليتيم **ما يمنعش** النسخة/الاستعادة — اللي بيمنع تلف
// القاعدة نفسه. فالرسالة اللي بتسمّي العلاقة المكسورة بقت **تحذير** (`orphanRowsWarning`) مش رفض.
// القياس هنا على الرسالة اللي المحل بيشوفها فعلاً في المسار ده.
await test('تحذير العلاقة المكسورة بيسمّي الجدول والحقل والعدد والعينة بالعربي', () => {
  const stats = {
    integrityOk: true,
    integrityMessage: 'ok',
    foreignKeysOk: false,
    foreignKeyOrphans: [
      { table: 'invoices', column: 'customer_id', references: 'customers', orphanRows: 3, sample: [{ child_id: 'i7' }, { child_id: 'i8' }] },
      { table: 'stock_receipts', column: 'representative_id', references: 'representatives', orphanRows: 2, sample: [{ child_id: 's1' }] }
    ]
  };
  const msg = backupArchive.orphanRowsWarning(stats) || '';
  console.log('      التحذير:', msg);
  assert.match(msg, /الفواتير: 3 صف/, 'التحذير مش بيسمّي عدد صفوف الفواتير: ' + msg);
  assert.match(msg, /عميل محذوف/, 'التحذير مش بيسمّي إن العميل محذوف: ' + msg);
  assert.match(msg, /استلامات البضاعة: 2 صف/, 'التحذير مش بيسمّي عدد صفوف الاستلامات: ' + msg);
  assert.match(msg, /مندوب محذوف/, 'التحذير مش بيسمّي إن المندوب محذوف: ' + msg);
  assert.match(msg, /i7/, 'التحذير مش بيسمّي عينة الصفوف: ' + msg);
  assert.doesNotMatch(msg, /\binvoices\b|\bstock_receipts\b|\brepresentatives\b/, 'التحذير بيطبع أسماء جداول إنجليزية');
});

await test('رسالة الرفض بتسمّي تلف القاعدة نفسه (اللي فعلاً بيمنع)', () => {
  const msg = backupArchive.integrityRefusalMessage({ integrityOk: false, integrityMessage: 'database disk image is malformed', foreignKeysOk: true, foreignKeyOrphans: [] });
  assert.match(msg, /فحص السلامة/, 'الرسالة مش بتقول إن ده فحص سلامة: ' + msg);
  assert.match(msg, /malformed/, 'الرسالة مش بتسمّي سبب التلف: ' + msg);
});

// ── 4. الربط: مسار الأرشيف يستخدم نفس الرسالة المسماة، لا جملة عامة ──
await test('archive restore path calls the named message, not the bare sentence', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'backupArchive.cjs'), 'utf8');
  const bare = src.match(/'قاعدة البيانات داخل النسخة تحتوي أخطاء في العلاقات المرجعية'/g) || [];
  assert.equal(bare.length, 0, 'الجملة العامة بلا اسم اختفت من المصدر');
  assert.match(src, /أخطاء في العلاقات المرجعية — \$\{integrityRefusalMessage\(stagedStats\)\}/, 'مسار الأرشيف يبني رفضه من الرسالة المسماة');
});

try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
