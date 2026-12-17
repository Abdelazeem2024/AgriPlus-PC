/**
 * الذرّية والرجوع — حارس حقيقي بيحقن فشل في نص الكتابة.
 *
 * التيست القديم رقم ١٢ في `tests/opening-inventory-test.mjs` كان بيدوّر على نصين في ملفين
 * (`database.transaction` و`setData(prevSnapshot)`) — يعني كان بيعدّ الذرّية والرجوع من غير
 * ما ينفّذ ولا واحد فيهم. الملف ده بينفّذهم: بيكتب على جدولين، بيفشّل التاني، وبعدين بيقرا
 * القرص وبيتأكد إن الأول رجع زي ما كان (صفر تغيير).
 *
 * النداء على `electron/db.cjs` الحقيقي (نفس محوّل الاختبارات: better-sqlite3 ⇒ node:sqlite)،
 * والفشل بيتحقن في طبقة القاعدة نفسها — من غير أي تعديل على `src` أو `electron`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

// ── محوّل better-sqlite3 (نفس سلوك tests/helpers/db-harness.mjs) + حقن فشل ──
const injection = { armed: false, pattern: /INSERT\s+(OR\s+REPLACE\s+)?INTO\s+invoices/i };
class FailingSqlite {
  constructor(file, options = {}) {
    this._db = new DatabaseSync(file, options.readonly ? { readOnly: true } : {});
    this._depth = 0;
  }
  pragma(sql, options = {}) {
    let rows = [];
    try { rows = this._db.prepare('PRAGMA ' + sql).all(); }
    catch { try { this._db.exec('PRAGMA ' + sql + ';'); } catch { /* advisory */ } return options && options.simple ? undefined : []; }
    if (options && options.simple) { const first = rows && rows[0]; return first ? Object.values(first)[0] : undefined; }
    return rows;
  }
  exec(sql) { return this._db.exec(sql); }
  prepare(sql) {
    const stmt = this._db.prepare(sql);
    if (!injection.armed || !injection.pattern.test(String(sql))) return stmt;
    // الجدول الأول اتكتب خلاص — هنا بنفشّل الكتابة على الجدول اللي بعده.
    return {
      run: () => { throw new Error('حقن فشل: الكتابة على invoices اتقطعت في نص المعاملة'); },
      get: (...a) => stmt.get(...a),
      all: (...a) => stmt.all(...a)
    };
  }
  close() { if (this._db) { this._db.close(); this._db = null; } }
  get open() { return !!this._db; }
  transaction(fn) {
    return (...args) => {
      const sp = 'sp_' + (this._depth++);
      this._db.exec('SAVEPOINT ' + sp);
      try { const out = fn(...args); this._db.exec('RELEASE ' + sp); return out; }
      catch (err) { try { this._db.exec('ROLLBACK TO ' + sp); this._db.exec('RELEASE ' + sp); } catch { /* ignore */ } throw err; }
      finally { this._depth--; }
    };
  }
}

// ── تحميل db.cjs الحقيقي على قاعدة مؤقتة ──
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-'));
const userData = path.join(work, 'userData');
fs.mkdirSync(userData, { recursive: true });
const electronStub = { app: { getPath: () => userData, getName: () => 'agri-plus', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => ROOT }, ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {} };
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return electronStub;
  if (request === 'better-sqlite3') return FailingSqlite;
  return originalLoad.apply(this, arguments);
};
let db;
try { db = require(path.join(ROOT, 'electron', 'db.cjs')); }
finally { Module._load = originalLoad; }
db.initDatabase();

