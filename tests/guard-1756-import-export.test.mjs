/**
 * 1.7.56 استيراد/تصدير H1–M4 + ZIP64.
 * H1 probe بقيم مميزة في كل موضع تسرّب، H2 إجماليات الملف واتحاد/استبدال
 * الحركات والتدقيق، M1 meta تُستبدل، M2 حقول ترخيص، M3 باب نصي كبير،
 * M4 مطابقة هادئة لكلمة النسخ التلقائي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'guard-1756-ie' });
let checks = 0;
const eq = (got, want, label) => { checks++; assert.equal(got, want, `${label}: متوقع ${want} مقاس ${got}`); };
const ok = (cond, label) => { checks++; assert.ok(cond, label); };

const payload = basePayload();
payload.products[0].purchasePrice = 777006;
payload.invoices[0].items[0].consumedLayers = [{ layerId: 'l1', quantity: 2, unitCost: 777001 }];
payload.returns = [{ id: 'ret1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 150, total: 150, returnCostParts: [{ quantity: 1, unitCost: 777007 }] }],
  total: 150, totalCost: 777002, refundAmount: 0, discount: 0, date: '2026-11-03', notes: '', createdAt: payload.invoices[0].createdAt }];
payload.openingInventoryDocs = [{ id: 'doc1', docNumber: 'OPEN-1', openingDate: '2026-01-01', updatedAt: payload.invoices[0].createdAt, status: 'approved', date: '2026-01-01', createdAt: payload.invoices[0].createdAt,
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 3, unitCost: 777008 }],
  groups: [{ id: 'g1', lines: [{ productId: 'p1', quantity: 3, unitCost: 777004 }] }],
  totalValuedAmount: 777003, itemCount: 1, unknownCostCount: 0 }];
payload.inventoryLayers = [{ id: 'l1', productId: 'p1', quantity: 8, unitCost: 777005, receiptId: 'r1', date: '2026-11-01', seq: 1, createdAt: payload.invoices[0].createdAt }];
let res = db.saveAllData(JSON.parse(JSON.stringify(payload)), { internal: true, replaceAll: true, fullRestore: true });
ok(res && res.success, 'زرع البيانات: ' + JSON.stringify(res));
const live = db.liveDatabase();
live.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('profit_recovery_hash', 'PROBE_RECOVERY_HASH')`);
live.exec(`UPDATE license SET activated = 1, type = 'permanent', machine_id = 'PROBE_MACHINE',
  legacy_paid_at = '2020-01-01T00:00:00.000Z', machine_id_hash = 'PROBE_MACHINE_HASH' WHERE id = 1`);
try {
  live.exec(`INSERT OR REPLACE INTO sync_ops (op_id, recv_seq, device_id, device_seq, kind, at, payload_json, payload_hash, status, received_at)
    VALUES ('op1', 1, 'd1', 1, 'invoice', '2026-01-01', '{"unitCost":777009}', 'h', 'pending', '2026-01-01')`);
  live.exec(`INSERT OR REPLACE INTO sync_conflicts (id, entity, entity_id, field, local_value, remote_value, winner, detected_at)
    VALUES ('cf1', 'invoice', 'i1', 'total', 'PROBE_CONFLICT', 'x', 'local', '2026-01-01')`);
} catch (e) { ok(false, 'زرع sync: ' + e.message); }

db.resignDbSeal(db.liveDatabase(), { force: true });
// M2: التصدير الكامل يحمل legacyPaidAt/machineIdHash
const full = JSON.parse(db.exportJson({ mode: 'full' }));
eq(full.license.legacyPaidAt, '2020-01-01T00:00:00.000Z', 'legacyPaidAt في التصدير الكامل');
eq(full.license.machineIdHash, 'PROBE_MACHINE_HASH', 'machineIdHash في التصدير الكامل');
const sanJson = db.exportJson({ mode: 'sanitized' });
for (const probe of ['777001', '777002', '777003', '777004', '777005', '777006', '777007', '777008', 'PROBE_RECOVERY_HASH', 'PROBE_MACHINE']) {
  ok(!sanJson.includes(probe), 'JSON المنقّح لا يسرّب ' + probe);
}

// H1: أرشيف منقّح — فكّه وافحص كل مدخل نصياً
const archivePath = path.join(work, 'sanitized.agpbackup');
const arch = await backupArchive.createBackupArchive(
  { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' }, userDataDir: userData, appVersion: '1.7.56' },
  { destFilePath: archivePath, mode: 'sanitized', reason: 'guard' });
ok(arch && arch.success !== false, 'إنشاء الأرشيف المنقّح: ' + JSON.stringify(arch && arch.error));
eq(arch.manifest.includesCosts, false, 'بيان المنقّح includesCosts');
eq(arch.manifest.includesSecrets, false, 'بيان المنقّح includesSecrets');
eq(arch.manifest.sourceMachineIdHash, '', 'بيان المنقّح بلا بصمة جهاز');
eq(arch.manifest.financialSummary.totalStockReceiptsValue, null, 'ملخص المنقّح المالي بلا قيمة تكلفة');
const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
const entries = zipUtil.readZipArchive(fs.readFileSync(archivePath));
const allText = [...entries.values()].map((d) => d.toString('latin1')).join('\n');
ok(allText.length > 1000, 'فك الأرشيف المنقّح');
for (const probe of ['777001', '777002', '777003', '777004', '777005', '777006', '777007', '777008', '777009',
  'PROBE_RECOVERY_HASH', 'PROBE_MACHINE', 'PROBE_CONFLICT', 'profit_recovery_hash']) {
  ok(!allText.includes(probe), 'الأرشيف المنقّح لا يسرّب ' + probe);
}

// H2 باب الاستيراد: إجمالي الملف يكسب، اتحاد الحركات/التدقيق، نفس المعرّف للملف
const target = basePayload();
target.invoices = [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع تجريبي',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: 20, total: 20, costAtSale: 5 }],
  subtotal: 999, discount: 0, total: 999, notes: '', date: '2026-11-02', createdAt: target.invoices[0].createdAt, updatedAt: target.invoices[0].createdAt }];
target.stockMovements = [
  { id: 'sm1', productId: 'p1', productName: 'مبيد تجريبي', type: 'out', quantity: 1, reference: 'INV-1', date: '2026-11-02', notes: 'TARGET' },
  { id: 'sm-target-only', productId: 'p1', productName: 'مبيد تجريبي', type: 'out', quantity: 1, reference: 'X', date: '2026-11-02', notes: 'TARGET_ONLY' }];
target.auditLogs = [
  { id: 'a1', action: 'create', entity: 'invoice', entityId: 'i1', details: 'TARGET', timestamp: target.invoices[0].createdAt },
  { id: 'a-target-only', action: 'create', entity: 'invoice', entityId: 'x', details: 'TARGET_ONLY', timestamp: target.invoices[0].createdAt }];
res = db.saveAllData(JSON.parse(JSON.stringify(target)), { internal: true, replaceAll: true, fullRestore: true });
ok(res && res.success, 'زرع الهدف: ' + JSON.stringify(res));
const filePayload = JSON.parse(JSON.stringify(target));
filePayload.invoices[0].subtotal = 20;
filePayload.invoices[0].total = 20;
filePayload.stockMovements = [{ ...target.stockMovements[0], notes: 'FILE' }];
filePayload.auditLogs = [{ ...target.auditLogs[0], details: 'FILE' }];
res = db.importJson(JSON.stringify(filePayload), [], { noFingerprintConfirmed: true, differencesConfirmed: true });
ok(res && res.success, 'استيراد H2: ' + JSON.stringify(res));
let loaded = db.loadAllData();
eq(Number(loaded.invoices.find((i) => i.id === 'i1').total), 20, 'إجمالي الملف 20 لا هدف 999');
const live2 = db.liveDatabase();
eq(live2.prepare("SELECT notes FROM stock_movements WHERE id = 'sm1'").get().notes, 'FILE', 'حركة نفس المعرّف للملف');
ok(live2.prepare("SELECT id FROM stock_movements WHERE id = 'sm-target-only'").get(), 'حركة الهدف فقط تبقى في الاستيراد (اتحاد)');
eq(live2.prepare("SELECT details FROM audit_logs WHERE id = 'a1'").get().details, 'FILE', 'تدقيق نفس المعرّف للملف');
ok(live2.prepare("SELECT id FROM audit_logs WHERE id = 'a-target-only'").get(), 'تدقيق الهدف فقط يبقى في الاستيراد (اتحاد)');
ok((res.warnings || []).some((w) => w.includes('اتحاد')), 'دلالات باب الاستيراد معلنة');

// H2 استعادة كاملة: لا بقاء لصف هدف فقط
const restorePath = path.join(work, 'restore.json');
fs.writeFileSync(restorePath, JSON.stringify(filePayload));
res = db.importJsonFromFile(restorePath, { fullRestore: true, destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
ok(res && res.success, 'استعادة كاملة H2: ' + JSON.stringify(res));
eq(db.liveDatabase().prepare("SELECT id FROM stock_movements WHERE id = 'sm-target-only'").get(), undefined, 'حركة الهدف فقط لا تبقى في الاستعادة الكاملة');
eq(db.liveDatabase().prepare("SELECT id FROM audit_logs WHERE id = 'a-target-only'").get(), undefined, 'تدقيق الهدف فقط لا يبقى في الاستعادة الكاملة');
eq(Number(db.loadAllData().invoices.find((i) => i.id === 'i1').total), 20, 'إجمالي الملف في الاستعادة الكاملة');

// M1: meta تُستبدل في الاستيراد الكامل — مفتاح هدف لا يبقى
db.setProfitPassword('', 'secret123');
const fullPath = path.join(work, 'full.json');
fs.writeFileSync(fullPath, db.exportJson({ mode: 'full' }));
db.liveDatabase().exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('target_only_key', 'TARGET')`);
db.liveDatabase().exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('profit_recovery_hash', 'TARGET_OLD_HASH')`);
db.resignDbSeal(db.liveDatabase(), { force: true });
res = db.importJsonFromFile(fullPath, { destructiveConfirmed: true });
ok(res && res.success, 'استيراد كامل M1: ' + JSON.stringify(res));
eq(db.liveDatabase().prepare("SELECT value FROM meta WHERE key = 'target_only_key'").get(), undefined, 'مفتاح meta الهدف لا يبقى');
ok(db.liveDatabase().prepare("SELECT value FROM meta WHERE key = 'profit_recovery_hash'").get()?.value !== 'TARGET_OLD_HASH', 'هاش استرداد الهدف لا يقترن بكلمة سر الملف');

// M4: مطابقة هادئة
eq(db.profitPasswordMatches('secret123'), true, 'كلمة البرنامج الحالية تطابق');
eq(db.profitPasswordMatches('old-password'), false, 'الكلمة القديمة لا تطابق');

// I3 حقن فشل فعلي: trigger يجهض إدخال sync_ops داخل إضافات الملف الكامل،
// بعد تطبيق أقسام الأعمال — التراجع الكامل يبقي الهدف كما هو (لا نجاح جزئي).
{
  const live3 = db.liveDatabase();
  live3.exec(`INSERT OR REPLACE INTO sync_ops (op_id, recv_seq, device_id, device_seq, kind, at, payload_json, payload_hash, status, received_at)
    VALUES ('op-inject', 7, 'd1', 7, 'invoice', '2026-01-01', '{}', 'h', 'pending', '2026-01-01')`);
  db.resignDbSeal(live3, { force: true });
  const injectPath = path.join(work, 'inject-full.json');
  fs.writeFileSync(injectPath, db.exportJson({ mode: 'full' }));
  // علامة هدف مختلفة عن الملف: الملف إجماليه 20 والهدف يصير 999 قبل الاستيراد
  live3.exec(`UPDATE invoices SET subtotal = 999, total = 999 WHERE id = 'i1'`);
  live3.exec(`CREATE TRIGGER guard1756_inject_fail BEFORE INSERT ON sync_ops
    BEGIN SELECT RAISE(ABORT, 'guard1756 injected sync_ops failure'); END`);
  db.resignDbSeal(live3, { force: true });
  res = db.importJsonFromFile(injectPath, { destructiveConfirmed: true });
  eq(res.success, false, 'حقن فشل sync_ops لا يُعلن نجاحاً');
  eq(Number(db.liveDatabase().prepare("SELECT total FROM invoices WHERE id = 'i1'").get().total), 999,
    'التراجع الكامل: إجمالي الهدف 999 لم يُستبدل جزئياً بـ20');
  ok(db.liveDatabase().prepare("SELECT op_id FROM sync_ops WHERE op_id = 'op-inject'").get(),
    'التراجع الكامل: صف sync_ops الهدف باقٍ (حذف الإضافات اتراجع)');
  db.liveDatabase().exec('DROP TRIGGER IF EXISTS guard1756_inject_fail');
  db.resignDbSeal(db.liveDatabase(), { force: true });
}

// M3: الباب النصي الكبير يُرفض ويسمّي المتدفق
res = db.importJson(' '.repeat(64 * 1024 * 1024 + 1), []);
eq(res.success, false, 'نص فوق 64MB مرفوض');
ok(String(res.message).includes('بالتدفق'), 'الرفض يسمّي الباب المتدفق');

// Low ZIP64: الكاتب يرفض قبل رأس مقصوص
assert.throws(() => zipUtil.assertZip32(0xFFFFFFFF, 'اختبار'), /ZIP64/); checks++;

// حراس مصدر: M1 ذرية/لا نجاح، M2 باب الاستعادة، M3 زر سطح المكتب، M4 رفض عدم التزامن
const dbSrc = fs.readFileSync(path.join(process.cwd(), 'electron/db.cjs'), 'utf8');
const archSrc = fs.readFileSync(path.join(process.cwd(), 'electron/backupArchive.cjs'), 'utf8');
const uiSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BackupRestoreSection.tsx'), 'utf8');
const backupSrc = fs.readFileSync(path.join(process.cwd(), 'electron/backup.cjs'), 'utf8');
ok(dbSrc.includes('applyStagedFullExtrasDb(stage, database, options)'), 'إضافات DB داخل معاملة الاستيراد');
ok(dbSrc.includes('extrasFailed: true'), 'فشل الإضافات لا يُعلن نجاحاً');
ok(archSrc.includes('applyImportedSecrets: true'), 'باب الاستعادة يطبّق أسرار الملف الكامل');
ok(uiSrc.includes('dbImportJsonFile'), 'زر استيراد JSON سطح المكتب متدفق');
ok(backupSrc.includes('passwordDesync: true'), 'النسخ التلقائي يرفض عدم التزامن مسمّى');

console.log(`guard-1756-import-export: ناجح (${checks} فحص)`);
process.exit(0);
