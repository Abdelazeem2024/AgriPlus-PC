/**
 * ١٥ ديسمبر (مقاس من تشخيص المشرف المستقل — مؤكد بالقياس): بعد أي **تراجع تلقائي** في الاستعادة،
 * الختم كان بيفضل على الملف اللي اترجّع عنه، فأول حفظ عادي بعده يترفض
 * «البيانات اتغيّرت من برّه البرنامج» — يعني المحل ما يقدرش يحفظ لحد ما يقفل البرنامج ويفتحه.
 *
 * الحارس بيعمل تراجعاً حقيقياً (كتابة أسقطت صفاً ⇒ الاستعادة ترفض وترجع)، وبعدها **حفظ عادي** لازم ينجح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadArchiveModule } from './helpers/db-harness.mjs';

const DAY = '2026-12-09';
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'guard-rollback-seal' });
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
  const seeded = db.loadAllData();
  assert.equal((seeded.stockMovements || []).length, 4, 'البذر ما كتبش ٤ حركات');
}

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

seed();
const file = JSON.parse(db.exportJson());
const filePath = path.join(userData, 'rollback.json');
fs.writeFileSync(filePath, JSON.stringify(file, null, 2), 'utf8');

// تراجع حقيقي: الكتابة بتسقط حركة واحدة عن الملف ⇒ المقارنة بترفض والتراجع بيرجّع الحالة
const realSave = db.saveAllData;
db.saveAllData = (data, opts) => realSave({ ...data, stockMovements: (data.stockMovements || []).slice(0, -1) }, opts);
let res;
try {
  res = await backupArchive.restoreBackupArchive(
    { dbMod: db, licenseMod: {}, userDataDir: userData, appVersion: '1.7.6', appInstallDir: process.cwd() },
    { filePath, password: '', backupBeforeRestore: false, currentUiPreferences: {}, currentBackupConfig: null, onProgress: () => {} }
  );
} finally {
  db.saveAllData = realSave;
}
console.log('     نتيجة الاستعادة:', JSON.stringify({ success: res.success, rolledBack: res.rolledBack, error: String(res.error || '').slice(0, 120) }));
eq('١) الاستعادة اترفضت (كتابة أسقطت صفاً)', res.success, false);
eq('٢) والتراجع اتنفّذ', !!res.rolledBack, true);

// الحفظ العادي بعد التراجع — ده اللي المحل بيعمله فوراً
const afterRollback = db.loadAllData();
eq('٣) البيانات رجعت زي ما كانت (٤ حركات)', (afterRollback.stockMovements || []).length, 4);
const nextSave = db.saveAllData({ ...afterRollback, customers: [...(afterRollback.customers || []), { id: 'c3', name: 'عميل بعد التراجع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }] });
console.log('     الحفظ بعد التراجع:', JSON.stringify({ success: nextSave && nextSave.success, err: String((nextSave && nextSave.error) || '').slice(0, 120) }));
eq('٤) أول حفظ عادي بعد التراجع بينجح', nextSave && nextSave.success, true);
eq('٥) والعميل الجديد اتكتب', (db.loadAllData().customers || []).length, 3);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
