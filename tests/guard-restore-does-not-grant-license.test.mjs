/**
 * PC-006 (قرار المالك ١٥ ديسمبر): «نسخة احتياطية مصنوعة تزرع صف ترخيص لأن إثبات نفس الجهاز ذاتي الحساب».
 *
 * العيب: قرار «النسخة دي من نفس الجهاز؟» كان مقارنة بين بصمتين بيحسبهم البرنامج من العتاد
 * (`sha256(hostname|platform|arch|cpuModel|totalMem)`). أي جهازين بنفس المواصفات (أو نفس صورة
 * ويندوز) بيطلّعوا نفس البصمة، فالنسخة الاحتياطية اللي جاية من جهاز تاني كانت بتُقبل كأنها من
 * نفس الجهاز، وصف الترخيص اللي جواها بيتزرع على الجهاز الجديد.
 *
 * الإصلاح: بصمة الجهاز بقت هوية عشوائية ١٢٨ بت محفوظة مشفّرة (DPAPI)، فجهازين على نفس العتاد
 * ليهم بصمتين مختلفتين. الحارس ده بيقيس النتيجة على مسار الاستعادة الحقيقي:
 * نسخة متاخدة على جهاز أ ⇒ استعادة على جهاز ب ⇒ صف الترخيص **ما بيتزرعش**.
 *
 * أحمر على 79ff64ea25fe: هناك مفيش هوية، فالبصمتان واحدة والصف بيتزرع مفعّلاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { SqliteCompat } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-pc006-'));
const userDataDir = path.join(work, 'userData');
fs.mkdirSync(userDataDir, { recursive: true });

const stub = {
  app: { getPath: () => userDataDir, getName: () => 'agri-plus', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => ROOT },
  ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
};
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return stub;
  if (request === 'better-sqlite3') return SqliteCompat;
  return origLoad.apply(this, arguments);
};
let db, backupArchive, lic, identityMod;
try {
  db = require(path.join(ROOT, 'electron', 'db.cjs'));
  backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));
  lic = require(path.join(ROOT, 'electron', 'license.cjs'));
  try { identityMod = require(path.join(ROOT, 'electron', 'deviceIdentity.cjs')); } catch { identityMod = null; }
} finally { Module._load = origLoad; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// بصمة «جهاز»: على الجديد هوية عشوائية في مجلد خاص بكل جهاز؛ على القديم مفيش هوية أصلاً،
// فالاتنين بيطلعوا نفس بصمة العتاد — وده بالظبط العيب اللي الحارس بيقيسه.
const idOf = (dir) => {
  if (typeof lic.configureDeviceIdentity !== 'function' || !identityMod) return lic.getMachineId();
  lic.configureDeviceIdentity(identityMod.makeStore(dir));
  return lic.getMachineId();
};
const idA = idOf(path.join(work, 'device-a'));
const idB = idOf(path.join(work, 'device-b'));
console.log('  جهاز أ:', idA, '· جهاز ب:', idB);
eq('١) جهازان على نفس العتاد ⇒ بصمتان مختلفتان', idA !== idB, true);
const legacyFn = typeof lic.legacyMachineId === 'function' ? lic.legacyMachineId : null;
eq('٢) والبصمة مش مشتقة من العتاد', !legacyFn || idA !== legacyFn(), true);

// ── المسار الحقيقي: أرشيف على جهاز أ، استعادة على جهاز ب ─────────────────────────────────
const now = new Date().toISOString();
const date = now.slice(0, 10);
const fixture = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 1, unitPrice: 200, total: 200, costAtSale: 100 }], subtotal: 200, discount: 0, total: 200, notes: '', createdAt: now, updatedAt: now }],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
};

db.initDatabase();
db.saveAllData(fixture);
try { db.resignDbSeal(db.initDatabase()); } catch { /* البناء القديم بلا ختم */ }
// جهاز أ: ترخيص مدفوع مفعّل بكوده على بصمة جهاز أ
db.initDatabase().prepare("UPDATE license SET activated=1, type='permanent', machine_id=?, license_code='AP-PAID-A', activated_at=? WHERE id=1").run(idA, now);
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }

const archive = path.join(work, 'from-device-a.agpbackup');
const ctxA = { dbMod: db, licenseMod: { getMachineId: () => idA }, userDataDir, appVersion: '1.7.6' };
const created = await backupArchive.createBackupArchive(ctxA, { destFilePath: archive });
console.log('  الأرشيف:', JSON.stringify({ ok: !!(created && created.success !== false), exists: fs.existsSync(archive) }));
eq('٣) النسخة اتاخدت من جهاز أ', fs.existsSync(archive), true);

// جهاز ب: قاعدة جديدة بلا تفعيل (زي تثبيت جديد)، والاستعادة بتحصل ببصمة جهاز ب
db.initDatabase().prepare("UPDATE license SET activated=0, type='trial', machine_id=?, expires_at=NULL, activated_at=NULL, license_code='' WHERE id=1").run(idB);
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
const ctxB = { dbMod: db, licenseMod: { getMachineId: () => idB }, userDataDir, appVersion: '1.7.6' };
const restored = await backupArchive.restoreBackupArchive(ctxB, { filePath: archive, password: '', backupBeforeRestore: false });
const rowAfter = db.readStoredLicense();
const noticeText = String((restored && (restored.licenseNotice || restored.notice)) || '');
const notices = noticeText + ' | ' + JSON.stringify((restored && restored.warnings) || []);
console.log('  نتيجة الاستعادة:', JSON.stringify({ success: !!(restored && restored.success), activated: rowAfter && rowAfter.activated, type: rowAfter && rowAfter.type }).slice(0, 200));
console.log('  الرسالة:', notices.slice(0, 240));
eq('٤) الاستعادة نجحت (البيانات رجعت)', !!(restored && restored.success), true);
eq('٥) صف ترخيص جهاز أ **ما اتزرعش** على جهاز ب', !!(rowAfter && rowAfter.activated), false);
eq('٦) والرسالة بتقول إن الترخيص ما انتقلش', /لم ينتقل|مش هيتاخد|ما انتقلش/.test(notices), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
