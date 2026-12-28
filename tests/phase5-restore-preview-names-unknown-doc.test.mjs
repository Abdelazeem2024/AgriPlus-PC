/**
 * التحذير بيظهر في شاشة المعاينة **قبل** الاستعادة، ومسمّى بالتاريخ.
 *
 * المقيس (القارئ D): عند إنشاء النسخة `warnings=[]`، وعند الفحص قبل التأكيد `warnings=[]`،
 * وبعد النجاح بس حوار واحد بيختفي. يعني المحل بيعرف إن فيه مستند مجهول بعد ما البيانات اتغيّرت.
 *
 * بيشتغل على الموديولات الحقيقية (`db.cjs` + `backupArchive.cjs`) بأرشيف حقيقي على القرص.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'previewwarn-'));
const UD = path.join(TMP, 'userData');
fs.mkdirSync(path.join(UD, 'data'), { recursive: true });

class Compat {
  constructor(f, o = {}) { this._db = new DatabaseSync(f, { readOnly: !!o.readonly }); }
  exec(s) { return this._db.exec(s); }
  pragma(s, o = {}) { const r = this._db.prepare(`PRAGMA ${s}`).all(); return o.simple ? (r.length ? Object.values(r[0])[0] : undefined) : r; }
  prepare(s) {
    const st = this._db.prepare(s.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, ':$1'));
    const w = (a) => (a.length === 1 && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0]) && !(a[0] instanceof Uint8Array))
      ? [Object.fromEntries(Object.entries(a[0]).map(([k, v]) => [k, v === undefined ? null : v]))]
      : a.map((x) => (x === undefined ? null : x));
    return { run: (...a) => st.run(...w(a)), get: (...a) => st.get(...w(a)), all: (...a) => st.all(...w(a)) };
  }
  transaction(fn) {
    return (...a) => { this._db.exec('BEGIN IMMEDIATE'); try { const r = fn(...a); this._db.exec('COMMIT'); return r; } catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; } };
  }
  async backup(d) { return nodeSqliteBackup(this._db, d); }
  close() { this._db.close(); }
}

const origLoad = Module._load;
Module._load = function (r, p, m) {
  if (r === 'electron') return { app: { getPath: () => UD, getVersion: () => '1.7.10', isPackaged: true } };
  if (r === 'better-sqlite3') return Compat;
  return origLoad.call(this, r, p, m);
};
const require = createRequire(import.meta.url);

const dbMod = require(path.join(ROOT, 'electron/db.cjs'));
const licenseMod = require(path.join(ROOT, 'electron/license.cjs'));
const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.7.10', appInstallDir: path.join(TMP, 'app') };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-12-01';
const DB = path.join(UD, 'data', 'agri-plus.db');
{
  // بنكتب من نفس مسار البرنامج (`saveAllData`) وبعدين بنخلّي القيمة NULL — زي ما بتوصل من استعادة
  // قديمة أو من قراءة فاشلة. الكتابة اليدوية بـINSERT كانت بتخلي القيمة 0 والعدّاد ما بيشوفهاش.
  dbMod.initDatabase();
  const seeded = dbMod.saveAllData({
    customers: [], representatives: [{ id: 'r1', name: 'مندوب الدلتا', phone: '0111', company: '', region: '', notes: '', status: 'active', createdAt: D, updatedAt: D }],
    products: [], invoices: [], collections: [], returns: [], payments: [], stockMovements: [],
    inventoryLayers: [], representativeReturns: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    stockReceipts: [{ id: 's1', representativeId: 'r1', representativeName: 'مندوب الدلتا', items: [], totalValue: 1500, paidAmount: 0, date: D, notes: '', createdAt: D }],
    auditLogs: [], settings: { name: 'محل', phone: '', address: '', logo: '', currency: 'ج.م', hasProfitPassword: false },
    license: { activated: false, type: 'trial', machineId: '' }, trialStart: D
  }, { replaceAll: true, fullRestore: true });
  assert.equal(seeded.success, true, 'تجهيز القاعدة فشل: ' + (seeded.error || ''));
  const raw = new Compat(DB);
  raw.prepare("UPDATE stock_receipts SET total_value = NULL WHERE id = 's1'").run();
  raw.close();
}

const archivePath = path.join(TMP, 'b.agpbackup');

console.log('\n=== التحذير في المعاينة قبل الاستعادة ===\n');

await test('٠) نسخة من قاعدة فيها استلام قيمته غير مخزَّنة', async () => {
  const res = await arch.createBackupArchive(ctx, { destFilePath: archivePath });
  assert.equal(res.success, true, 'فشل إنشاء النسخة: ' + (res.error || ''));
  assert.ok(fs.existsSync(archivePath), 'ملف النسخة مش موجود');
  // تشخيص: إيه اللي في قاعدة النسخة نفسها؟
  const ex = await arch.extractArchiveDatabaseForInspection(archivePath, '', UD);
  if (ex.ok && ex.dbPath) {
    const tmp = path.join(TMP, 'inside.db');
    fs.copyFileSync(ex.dbPath, tmp); if (ex.cleanup) ex.cleanup();
    const q = new Compat(tmp);
    console.log('      DEBUG inside total_value =', JSON.stringify(q.prepare("SELECT total_value FROM stock_receipts WHERE id='s1'").get()));
    const st = dbMod.inspectDatabaseIntegrityAndStats(q);
    console.log('      DEBUG inside unknownCount =', st.financialSummary && st.financialSummary.stockReceiptsValueUnknownCount, '| warning:', String(dbMod.unknownDocumentValuesWarning(st, q)).slice(0, 80));
    q.close();
  } else { console.log('      DEBUG extract failed', ex.error); }
});

await test('١) الفحص قبل التأكيد بيرجّع تحذير مش فاضي', async () => {
  const v = await arch.inspectBackupArchive(ctx, archivePath, '', false);
  console.log('      DEBUG success=', v.success, 'warnings=', JSON.stringify(v.warnings), 'fin=', JSON.stringify(v.financialSummary && v.financialSummary.stockReceiptsValueUnknownCount));
  assert.equal(v.success !== false && v.ok !== false, true, 'الفحص فشل: ' + (v.error || ''));
  const warnings = Array.isArray(v.warnings) ? v.warnings : [];
  assert.ok(warnings.length > 0, 'المعاينة ساكتة والمستند مجهول — التحذير بيظهر بعد الاستعادة بس');
});

await test('٢) والتحذير بيسمّي المستند بتاريخه ومندوبه', async () => {
  const v = await arch.inspectBackupArchive(ctx, archivePath, '', false);
  const joined = (v.warnings || []).join(' | ');
  assert.match(joined, /2026-12-01/, 'تاريخ المستند مش في تحذير المعاينة: ' + joined);
  assert.match(joined, /مندوب الدلتا/, 'المندوب مش مسمّى: ' + joined);
});

await test('٣) وبيقول إنه مستبعد (المعنى محفوظ)', async () => {
  const v = await arch.inspectBackupArchive(ctx, archivePath, '', false);
  assert.match((v.warnings || []).join(' | '), /مستبعد/, 'التحذير مش بيقول إن المستند مستبعد');
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
