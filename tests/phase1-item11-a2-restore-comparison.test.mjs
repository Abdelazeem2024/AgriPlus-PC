/**
 * المرحلة 1 — البند 11 / الإضافة A2: مقارنة ما بعد الاستعادة يجب أن تستطيع الفشل
 *
 * كانت المقارنة تُبنى ثم تُستبدل بإحصاء القاعدة الحية نفسها، فتقارن القاعدة بنفسها ولا تفشل أبداً:
 * استعادة تكتب 4 حركات من 5 معلنة تُبلِّغ «تمت الاستعادة بنجاح كامل».
 * الآن: التوقّع من الملف قبل الكتابة (والجداول الغائبة من عدّها قبل الاستعادة)، والملف الذي لا يمكن
 * كتابته كما يعلن يُرفض قبل أي كتابة، والمقارنة بعد الكتابة تُرجع فشلاً وتراجعاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadArchiveModule } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== A2: مقارنة الاستعادة تستطيع أن تفشل ===\n');
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'a2' });
const DAY = '2026-12-09';
const DB_DIR = path.join(userData, 'data');
const dbFile = path.join(DB_DIR, 'agri-plus.db');

function payload(movements = 4) {
  const moves = [];
  for (let i = 1; i <= movements; i++) moves.push({ id: 'sm-0' + i, productId: 'p1', productName: 'مبيد', type: 'out', quantity: i, reference: 'INV-' + i, date: '2026-09-0' + i, notes: 'بيع' });
  return {
    customers: [
      { id: 'c-keep', name: 'مزارع أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY },
      { id: 'c-marker', name: 'مزارع ثانٍ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }
    ],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
    invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: moves, inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: DAY
  };
}

function resetDb() {
  try { db.closeDb(); } catch { /* ignore */ }
  fs.mkdirSync(DB_DIR, { recursive: true });
  // ١٥ ديسمبر (إصلاح تجهيزة): مسح القاعدة بلا مسح الختم بيخلي الختم يوصف ملفاً تانياً، فأول حفظ
  // يترفض «اتغيّرت من برّه» والقاعدة تفضل فاضية — الاختبار يعلن ٠ حركة وهو فاكر ٤.
  for (const f of fs.readdirSync(DB_DIR)) {
    if (f.startsWith('agri-plus.db') || f === 'db-seal.json') fs.rmSync(path.join(DB_DIR, f), { force: true });
  }
  db.initDatabase();
  // ١٥ ديسمبر (إصلاح تجهيزة): بعد مسح الملفات، الوحدة لسه شايلة ختم قديم — بنجدّده من باب المنتج،
  // وإلا البذر نفسه بيترفض «اتغيّرت من برّه» والقاعدة تفضل فاضية (والتست يقارن صفر بصفر ويعدّي كاذباً).
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
  const seedRes = db.saveAllData(payload(), { replaceAll: true });
  assert.equal(seedRes && seedRes.success, true, 'بذر القاعدة فشل: ' + JSON.stringify(seedRes && (seedRes.error || seedRes)).slice(0, 200));
  const seeded = db.loadAllData();
  assert.equal((seeded.stockMovements || []).length, 4, 'البذر ما كتبش ٤ حركات: ' + (seeded.stockMovements || []).length);
  assert.equal((seeded.customers || []).length, 2, 'البذر ما كتبش عميلين');
}

function writeFile(obj, name) {
  const p = path.join(userData, name);
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
  return p;
}

async function restore(filePath) {
  return backupArchive.restoreBackupArchive(
    { dbMod: db, licenseMod: {}, userDataDir: userData, appVersion: '1.7.6', appInstallDir: process.cwd() },
    { filePath, password: '', backupBeforeRestore: false, currentUiPreferences: {}, currentBackupConfig: null, onProgress: () => {} }
  );
}

const counts = () => {
  const d = db.initDatabase();
  const n = (sql) => Number(d.prepare(sql).get().n);
  return { customers: n('SELECT COUNT(*) n FROM customers'), movements: n('SELECT COUNT(*) n FROM stock_movements') };
};

await test('A2.1 الضابط الموجب: ملف سليم يُستعاد بالكامل', async () => {
  resetDb();
  const file = JSON.parse(db.exportJson());
  const res = await restore(writeFile(file, 'clean.json'));
  assert.equal(res.success, true, 'الاستعادة السليمة فشلت: ' + (res.error || ''));
  const after = counts();
  assert.equal(after.customers, file.customers.length, 'عدد العملاء بعد الاستعادة لا يطابق الملف');
  assert.equal(after.movements, file.stockMovements.length, 'عدد حركات المخزون بعد الاستعادة لا يطابق الملف');
});

await test('A2.2 ملف يعلن 5 حركات بمعرّف مكرر: رفض قبل أي كتابة، والبيانات كما هي', async () => {
  resetDb();
  const file = JSON.parse(db.exportJson());
  file.stockMovements.push({ ...file.stockMovements[0], quantity: 99 });
  file.customers = file.customers.filter((c) => c.id !== 'c-marker');
  const res = await restore(writeFile(file, 'dup.json'));
  assert.equal(res.success, false, 'الاستعادة نجحت على ملف لا يمكن كتابته كما يعلن');
  const msg = String(res.error || '');
  assert.match(msg, /stockMovements/, 'الرسالة لا تسمّي الجدول: ' + msg);
  assert.match(msg, /5/); assert.match(msg, /4/);
  const after = counts();
  assert.equal(after.customers, 2, 'بيانات ما قبل الاستعادة لم تبقَ');
  assert.equal(after.movements, 4, 'حركات المخزون تغيّرت رغم الرفض');
});

await test('A2.3 المقارنة تفشل فعلاً: كتابة تسقط صفاً واحداً عن الملف تُرجع فشلاً وتراجعاً', async () => {
  resetDb();
  const file = JSON.parse(db.exportJson());
  const realSave = db.saveAllData;
  db.saveAllData = (data, opts) => realSave({ ...data, stockMovements: (data.stockMovements || []).slice(0, -1) }, opts);
  let res;
  try {
    res = await restore(writeFile(file, 'clean2.json'));
  } finally {
    db.saveAllData = realSave;
  }
  assert.equal(res.success, false, 'الاستعادة نجحت رغم أن الكتابة أنتجت 3 حركات والملف يعلن 4');
  assert.match(String(res.error || ''), /stockMovements/, 'الرسالة لا تسمّي الجدول المختلف: ' + String(res.error || ''));
  const after = counts();
  assert.equal(after.movements, 4, 'التراجع التلقائي لم يُعِد حركات ما قبل الاستعادة');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
