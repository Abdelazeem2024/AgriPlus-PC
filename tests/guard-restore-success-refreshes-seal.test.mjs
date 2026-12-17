/**
 * ١٥ ديسمبر (جرد الختم — الحالة الرابعة، بعد تشخيص المشرف): **الاستعادة الناجحة** بتبدّل ملف
 * القاعدة، والختم كان بيفضل على الملف القديم ⇒ أول حفظ عادي بعد استعادة ناجحة يترفض
 * «البيانات اتغيّرت من برّه البرنامج» — المحل يستعيد نسخته وما يقدرش يحفظ بعدها.
 *
 * الحارس: استعادة ناجحة حقيقية ⇒ حفظ عادي بعده لازم ينجح، والصف الجديد يتكتب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadArchiveModule } from './helpers/db-harness.mjs';

const DAY = '2026-12-09';
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'guard-restore-seal' });
const DB_DIR = path.join(userData, 'data');

function payload() {
  const moves = [];
  for (let i = 1; i <= 4; i++) moves.push({ id: 'sm-0' + i, productId: 'p1', productName: 'مبيد', type: 'out', quantity: i, reference: 'INV-' + i, date: '2026-09-0' + i, notes: 'بيع' });
  return {
    customers: [
      { id: 'c1', name: 'مزارع أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY },
      { id: 'c2', name: 'مزارع ثانٍ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }
    ],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
    invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: moves, inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', companyName: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: DAY
  };
}

function seed() {
  try { db.closeDb(); } catch { /* ignore */ }
  fs.mkdirSync(DB_DIR, { recursive: true });
  for (const f of fs.readdirSync(DB_DIR)) {
    if (f.startsWith('agri-plus.db') || f === 'db-seal.json') fs.rmSync(path.join(DB_DIR, f), { force: true });
  }
  db.initDatabase();
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
  const res = db.saveAllData(payload(), { replaceAll: true });
  assert.equal(res && res.success, true, 'بذر القاعدة فشل: ' + JSON.stringify(res && (res.error || res)).slice(0, 160));
  assert.equal((db.loadAllData().customers || []).length, 2, 'البذر ما كتبش عميلين');
}

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

seed();
// نستعيد **أرشيفاً حقيقياً** (زيب) — ده المسار اللي بيبدّل ملف القاعدة، مش مسار JSON
const archivePath = path.join(userData, 'clean-restore.agpbackup');
const created = await backupArchive.createBackupArchive(
  { dbMod: db, licenseMod: {}, userDataDir: userData, appVersion: '1.7.6', appInstallDir: process.cwd() },
  { destFilePath: archivePath, password: '', uiPreferences: {}, backupConfig: null, isAuto: false, reason: 'manual' }
);
assert.equal(created && created.success, true, 'إنشاء الأرشيف فشل: ' + JSON.stringify(created && (created.error || created)).slice(0, 160));
const filePath = archivePath;

const res = await backupArchive.restoreBackupArchive(
  { dbMod: db, licenseMod: {}, userDataDir: userData, appVersion: '1.7.6', appInstallDir: process.cwd() },
  { filePath, password: '', backupBeforeRestore: false, currentUiPreferences: {}, currentBackupConfig: null, onProgress: () => {} }
);
console.log('     نتيجة الاستعادة:', JSON.stringify({ success: res.success, err: String(res.error || '').slice(0, 120) }));
eq('١) الاستعادة السليمة نجحت', res.success, true);
const restored = db.loadAllData();
eq('٢) البيانات المستعادة كاملة (عميلين و٤ حركات)', [(restored.customers || []).length, (restored.stockMovements || []).length], [2, 4]);

// أول حفظ عادي بعد استعادة ناجحة — ده اللي المحل بيعمله فوراً
const nextSave = db.saveAllData({ ...restored, customers: [...(restored.customers || []), { id: 'c3', name: 'عميل بعد الاستعادة', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }] });
console.log('     الحفظ بعد الاستعادة:', JSON.stringify({ success: nextSave && nextSave.success, err: String((nextSave && nextSave.error) || '').slice(0, 140) }));
eq('٣) أول حفظ عادي بعد الاستعادة الناجحة بينجح', nextSave && nextSave.success, true);
eq('٤) والعميل الجديد اتكتب', (db.loadAllData().customers || []).length, 3);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
