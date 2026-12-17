/**
 * بند الاسترجاع بعد نشاط (١٦ ديسمبر) — «الاسترجاع مرفوض لمجرد إن فيه شغل بعد النسخة».
 *
 * المقاس على البناء المسلَّم `04a47638`: المحل بيعمل نسخة JSON، بيشتغل بعدها حفظ عادي واحد
 * (بيضيف عميل ⇒ سطر تدقيق)، وبيرجع للنسخة ⇒ **الاسترجاع كله مرفوض**:
 * «عدم تطابق البيانات بعد الاستعادة: جدول auditLogs: متوقع 0، الفعلي 1».
 * سجل التدقيق append-only، والحفظ ما بيحذفش منه صفاً غائباً عن الحمولة، فالعدّ بعدد ثابت بيسقط
 * استعادة سليمة. القاعدة: السجل ما بيتقارنش، وباقي الجداول (شغل المستخدم) لسه بتتقارن بالحرف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { SqliteCompat } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-after-activity-'));
const userDataDir = path.join(work, 'userData');
fs.mkdirSync(userDataDir, { recursive: true });
const stub = {
  app: { getPath: () => userDataDir, getName: () => 'agri', getVersion: () => '1.7.40', isPackaged: false, getAppPath: () => ROOT },
  ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
};
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return stub;
  if (request === 'better-sqlite3') return SqliteCompat;
  return origLoad.apply(this, arguments);
};
const db = require(path.join(ROOT, 'electron', 'db.cjs'));
const backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));

const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'MACHINE-ONE' }, userDataDir, appVersion: '1.7.40' };
const now = new Date().toISOString();
const customer = (id, name) => ({ id, name, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now });
const payload = (customers) => ({
  customers, representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

db.saveAllData(payload([customer('c1', 'عميل أول')]));
db.resignDbSeal(db.initDatabase());
const backupFile = path.join(work, 'backup.json');
fs.writeFileSync(backupFile, db.exportJson(), 'utf8');

// شغل بعد النسخة: حفظ عادي واحد بيضيف عميل (وبيسجّل سطر تدقيق من مسار الحفظ).
db.saveAllData(payload([customer('c1', 'عميل أول'), customer('c2', 'عميل تاني')]));
db.resignDbSeal(db.initDatabase());
// سطر تدقيق واحد كمان — زي أي عملية بتحفظ بعد النسخة.
db.liveDatabase().prepare("INSERT INTO audit_logs (id, action, entity, entity_id, details, timestamp) VALUES ('aud-later', 'update', 'customer', 'c1', 'شغل بعد النسخة', ?)").run(new Date().toISOString());
db.resignDbSeal(db.initDatabase());
const beforeRestore = db.loadAllData().customers.length;
const auditBefore = Number(db.liveDatabase().prepare('SELECT COUNT(*) AS n FROM audit_logs').get()?.n || 0);

const restore = await backupArchive.restoreBackupArchive(ctx, { filePath: backupFile, backupBeforeRestore: false });

await test('نسخة، شغل بعدها، استرجاع ⇒ الاسترجاع بينجح', () => {
  assert.equal(beforeRestore, 2, 'التجهيز ما زادش عميل — القياس مش بيقيس شغل بعد النسخة');
  assert.equal(restore && restore.success, true, 'الاسترجاع اترفض بعد شغل عادي: ' + JSON.stringify(restore).slice(0, 260));
});

await test('وبيرجّع بيانات النسخة بالحرف (العميل الزيادة اختفى)', () => {
  const customers = db.loadAllData().customers;
  assert.equal(customers.length, 1, 'عدد العملاء بعد الاسترجاع غلط: ' + customers.length);
  assert.equal(customers[0].id, 'c1');
});

await test('سطر التدقيق اللي بعد النسخة مش بيرفض الاسترجاع', () => {
  assert.ok(auditBefore >= 1, 'التجهيز ما سجّلش سطر تدقيق');
  assert.equal(restore && restore.success, true, 'سجل التدقيق رفض استعادة سليمة');
});

await test('والسطر اللي بيتشال من السجل بيتقال في نتيجة الاستعادة (مش صامت)', () => {
  const text = JSON.stringify(restore?.warnings || restore || {});
  assert.match(text, /سجل التدقيق/, 'الاستعادة شالت سطور تدقيق بلا ما تقول: ' + text.slice(0, 200));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
