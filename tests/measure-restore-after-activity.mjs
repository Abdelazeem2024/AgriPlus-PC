/**
 * قياس: هل الاسترجاع من ملف JSON بيترفض لمجرد إن فيه نشاط بعد النسخة؟
 *
 * السيناريو الطبيعي: المحل بيعمل نسخة، بيشتغل بعدها (سطر تدقيق واحد)، وبعدين بيرجع للنسخة.
 * بنقيس الحالتين: (أ) الملف زي ما البرنامج بيصدّره (فيه `__loadRevision`)،
 * (ب) نفس الملف بعد شيل `__loadRevision` — عشان نفصل سبب الرفض: مراجعة الشاشة ولا عدّ الجداول.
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
const date = now.slice(0, 10);
const customer = (id, name) => ({ id, name, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now });
const payload = {
  customers: [customer('c1', 'عميل أول')], representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
};

db.saveAllData(payload);
db.resignDbSeal(db.initDatabase());
const exported = JSON.parse(db.exportJson());

// نشاط واحد بعد النسخة: سطر تدقيق واحد بس (زي أي حفظ عادي بيسجّل سطر).
db.liveDatabase().prepare("INSERT INTO audit_logs (id, action, entity, entity_id, details, timestamp) VALUES ('aud-later', 'update', 'customer', 'c1', 'شغل بعد النسخة', ?)").run(now);
db.resignDbSeal(db.initDatabase());

const fileA = path.join(work, 'as-exported.json');
fs.writeFileSync(fileA, JSON.stringify(exported), 'utf8');
const fileB = path.join(work, 'without-load-revision.json');
const stripped = { ...exported };
delete stripped.__loadRevision;
fs.writeFileSync(fileB, JSON.stringify(stripped), 'utf8');

const run = async (filePath) => {
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath, backupBeforeRestore: false });
  return { success: !!(res && res.success), error: String((res && res.error) || '').slice(0, 180) };
};

const a = await run(fileA);
const b = await run(fileB);

// (ج) نشاط حقيقي: حفظ عادي بيضيف عميل ⇒ سطر تدقيق من مسار الحفظ نفسه.
const withExtra = { ...payload, customers: [...payload.customers, customer('c2', 'عميل تاني')] };
db.saveAllData(withExtra);
db.resignDbSeal(db.initDatabase());
const c = await run(fileB);

// (د) نسخة اتعملت بعد الشغل، وبعدها سطر تدقيق واحد.
const exportedNow = JSON.parse(db.exportJson());
delete exportedNow.__loadRevision;
const fileD = path.join(work, 'after-work.json');
fs.writeFileSync(fileD, JSON.stringify(exportedNow), 'utf8');
db.liveDatabase().prepare("INSERT INTO audit_logs (id, action, entity, entity_id, details, timestamp) VALUES ('aud-after', 'update', 'customer', 'c1', 'بعد النسخة', ?)").run(new Date().toISOString());
db.resignDbSeal(db.initDatabase());
const d = await run(fileD);

console.log(JSON.stringify({
  hasLoadRevisionInExport: '__loadRevision' in exported,
  a_asExported: a,
  b_withoutLoadRevision: b,
  c_after_normal_save_adding_customer: c,
  d_after_more_work: d,
}, null, 1));
