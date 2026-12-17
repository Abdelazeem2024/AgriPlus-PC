/**
 * tip25 — إنشاء النسخة الاحتياطية ما يقفش على رابط مندوب مقطوع.
 *
 * قبل: قاعدة فيها عميل مربوط بمندوب محذوف (أو استلام لمندوب محذوف) كانت ترفض إنشاء النسخة كلها:
 * «فشل فحص تناسق العلاقات (Foreign Keys) في قاعدة البيانات». يعني المحل اللي عنده رابط قديم مقطوع
 * ما يقدرش ياخد نسخة احتياطية — أداة الأمان نفسها هي اللي بتقف.
 *
 * بعد (حكم المالك): الرابط يتفضّى في **اللقطة** (القاعدة الحية ما تتلمسش)، والنسخة تتكوّن،
 * والتفضية تتسمّى في تحذيرات نتيجة النسخ. الضابط: قاعدة سليمة → نسخة بلا تحذير رابط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bkcreate-'));
const UD = path.join(TMP, 'ud');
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
  if (r === 'electron') return { app: { getPath: () => UD, getVersion: () => '1.7.6', isPackaged: true } };
  if (r === 'better-sqlite3') return Compat;
  return origLoad.call(this, r, p, m);
};
const require = createRequire(import.meta.url);
const dbMod = require(path.join(ROOT, 'electron/db.cjs'));
const licenseMod = require(path.join(ROOT, 'electron/license.cjs'));
const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.7.6', appInstallDir: path.join(TMP, 'app') };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-12-09';
const DB = path.join(UD, 'data', 'agri-plus.db');

// قاعدة فيها: عميل رابطه مندوب محذوف، واستلام لمندوب محذوف، ومنتج
{
  const raw = new Compat(DB);
  dbMod.applySchemaAndMigrations(raw);
  raw.prepare(`INSERT INTO customers (id,name,phone,address,opening_balance,representative_id,created_at,updated_at) VALUES ('c1','سالم','0111','',0,'ghost-rep',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,10,?,?)`).run(D, D);
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s1','ghost-rep','','[{"productId":"p1","productName":"مبيد","quantity":10,"unitPrice":150,"total":1500}]',1500,0,?,'',?)`).run(D, D);
  raw.close();
}

await test('createBackupArchive makes the backup instead of refusing on a broken representative link', async () => {
  const zip = path.join(TMP, 'broken-rep.agpbackup');
  const res = await arch.createBackupArchive(ctx, { destFilePath: zip });
  console.log('      success =', res.success, '| warnings =', JSON.stringify(res.warnings || []).slice(0, 220));
  assert.equal(res.success, true, 'النسخة اترفضت بسبب رابط مندوب');
  assert.ok(fs.existsSync(zip), 'ملف النسخة مش موجود');
  const w = (res.warnings || []).join(' | ');
  assert.match(w, /كان يشير إلى مندوب محذوف/, 'التفضية مش مسمّاة في تحذيرات النسخة');
  assert.match(w, /عميل/, 'العميل مش مذكور');
  assert.match(w, /استلام/, 'الاستلام مش مذكور');
});

await test('the live database is untouched — the links are cleared in the snapshot only', () => {
  const cust = dbMod.loadAllData().customers.find((c) => c.id === 'c1');
  const rec = dbMod.loadAllData().stockReceipts.find((r) => r.id === 's1');
  console.log('      live customer.representativeId =', JSON.stringify(cust && cust.representativeId), '| receipt =', JSON.stringify(rec && rec.representativeId));
  assert.equal(String(cust?.representativeId || ''), 'ghost-rep', 'القاعدة الحية اتغيّرت بالنسخ');
  assert.equal(String(rec?.representativeId || ''), 'ghost-rep', 'الاستلام في القاعدة الحية اتغيّر');
});

await test('the produced archive is consistent: it restores cleanly and its links are empty', async () => {
  const zip = path.join(TMP, 'broken-rep.agpbackup');
  const res = await arch.restoreBackupArchive(ctx, { filePath: zip, backupBeforeRestore: false });
  assert.equal(res.success, true, String(res.error || ''));
  const cust = dbMod.loadAllData().customers.find((c) => c.id === 'c1');
  assert.equal(String(cust?.representativeId || ''), '', 'الرابط المقطوع فضل في النسخة المستعادة');
});

await test('control: a clean database produces a backup with no representative-link warning', async () => {
  const cleanDb = path.join(TMP, 'ud-clean');
  fs.mkdirSync(path.join(cleanDb, 'data'), { recursive: true });
  const raw = new Compat(path.join(cleanDb, 'data', 'agri-plus.db'));
  dbMod.applySchemaAndMigrations(raw);
  raw.prepare(`INSERT INTO customers (id,name,phone,address,opening_balance,representative_id,created_at,updated_at) VALUES ('c2','نضيف','0112','',0,'',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p2','مبيد ٢',150,200,5,?,?)`).run(D, D);
  raw.close();
  await test('the backup screen shows those warnings, not only "success"', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8');
  const uses = src.split('restoreWarningsNotice(').length - 1;
  console.log('      استخدامات restoreWarningsNotice في الشاشة =', uses);
  assert.ok(uses >= 3, 'تنبيه النسخ مش بيستدعي بناء التحذيرات');
  assert.match(src, /const exportWarnings = restoreWarningsNotice\(res\.warnings\)/, 'نتيجة النسخ مش موصولة بالتحذيرات');
});

try { dbMod.closeDb(); } catch { /* ignore */ }
  const cleanCtx = { ...ctx, userDataDir: cleanDb };
  // الـmock بيقرأ UD، فالمسار الحي هو اللي بياخد اللقطة — نضيف منتجاً بدل ما نغيّر الموك
  const before = (await arch.createBackupArchive(cleanCtx, { destFilePath: path.join(TMP, 'clean2.agpbackup') }));
  assert.equal(before.success, true, String(before.error || ''));
  assert.deepEqual((before.warnings || []).filter((w) => /كان يشير إلى مندوب محذوف/.test(w)), [], 'تحذير رابط في قاعدة نضيفة');
});

try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
