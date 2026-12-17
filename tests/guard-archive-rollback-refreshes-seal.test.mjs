/**
 * ١٥ ديسمبر (جرد الختم — مسار تراجع الأرشيف، ٢٥٨٠): لو الاستعادة فشلت **بعد** ما استبدلت ملف
 * القاعدة، البرنامج بيرجّع الملف الخام القديم بتبديل ذري. الختم لازم يتجدّد بعد الترجيع،
 * وإلا أول حفظ عادي بعد استعادة فاشلة يترفض «البيانات اتغيّرت من برّه».
 *
 * الحارس بيحقن الفشل فعلاً: بيمنع فحص السلامة اللي بعد الاستبدال من الإجابة (رمي استثناء)
 * عشان مسار التراجع يشتغل حقيقةً، مش بالقراءة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadArchiveModule } from './helpers/db-harness.mjs';

const DAY = '2026-12-09';
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'guard-archive-rollback-seal' });
const DB_DIR = path.join(userData, 'data');

function payload(extraCustomers = []) {
  return {
    customers: [
      { id: 'c1', name: 'مزارع أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY },
      { id: 'c2', name: 'مزارع ثانٍ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY },
      ...extraCustomers
    ],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
    invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: [{ id: 'sm-01', productId: 'p1', productName: 'مبيد', type: 'out', quantity: 2, reference: 'INV-1', date: '2026-09-01', notes: 'بيع' }],
    inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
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
const ctx = () => ({ dbMod: db, licenseMod: {}, userDataDir: userData, appVersion: '1.7.6', appInstallDir: process.cwd() });

const archivePath = path.join(userData, 'clean.agpbackup');
const created = await backupArchive.createBackupArchive(ctx(), { destFilePath: archivePath, password: '', uiPreferences: {}, backupConfig: null, isAuto: false, reason: 'manual' });
assert.equal(created && created.success, true, 'إنشاء الأرشيف فشل: ' + JSON.stringify(created && (created.error || created)).slice(0, 160));

// بيانات ما بعد النسخة: العميل ده لازم يفضل موجود بعد التراجع (التراجع بيرجّع حالة ما قبل الاستعادة)
const afterBackup = { id: 'c3', name: 'عميل كتبته بعد النسخة', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY };
const saveAfter = db.saveAllData(payload([afterBackup]), { replaceAll: true });
assert.equal(saveAfter && saveAfter.success, true, 'حفظ بيانات ما بعد النسخة فشل');
eq('٠) القاعدة فيها ٣ عملاء قبل الاستعادة', (db.loadAllData().customers || []).length, 3);

// حقن الفشل: `clearOrphanRepresentativeLinks` بلا وسيط بتتنادى **مرة واحدة بس**، بعد ما القاعدة
// الحيّة اتستبدلت (٢٥٠٢) ⇒ الرمي هنا بيدخل مسار التراجع الحقيقي مش مرحلة الفحص.
let injectedOnce = false;
const injected = {
  ...db,
  clearOrphanRepresentativeLinks: (...args) => {
    if (args.length === 0 && !injectedOnce) {
      injectedOnce = true;
      throw new Error('حقن فشل بعد الاستبدال (حارس الختم)');
    }
    return db.clearOrphanRepresentativeLinks(...args);
  }
};

const res = await backupArchive.restoreBackupArchive(
  { ...ctx(), dbMod: injected },
  { filePath: archivePath, password: '', backupBeforeRestore: false, currentUiPreferences: {}, currentBackupConfig: null, onProgress: () => {} }
);
console.log('     نتيجة الاستعادة المحقونة:', JSON.stringify({ success: res.success, rolledBack: res.rolledBack, err: String(res.error || '').slice(0, 100) }));
eq('١) الاستعادة فشلت فعلاً (الفشل اتحقن بعد الاستبدال)', res.success, false);
eq('٢) واتعمل تراجع تلقائي', res.rolledBack, true);
eq('٣) بيانات ما قبل الاستعادة رجعت (العميل اللي بعد النسخة موجود)', (db.loadAllData().customers || []).some(c => c.id === 'c3'), true);

// أول حفظ عادي بعد التراجع — ده اللي المحل بيعمله فوراً
const next = db.saveAllData(payload([afterBackup, { id: 'c4', name: 'عميل بعد التراجع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }]), { replaceAll: true });
console.log('     الحفظ بعد التراجع:', JSON.stringify({ success: next && next.success, err: String((next && next.error) || '').slice(0, 140) }));
eq('٤) أول حفظ عادي بعد التراجع بينجح', next && next.success, true);
eq('٥) والعميل الجديد اتكتب', (db.loadAllData().customers || []).length, 4);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
