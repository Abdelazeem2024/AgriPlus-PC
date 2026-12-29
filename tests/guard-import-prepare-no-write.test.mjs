/**
 * (ب-٢) قرار المالك ١٤ ديسمبر — **التحضير ما بيكتبش على القرص، والفشل ما بيلمسش القاعدة**.
 *
 * الواجهة بقت: تحضير (`prepareOnly`) ⇒ إعادة تخصيص التكلفة في الذاكرة ⇒ **حفظة واحدة**.
 * الحارس ده بيقيس الطرف الأول: تحضير ملف **تالف/مرفوض** ⇒ القاعدة على القرص **زي ما هي حرفياً**،
 * وتحضير ملف سليم ⇒ برضه مفيش كتابة (الكتابة بتحصل في الحفظة اللي بعدها بس).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { boot } from './helpers/repro/_harness.mjs';

process.env.AGRI_SRC = process.env.AGRI_SRC || process.cwd();
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const b = boot();
const db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: now
});

const dbPath = db.getDbPath();
const sha = () => crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
const before = sha();
const countCustomers = () => (db.loadAllData().customers || []).length;
eq('٠) القاعدة فيها عميل واحد قبل أي استيراد', countCustomers(), 1);

// ١) ملف مرفوض: قوائم أساسية ناقصة
const bad = db.importJson(JSON.stringify({ settings: { name: 'x' } }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
eq('١) تحضير ملف ناقص ⇒ مرفوض', bad && bad.success === false, true);
eq('٢) والقاعدة على القرص زي ما هي', sha(), before);
eq('٣) والبيانات زي ما هي', countCustomers(), 1);

// ٢) ملف سليم: التحضير بيرجّع الحمولة بلا كتابة
const good = db.importJson(JSON.stringify({
  customers: [{ id: 'c9', name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  products: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: now
}), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, prepareOnly: true });
eq('٤) تحضير ملف سليم ⇒ نجح', good && good.success === true, true);
eq('٥) ورجّع الحمولة للواجهة', Array.isArray(good && good.data && good.data.customers), true);
eq('٦) و**ما كتبش على القرص** (نفس البصمة)', sha(), before);
eq('٧) والعميل القديم لسه موجود', countCustomers(), 1);

if (fail > 0) { console.log(`import-atomic guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`import-atomic guard: ${pass} passed, ${fail} failed`);
process.exit(0);
