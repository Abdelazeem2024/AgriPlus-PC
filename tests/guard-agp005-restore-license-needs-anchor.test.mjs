/**
 * AGP-005 (قرار المالك ١٥ ديسمبر) — «نسخة احتياطية مصنوعة تزرع صف ترخيص لأن إثبات نفس الجهاز
 * ذاتي الحساب».
 *
 * العيب: `backupArchive.cjs` بيقرر «نفس الجهاز؟» بمقارنة `manifest.sourceMachineIdHash` بالبصمة
 * الحالية. البيان مش موقّع — أي حد عنده النسخة يقدر يحسب sha256(بصمة أي جهاز) ويحطه، فالنسخة
 * بتقول «من نفس الجهاز» وهي مش كده، وصف الترخيص المفعّل بيتزرع على جهاز تاني.
 *
 * القرار: الهاش لوحده ما يمنحش ترخيص. لازم **مرساة جهاز** على الجهاز ده تطابق البصمة الحالية
 * (نفس مبدأ PC-005). جهاز نضيف: البيانات ترجع، الترخيص ما ينتقلش.
 *
 * الحارس بيمشي على مسار المنتج الحقيقي: `createBackupArchive` ثم `restoreBackupArchive`.
 * «البيان المعدَّل» بيتعمل بأداة البرنامج نفسها (نسخة بتتاخد وبصمة جهاز تانية) — مش تعديل بايتات.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { SqliteCompat } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-agp005-'));
const userDataDir = path.join(work, 'userData');
const sharedDir = path.join(work, 'shared-state');
fs.mkdirSync(userDataDir, { recursive: true });
fs.mkdirSync(sharedDir, { recursive: true });
// مجلد الحالة المشتركة على غير ويندوز بيتحدد بالمتغير ده (مقفول في النسخة المسلّمة)
process.env.AGRI_SHARED_STATE_DIR = sharedDir;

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
let db, backupArchive, lic, identityMod, anchorMod;
try {
  db = require(path.join(ROOT, 'electron', 'db.cjs'));
  backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));
  lic = require(path.join(ROOT, 'electron', 'license.cjs'));
  try { identityMod = require(path.join(ROOT, 'electron', 'deviceIdentity.cjs')); } catch { identityMod = null; }
  anchorMod = require(path.join(ROOT, 'electron', 'deviceAnchor.cjs'));
} finally { Module._load = origLoad; }

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const idOf = (dir) => {
  if (typeof lic.configureDeviceIdentity !== 'function' || !identityMod) return lic.getMachineId();
  lic.configureDeviceIdentity(identityMod.makeStore(dir));
  return lic.getMachineId();
};
const idA = idOf(path.join(work, 'device-a'));
const idB = idOf(path.join(work, 'device-b'));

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
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
// ترخيص مدفوع مفعّل على جهاز أ
db.initDatabase().prepare("UPDATE license SET activated=1, type='permanent', machine_id=?, license_code='AP-PAID-A', activated_at=? WHERE id=1").run(idA, now);
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }

// «بيان معدَّل»: النسخة بتتاخد بأداة البرنامج لكن ببصمة جهاز ب — يعني البيان بيقول «من نفس جهاز ب»
// والصف اللي جوّاه مفعّل على جهاز أ. ده بالظبط اللي حد بيقدر يعمله والبيان مش موقّع.
const archive = path.join(work, 'forged-from-a.agpbackup');
const created = await backupArchive.createBackupArchive(
  { dbMod: db, licenseMod: { getMachineId: () => idB }, userDataDir, appVersion: '1.7.6' },
  { destFilePath: archive }
);
eq('١) النسخة اتاخدت وبصمة البيان بتقول جهاز ب', fs.existsSync(archive) && !!(created && created.success !== false), true);

const resetToTrial = () => {
  db.initDatabase().prepare("UPDATE license SET activated=0, type='trial', machine_id=?, expires_at=NULL, activated_at=NULL, license_code='' WHERE id=1").run(idB);
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
};
const restoreOnB = async () => {
  const res = await backupArchive.restoreBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => idB, verifyLicenseCode: (code) => ({ valid: code === 'AP-PAID-A' }) }, userDataDir, appVersion: '1.7.6' },
    { filePath: archive, password: '', backupBeforeRestore: false }
  );
  const row = db.readStoredLicense();
  return { res, row, notice: String((res && (res.licenseNotice || res.notice)) || '') };
};

// ── (٢) جهاز ب **بلا مرساة**: البيانات ترجع، والترخيص ما ينتقلش
try { fs.rmSync(path.join(sharedDir, anchorMod.ANCHOR_FILE), { force: true }); } catch { /* ignore */ }
resetToTrial();
const noAnchor = await restoreOnB();
console.log('  بلا مرساة:', JSON.stringify({ success: !!(noAnchor.res && noAnchor.res.success), activated: !!(noAnchor.row && noAnchor.row.activated), type: noAnchor.row && noAnchor.row.type }));
eq('٢) الاستعادة نجحت (البيانات رجعت)', !!(noAnchor.res && noAnchor.res.success), true);
eq('٣) وصف الترخيص ما اتزرعش بلا مرساة', !!(noAnchor.row && noAnchor.row.activated), false);
eq('٤) والرسالة بتقول إن المرساة مش موجودة/الترخيص ما انتقلش', /مرساة|مش هيتاخد|ما انتقلش/.test(noAnchor.notice), true);

// ── (٣) نفس الجهاز بمرساة مطابقة: الترخيص بيتنقل (الحالة المشروعة: نفس الجهاز بعد إعادة تثبيت)
anchorMod.writeAnchor(sharedDir, idB);
resetToTrial();
const withAnchor = await restoreOnB();
console.log('  بمرساة مطابقة:', JSON.stringify({ success: !!(withAnchor.res && withAnchor.res.success), activated: !!(withAnchor.row && withAnchor.row.activated), type: withAnchor.row && withAnchor.row.type }));
eq('٥) الاستعادة نجحت', !!(withAnchor.res && withAnchor.res.success), true);
eq('٦) والترخيص انتقل لأن المرساة مطابقة', !!(withAnchor.row && withAnchor.row.activated), true);
eq('٧) وصف الترخيص اللي انتقل هو صف النسخة (دائم)', String((withAnchor.row && withAnchor.row.type) || ''), 'permanent');

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
