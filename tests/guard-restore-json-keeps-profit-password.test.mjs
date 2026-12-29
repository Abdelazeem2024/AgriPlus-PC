/**
 * بند الاسترجاع — «استرجاع ملف JSON كامل بيمسح كلمة سر الأرباح».
 *
 * المقاس على البناء المسلَّم `04a47638`: استرجاع ملف `.json` (نسخة قديمة / ملف صدّر من البرنامج)
 * بيدخل `electron/backupArchive.cjs:2513` → `saveAllData(payload, { replaceAll: true, fullRestore: true })`
 * بلا `preserveSecrets`. الحمولة بلا سر (الـsanitizer بيشيله)، والفرع `else if (replaceAll)` في
 * `saveAllData` بيكتب `profit_password=''`. النتيجة: المحل بيسترجع نسخة ويخسر كلمة سر الأرباح
 * بصامت — بلا سؤال وبلا رسالة.
 *
 * الحارس بيقيس الاسترجاع الحقيقي: ملف JSON على القرص، `restoreBackupArchive` الحقيقي، والعمود
 * قبل/بعد. وبعدين يقيس إن السر لسه بيتغيّر بالطريقة الشرعية (`setProfitPassword`) عشان الإصلاح
 * ما يقفلش الميزة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { SqliteCompat } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-keeps-pw-'));
const userDataDir = path.join(work, 'userData');
fs.mkdirSync(userDataDir, { recursive: true });
const stub = {
  app: { getPath: () => userDataDir, getName: () => 'agri', getVersion: () => '1.7.40', isPackaged: false, getAppPath: () => ROOT },
  ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
};
// البديل بيفضل مركّب للاتنين: `better-sqlite3` مش مبني في بيئة الفحص، و`electron` مش موجود.
// الحزمة `tests/helpers/db-harness.mjs` بتعمل نفس الحاجة لـ`db.cjs` لوحده؛ هنا محتاجينها
// لـ`backupArchive.cjs` كمان عشان الاسترجاع الحقيقي يشتغل.
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return stub;
  if (request === 'better-sqlite3') return SqliteCompat;
  return origLoad.apply(this, arguments);
};
const db = require(path.join(ROOT, 'electron', 'db.cjs'));
const backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));

const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'MACHINE-ONE' }, userDataDir, appVersion: '1.7.40' };
const now = new Date().toISOString();
const date = now.slice(0, 10);
const payload = (customers) => ({
  customers,
  representatives: [],
  products: [{ id: 'p1', name: 'مانكوزيب', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 50, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  auditLogs: [], trialStart: now
});
const customer = (id, name) => ({ id, name, phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now });

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const readColumn = () => {
  const row = db.liveDatabase().prepare('SELECT profit_password AS v FROM settings WHERE id = 1').get();
  return String((row && row.v) || '');
};

const SECRET = 'shop-pass-9';
const backupPayloadMinimal = payload([customer('c1', 'عميل أول'), customer('c2', 'عميل تاني')]);
// التجهيز بحفظ عادي (بلا `replaceAll`) وبعدين تعيين السر — الترتيب مقصود: حفظ بـ`replaceAll`
// على قاعدة فيها سر بيمسحه هو نفسه العيب اللي الحارس بيقيسه، فمينفعش يبقى جزء من التجهيز.
db.saveAllData(payload([customer('c1', 'عميل أول'), customer('c2', 'عميل تاني')]));
db.resignDbSeal(db.initDatabase());
const setup = db.setProfitPassword('', SECRET);
assert.equal(setup && setup.success, true, 'تجهيز السر فشل: ' + JSON.stringify(setup));
db.resignDbSeal(db.initDatabase());

// ملف نسخة قديمة بصيغة JSON — زي اللي البرنامج بيصدّره واللي المحل بيحتفظ بيه.
const backupJson = path.join(work, 'old-backup.json');
// `__loadRevision` رقم مراجعة الشاشة اللي صدّرت الملف، مش جزء من النسخة. استرجاع ملف قديم
// برقم مراجعة قديم بيترفض «البيانات اتغيّرت بعد ما الشاشة حمّلت» — وده موضوع تاني مش بندنا
// (مسجّل للمشرف). الحارس هنا بيمسحه عشان يقيس مسح السر، مش رفض المراجعة.
// الملف بيتسترجع **زي ما البرنامج بيصدّره** بالحرف — بلا أي تعديل يدوي (بند AGP-264: رقم مراجعة
// الشاشة بيتشال جوه مسار الاسترجاع، مش في الحارس).
fs.writeFileSync(backupJson, db.exportJson(), 'utf8');
const passwordBefore = readColumn();
assert.ok(passwordBefore.length > 0, 'السر ما اتخزّنش قبل القياس');

// نغيّر القاعدة بعد النسخة (اسم عميل) — تغيير بيانات حقيقي بلا سطر تدقيق جديد، عشان الاسترجاع
// يعدّي تحقق الأعداد ويبقى القياس عن السر مش عن سجل append-only.
db.liveDatabase().prepare("UPDATE customers SET name = 'اسم بعد النسخة' WHERE id = 'c1'").run();
db.resignDbSeal(db.initDatabase());
const nameAfterChange = db.loadAllData().customers.find((c) => c.id === 'c1')?.name;

const restore = await backupArchive.restoreBackupArchive(ctx, { filePath: backupJson, backupBeforeRestore: false });

await test('استرجاع ملف JSON كامل: نجح', () => {
  assert.equal(restore && restore.success, true, 'الاسترجاع نفسه فشل: ' + JSON.stringify(restore).slice(0, 300));
});

await test('الاسترجاع رجّع البيانات فعلًا (الاسم رجع للي في النسخة)', () => {
  const name = db.loadAllData().customers.find((c) => c.id === 'c1')?.name;
  assert.equal(nameAfterChange, 'اسم بعد النسخة', 'التجهيز ما غيّرش الاسم — القياس مش بيقيس استرجاع');
  assert.equal(name, 'عميل أول', 'الاسترجاع ما رجّعش البيانات: ' + name);
});

await test('الاسترجاع ما بيمسحش كلمة سر الأرباح (العمود زي ما هو)', () => {
  const after = readColumn();
  assert.ok(after.length > 0, 'العمود رجع فاضي بعد استرجاع ملف JSON — السر اتمسح بصامت');
  assert.equal(after, passwordBefore, 'هاش السر اتغيّر بعد الاسترجاع');
});

await test('السر القديم لسه بيفتح بعد الاسترجاع', () => {
  assert.equal(db.verifyProfitPassword(SECRET).valid, true, 'كلمة سر المحل ما بقتش تفتح بعد الاسترجاع');
});

await test('التعيين الصريح لسه بيغيّر السر (الإصلاح ما قفلش الميزة)', () => {
  const res = db.setProfitPassword(SECRET, 'new-shop-pass-7');
  assert.equal(res && res.success, true, 'التغيير الشرعي اترفض: ' + JSON.stringify(res));
  assert.equal(db.verifyProfitPassword('new-shop-pass-7').valid, true);
  assert.equal(db.verifyProfitPassword(SECRET).valid, false);
});

// ── محل لسه ما عيّنش سر: الاستعادة ما تخترعش سر ولا تسيبه مفتوح بادّعاء ──────
const seedColumn = (plain) => {
  db.liveDatabase().prepare('UPDATE settings SET profit_password = ? WHERE id = 1')
    .run(plain ? db.hashProfitPassword(plain) : '');
  db.resignDbSeal(db.initDatabase());
};

await test('محل بلا سر + استعادة ملف JSON كامل ⇒ سر الملف يتطبق (M2: كل شيء حرفياً)', async () => {
  // 1.7.56 M2: باب الاستعادة وباب الاستيراد حكم واحد — الملف الكامل يحمل
  // كلمة سر الأرباح ويطبّقها؛ الملف القديم/المنقّح بلا سر لا يخترع سراً.
  seedColumn('');
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath: backupJson, backupBeforeRestore: false });
  assert.equal(res && res.success, true, 'الاسترجاع فشل: ' + JSON.stringify(res).slice(0, 200));
  assert.ok(readColumn().length > 0, 'سر الملف الكامل لم يتطبق في الاستعادة');
  assert.equal(db.verifyProfitPassword(SECRET).valid, true, 'سر الملف الكامل لا يفتح بعد الاستعادة');
});

// ── مسار الأرشيف (.agpbackup): ملف قاعدة كامل، مش حمولة JSON ────────────────
await test('استرجاع .agpbackup ⇒ السر اللي في الأرشيف هو اللي بيفتح، ومش بيتصفّر', async () => {
  const archive = path.join(work, 'snapshot.agpbackup');
  seedColumn('archive-pass-3');
  const created = await backupArchive.createBackupArchive(ctx, { destFilePath: archive });
  assert.equal(created && created.success, true, 'إنشاء الأرشيف فشل: ' + JSON.stringify(created).slice(0, 200));
  seedColumn('later-pass-4');
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath: archive, password: '', backupBeforeRestore: false });
  assert.equal(res && res.success, true, 'استرجاع الأرشيف فشل: ' + JSON.stringify(res).slice(0, 200));
  assert.ok(readColumn().length > 0, 'العمود رجع فاضي بعد استرجاع أرشيف قاعدة بيانات');
  assert.equal(db.verifyProfitPassword('archive-pass-3').valid, true, 'سر الأرشيف ما بيفتحش بعد الاسترجاع');
  assert.equal(db.verifyProfitPassword('later-pass-4').valid, false, 'سر ما بعد الأرشيف فضل شغّال — الأرشيف ما اترجعش');
});

// ── حالات إضافية (قايمة المدقق) ────────────────────────────────────────────
await test('ملف JSON فيه سر نفسه + استرجاعه ⇒ السر القديم يفضل بيفتح وسر الملف ما يفتحش', async () => {
  seedColumn('shop-pass-9');
  const withSecret = JSON.parse(db.exportJson());
  // ملف معدّل يدويًا = ملف قديم بلا بصمة (البصمة المتحقق منها ترفض التعديل أصلًا)
  delete withSecret.exportMeta;
  withSecret.settings = { ...(withSecret.settings || {}), profitPassword: 'file-pass-9', settingsPasswordHash: db.hashProfitPassword('file-pass-9') };
  const f = path.join(work, 'with-secret.json');
  fs.writeFileSync(f, JSON.stringify(withSecret), 'utf8');
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath: f, backupBeforeRestore: false });
  assert.equal(res && res.success, true, 'الاسترجاع فشل: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(db.verifyProfitPassword('shop-pass-9').valid, true, 'سر المحل بَطَل بسبب سر جاي في الملف');
  assert.equal(db.verifyProfitPassword('file-pass-9').valid, false, 'سر الملف بيفتح الأرباح');
});

await test('ملف بلا settings خالص (نسخة قديمة جدًا) ⇒ ما بيمسحش السر', async () => {
  seedColumn('shop-pass-9');
  const noSettings = JSON.parse(db.exportJson());
  delete noSettings.exportMeta; // نسخة قديمة جدًا بلا بصمة
  delete noSettings.settings;
  const f = path.join(work, 'no-settings.json');
  fs.writeFileSync(f, JSON.stringify(noSettings), 'utf8');
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath: f, backupBeforeRestore: false });
  assert.equal(res && res.success, true, 'الاسترجاع فشل: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(db.verifyProfitPassword('shop-pass-9').valid, true, 'ملف بلا settings مسح السر');
});

await test('استرجاع مرفوض ⇒ السر لسه سليم بعد التراجع', async () => {
  seedColumn('shop-pass-9');
  const broken = path.join(work, 'broken.json');
  fs.writeFileSync(broken, JSON.stringify({ customers: 'مش قايمة' }), 'utf8');
  const res = await backupArchive.restoreBackupArchive(ctx, { filePath: broken, backupBeforeRestore: false });
  assert.equal(res && res.success, false, 'ملف تالف اترجع بنجاح');
  assert.equal(db.verifyProfitPassword('shop-pass-9').valid, true, 'السر اتأثر باسترجاع مرفوض');
});

await test('replaceAll (بلا keepTables) وحمولة مفيهاش settings خالص ⇒ ما بيمسحش السر', () => {
  seedColumn('shop-pass-9');
  const before = readColumn();
  const noSettings = JSON.parse(JSON.stringify(backupPayloadMinimal));
  delete noSettings.settings;
  db.saveAllData(noSettings, { replaceAll: true, fullRestore: true });
  db.resignDbSeal(db.initDatabase());
  assert.equal(readColumn(), before, 'replaceAll بحمولة بلا settings مسح السر');
  assert.equal(db.verifyProfitPassword('shop-pass-9').valid, true);
});

await test('replaceAll + keepTables بتحميل ناقص settings ⇒ ما بيمسحش السر', () => {
  seedColumn('shop-pass-9');
  const before = readColumn();
  const payloadNoSettings = JSON.parse(JSON.stringify(backupPayloadMinimal));
  delete payloadNoSettings.settings;
  db.saveAllData(payloadNoSettings, { replaceAll: true, keepTables: ['settings'] });
  db.resignDbSeal(db.initDatabase());
  assert.equal(readColumn(), before, 'حفظ replaceAll بحمولة ناقصة settings مسح السر');
  assert.equal(db.verifyProfitPassword('shop-pass-9').valid, true);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