const NOW = '2026-12-09T09:00:00.000Z';
const payload = (customerName, invoiceNumber) => ({
  products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: NOW, updatedAt: NOW }],
  customers: [{ id: 'c1', name: customerName, phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
  representatives: [],
  invoices: [{ id: 'i1', number: invoiceNumber, customerId: 'c1', customerName, items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }], subtotal: 200, discount: 0, total: 200, notes: '', date: '2026-12-09', createdAt: NOW, updatedAt: NOW }],
  returns: [], collections: [], repPayments: [], payments: [], representativeReturns: [], stockReceipts: [], stockMovements: [],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: '', date: '2026-11-01', seq: 1, createdAt: NOW }],
  openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [],
  settings: { name: 'محل', currency: 'ج.م', hasProfitPassword: false }
});

const counts = () => {
  const d = db.loadAllData();
  return { customers: (d.customers || []).length, invoices: (d.invoices || []).length, customerName: (d.customers || [])[0] ? d.customers[0].name : null, invoiceNumber: (d.invoices || [])[0] ? d.invoices[0].number : null };
};

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── ١) الأساس: كتابة ناجحة (ضابط) ──
test('ضابط: حفظ ناجح ⇒ الاتنين مكتوبين (عميل + فاتورة)', () => {
  injection.armed = false;
  const r = db.saveAllData(payload('مزارع', 'INV-1'), { replaceAll: true, fullRestore: true });
  assert.equal(r && r.success, true, 'الحفظ السليم فشل: ' + JSON.stringify(r).slice(0, 200));
  const c = counts();
  assert.deepEqual(c, { customers: 1, invoices: 1, customerName: 'مزارع', invoiceNumber: 'INV-1' });
});

// ── ٢) الفشل في نص الكتابة: العميل اتكتب، الفاتورة فشلت ⇒ لازم يرجع زي ما كان ──
test('فشل في نص الكتابة ⇒ صفر تغيير على القرص (مفيش نص-كتابة)', () => {
  const before = counts();
  injection.armed = true;
  let threw = false, res = null, errMsg = '';
  try { res = db.saveAllData(payload('اسم جديد', 'INV-2'), { replaceAll: true, fullRestore: true }); }
  catch (e) { threw = true; errMsg = String(e && e.message || e); }
  // لازم الفشل يكون من الحقن نفسه — مش رفض تحقق قبل أي كتابة (وإلا التيست بيعدّي على الفاضي).
  const fromInjection = /حقن فشل/.test(errMsg) || JSON.stringify(res || {}).includes('حقن فشل');
  assert.ok(fromInjection, `الفشل مش من الحقن — يعني مفيش كتابة اتجرّبت أصلاً: رمى=${threw} · ${errMsg || JSON.stringify(res).slice(0, 160)}`);
  injection.armed = false;
  const after = counts();
  assert.deepEqual(after, before,
    `القرص اتغيّر بعد فشل في نص المعاملة: قبل=${JSON.stringify(before)} بعد=${JSON.stringify(after)} (رمى=${threw} · نتيجة=${JSON.stringify(res).slice(0, 120)})`);
  assert.ok(threw || (res && res.success === false), 'الفشل المحقون ما ظهرش كفشل — الحارس مش بيقيس حاجة');
});

// ── ٣) وبعد الفشل، حفظ سليم تاني لازم ينجح (القاعدة مش مقفولة) ──
test('بعد الفشل: حفظ سليم بيكتب الاتنين (المعاملة اتقفلت نضيفة)', () => {
  injection.armed = false;
  const r = db.saveAllData(payload('مزارع تاني', 'INV-3'), { replaceAll: true, fullRestore: true });
  assert.equal(r && r.success, true, 'الحفظ بعد الفشل فشل: ' + JSON.stringify(r).slice(0, 200));
  const c = counts();
  assert.equal(c.customers, 1);
  assert.equal(c.invoices, 1);
  assert.equal(c.invoiceNumber, 'INV-3');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log(`  ✅ ${name}`); passed += 1; }
  catch (e) { console.log(`  ❌ ${name}\n     ${e.message}`); failed += 1; }
}
console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
try { db.closeDb && db.closeDb(); } catch { /* ignore */ }
if (failed > 0) process.exit(1);
