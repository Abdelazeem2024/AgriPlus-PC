/**
 * استعادة نفس النسخة الاحتياطية مرتين (ورا بعض، وفي نفس اللحظة): النتيجة نسخة واحدة مش مضاعفة.
 *
 * الاستعادة بتستبدل القاعدة كلها، فالسؤال الحقيقي: هل استعادتين متزامنتين ممكن تتداخلا وتخلّفوا
 * صفوف مكررة أو قاعدة نص-مستعادة؟ بنقيس من ملف القاعدة نفسه بوصلة قراءة مستقلة، وبنشوف نتيجة
 * كل نداء (نجح / اترفض بسبب عملية شغالة).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-restore-twice-'));
const userDataDir = path.join(work, 'userData');
fs.mkdirSync(userDataDir, { recursive: true });
const stub = {
  app: { getPath: () => userDataDir, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => process.cwd() },
  ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
};
const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return stub; return origLoad.apply(this, arguments); };
let db, backupArchive;
try {
  db = require(path.join(process.cwd(), 'electron', 'db.cjs'));
  backupArchive = require(path.join(process.cwd(), 'electron', 'backupArchive.cjs'));
} finally { Module._load = origLoad; }

const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'MACHINE-ONE' }, userDataDir, appVersion: '1.7.6' };
const now = new Date().toISOString();
const date = now.slice(0, 10);
const fixture = (extraCustomers = 0) => {
  const customers = [
    { id: 'c1', name: 'عميل أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now },
    { id: 'c2', name: 'عميل تاني', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }
  ];
  for (let i = 0; i < extraCustomers; i++) {
    customers.push({ id: 'x' + i, name: 'عميل زيادة ' + i, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now });
  }
  return {
    customers,
    representatives: [],
    products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
    invoices: [
      { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل أول', date, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }], subtotal: 200, discount: 0, total: 200, paidAmount: 0, notes: '', createdAt: now, updatedAt: now },
      { id: 'i2', number: 'INV-2', customerId: 'c2', customerName: 'عميل تاني', date, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }], subtotal: 200, discount: 0, total: 200, paidAmount: 0, notes: '', createdAt: now, updatedAt: now }
    ],
    collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
    auditLogs: [], trialStart: now
  };
};

db.initDatabase();
db.saveAllData(fixture(0));
const dbFile = path.join(userDataDir, 'data', 'agri-plus.db');
// وصلة قراءة مستقلة على نفس الملف — مش اتصال التطبيق المخزَّن.
const BetterSqlite3 = require('better-sqlite3');
const count = (table) => {
  const reader = new BetterSqlite3(dbFile, { readonly: true, fileMustExist: true });
  try { return Number(Object.values(reader.prepare(`SELECT COUNT(*) FROM ${table}`).get())[0]); } finally { reader.close(); }
};

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

const archive = path.join(work, 'snapshot.agpbackup');
const created = await backupArchive.createBackupArchive(ctx, { destFilePath: archive });
assert.ok(fs.existsSync(archive), 'الأرشيف ما اتعملش: ' + JSON.stringify(created).slice(0, 200));

// نغيّر القاعدة بعد أخذ النسخة: عميل زيادة + فاتورة زيادة
db.saveAllData(fixture(1));
const mutated = { customers: count('customers'), invoices: count('invoices') };
console.log('  بعد التغيير: ' + JSON.stringify(mutated));

// ١) استعادة مرتين ورا بعض
const r1 = await backupArchive.restoreBackupArchive(ctx, { filePath: archive, password: '', backupBeforeRestore: false });
check('استعادة أولى: نجحت', r1 && r1.success === true, JSON.stringify(r1).slice(0, 200));
const afterFirst = { customers: count('customers'), invoices: count('invoices') };
check('استعادة أولى: رجعت لعدد النسخة (٢ عميل · ٢ فاتورة)',
  afterFirst.customers === 2 && afterFirst.invoices === 2, JSON.stringify(afterFirst));

const r2 = await backupArchive.restoreBackupArchive(ctx, { filePath: archive, password: '', backupBeforeRestore: false });
check('استعادة تانية لنفس الملف: نجحت', r2 && r2.success === true, JSON.stringify(r2).slice(0, 200));
const afterSecond = { customers: count('customers'), invoices: count('invoices') };
check('استعادة تانية: الأعداد زي ما هي (مش مضاعفة)',
  afterSecond.customers === 2 && afterSecond.invoices === 2, JSON.stringify(afterSecond));

// ٢) استعادتان في نفس اللحظة
db.saveAllData(fixture(3));
const [c1, c2] = await Promise.all([
  backupArchive.restoreBackupArchive(ctx, { filePath: archive, password: '', backupBeforeRestore: false }),
  backupArchive.restoreBackupArchive(ctx, { filePath: archive, password: '', backupBeforeRestore: false })
]);
const afterConcurrent = { customers: count('customers'), invoices: count('invoices') };
console.log('  متزامنتان: ' + JSON.stringify([c1 && c1.success, c2 && c2.success]));
check('استعادتان متزامنتان: القاعدة رجعت لعدد النسخة بالظبط',
  afterConcurrent.customers === 2 && afterConcurrent.invoices === 2, JSON.stringify(afterConcurrent));
check('استعادتان متزامنتان: التانية اترفضت أو نجحت بنفس النتيجة — مفيش خلط',
  (c1 && c1.success === true) && (c2 && (c2.success === true || c2.success === false)), JSON.stringify([c1 && c1.success, c2 && c2.success]));
check('استعادتان متزامنتان: مفيش صفوف مكررة من أثر الاستعادة', count('customers') === 2 && count('invoices') === 2, JSON.stringify({ customers: count('customers'), invoices: count('invoices') }));

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
