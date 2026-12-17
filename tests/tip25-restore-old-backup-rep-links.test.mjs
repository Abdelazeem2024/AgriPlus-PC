/**
 * tip25-د8 — نسخة قديمة بلا رابط مندوب تُستعاد ولا تُرفض.
 *
 * قاس المالك على د7: تصدير قديم فيه استلامات بلا `representativeId` (الحقل ما كانش موجود) يرفض
 * الاستعادة كلها برسالة إنجليزية من السواقة: «Provided value cannot be bound to SQLite parameter 2» —
 * ولا يُسمّى سجل ولا يُدلّ على طريق. والمدقّق وسّعها: نفس الرمي في stockReceipts وpayments
 * وrepresentativeReturns (الجداول الثلاثة المربوطة بمندوب في db.cjs)، بينما customers بتتحمل الغياب.
 *
 * ثم الحالة التانية: استلام يشير إلى مندوب محذوف كان يرفض النسخة كلها بجملة تقول «فشل فحص السلامة
 * داخل بيئة التحضير: ok» — تطبع نتيجة الفحص وهي ترفض بسببه. حكم المالك: لا رفض؛ يُستعاد الرابط
 * مفروّغاً إلى «بلا مندوب» ويُعدّ ويُسمّى: كم مستنداً وكم قيمة لم تُربط بمندوب.
 *
 * الاختبار يمشي على مسار الاستعادة الحقيقي (restoreBackupArchive) بملف JSON، قبل وبعد.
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

console.log('\n=== tip25-د8: استعادة نسخة قديمة بلا رابط مندوب ===\n');
const { db, backupArchive, userData } = loadArchiveModule({ tag: 'd8' });
const DAY = '2026-12-09';
const DB_DIR = path.join(userData, 'data');

function payload(overrides = {}) {
  return {
    customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [],
    stockMovements: [], inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [], trialStart: DAY,
    ...overrides
  };
}

function resetDb(data) {
  try { db.closeDb(); } catch { /* ignore */ }
  fs.mkdirSync(DB_DIR, { recursive: true });
  for (const f of fs.readdirSync(DB_DIR)) if (f.startsWith('agri-plus.db')) fs.rmSync(path.join(DB_DIR, f), { force: true });
  db.initDatabase();
  db.saveAllData(data, { replaceAll: true });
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

const receiptNoRep = { id: 'r-old-1', date: DAY, createdAt: DAY, notes: '', totalValue: 14000, paidAmount: 0, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 1400 }] };
const paymentNoRep = { id: 'pay-old-1', amount: 500, date: DAY, createdAt: DAY, notes: '', stockReceiptId: 'r-old-1' };
const repReturnNoRep = { id: 'rr-old-1', date: DAY, createdAt: DAY, notes: '', totalValue: 800, paidAmount: 0, items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitCost: 800 }] };
const rep = { id: 'rep-1', name: 'مندوب أول', phone: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY };

await test('د8.1 نسخة قديمة بلا representativeId تُستعاد، والتحذير يسمّي الاستلامات وقيمتها', async () => {
  resetDb(payload());
  const res = await restore(writeFile(payload({ stockReceipts: [receiptNoRep], payments: [paymentNoRep], representativeReturns: [repReturnNoRep] }), 'old-no-rep.json'));
  assert.equal(res.success, true, 'الاستعادة فشلت: ' + (res.error || ''));
  const d = db.initDatabase();
  const rec = d.prepare('SELECT representative_id AS rep FROM stock_receipts WHERE id = ?').get('r-old-1');
  assert.equal(String(rec.rep), '', 'الاستلام ما اتحفظش «بلا مندوب»: ' + JSON.stringify(rec));
  const warns = (res.warnings || []).join(' | ');
  assert.match(warns, /استلام/, 'ما فيش تحذير يسمّي الاستلامات: ' + warns);
  assert.match(warns, /14000\.00/, 'التحذير مش بيقول القيمة: ' + warns);
  assert.match(warns, /بلا مندوب/, 'التحذير مش بيقول الحالة: ' + warns);
});

await test('د8.2 استلام يشير إلى مندوب محذوف: يُستعاد مفروّغاً، برسالة تسمّي السبب لا «: ok»', async () => {
  resetDb(payload());
  const orphan = { ...receiptNoRep, id: 'r-orphan', representativeId: 'rep-deleted', representativeName: 'مندوب قديم' };
  const res = await restore(writeFile(payload({ representatives: [rep], stockReceipts: [orphan] }), 'orphan-rep.json'));
  assert.equal(res.success, true, 'النسخة اترفضت بسبب رابط ميت: ' + (res.error || ''));
  const d = db.initDatabase();
  const rec = d.prepare('SELECT representative_id AS rep, total_value AS v FROM stock_receipts WHERE id = ?').get('r-orphan');
  assert.equal(String(rec.rep), '', 'الرابط الميت ما اتحذفش');
  assert.equal(Number(rec.v), 14000, 'قيمة الاستلام اتغيّرت — المفروض تفضل كما هي');
  const warns = (res.warnings || []).join(' | ');
  assert.match(warns, /مندوب محذوف/, 'التحذير مش بيقول إن المندوب محذوف: ' + warns);
  assert.match(warns, /14000\.00/, 'التحذير مش بيقول القيمة اللي ما اتربطتش: ' + warns);
});

await test('د8.3 ضابط سالب: مندوب موجود يفضل مربوطاً ولا تحذير بلا سبب', async () => {
  resetDb(payload());
  const tied = { ...receiptNoRep, id: 'r-tied', representativeId: 'rep-1', representativeName: 'مندوب أول' };
  const res = await restore(writeFile(payload({ representatives: [rep], stockReceipts: [tied] }), 'tied-rep.json'));
  assert.equal(res.success, true, 'الاستعادة السليمة فشلت: ' + (res.error || ''));
  const d = db.initDatabase();
  const rec = d.prepare('SELECT representative_id AS rep FROM stock_receipts WHERE id = ?').get('r-tied');
  assert.equal(String(rec.rep), 'rep-1', 'رابط سليم اتفرّغ');
  const warns = (res.warnings || []).join(' | ');
  assert.ok(!/بلا مندوب/.test(warns), 'تحذير بلا سبب على نسخة سليمة: ' + warns);
});

await test('د8.4 رسالة الرفض تسمّي السبب: لا تطبع «ok» وهي ترفض', async () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'electron/backupArchive.cjs'), 'utf8');
  assert.ok(!/فشل فحص السلامة داخل بيئة التحضير: \$\{asExtractedStats\.integrityMessage\}/.test(src),
    'رسالة الرفض لسه تطبع نص الفحص وحده — تقول «: ok» وهي ترفض');
  assert.ok(src.includes('integrityRefusalMessage'), 'ما فيش رسالة رفض تسمّي السبب');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
