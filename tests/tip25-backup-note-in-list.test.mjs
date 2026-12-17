/**
 * tip25 — تحذيرات النسخة التلقائية ما تضيعش: تتكتب في سجل النسخة نفسها وتُقرأ في القايمة.
 *
 * النسخة المجدولة بتمشي على نفس createBackupArchive، وما فيش حد بيقرأ نتيجتها — فلو رابط مندوب
 * اتفضّى فيها، المحل عمره ما يعرف. الحل: ملاحظة صغيرة جنب الأرشيف (<name>.notes.json)، وقايمة
 * النسخ بتقراها وتعرضها مع اسم النسخة ووقتها. وتُحذف مع النسخة عند التقليم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bknote-'));
const UD = path.join(TMP, 'ud');
fs.mkdirSync(path.join(UD, 'data'), { recursive: true });
const FOLDER = path.join(TMP, 'backups');
fs.mkdirSync(FOLDER, { recursive: true });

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
const backupMod = require(path.join(ROOT, 'electron/backup.cjs'));
const arch = require(path.join(ROOT, 'electron/backupArchive.cjs'));
const ctx = { dbMod, licenseMod, userDataDir: UD, appVersion: '1.7.6', appInstallDir: path.join(TMP, 'app') };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const D = '2026-12-09';
const DB = path.join(UD, 'data', 'agri-plus.db');
{
  const raw = new Compat(DB);
  dbMod.applySchemaAndMigrations(raw);
  raw.prepare(`INSERT INTO customers (id,name,phone,address,opening_balance,representative_id,created_at,updated_at) VALUES ('c1','سالم','0111','',0,'ghost',?,?)`).run(D, D);
  raw.prepare(`INSERT INTO products (id,name,purchase_price,sale_price,current_stock,created_at,updated_at) VALUES ('p1','مبيد',150,200,10,?,?)`).run(D, D);
  raw.prepare(`INSERT INTO stock_receipts (id,representative_id,representative_name,items_json,total_value,paid_amount,date,notes,created_at) VALUES ('s1','ghost','','[{"productId":"p1","productName":"مبيد","quantity":10,"unitPrice":150,"total":1500}]',1500,0,?,'',?)`).run(D, D);
  raw.close();
}

const zip = path.join(FOLDER, 'agriplus-auto-backup-2026-12-10.agpbackup');

await test('a backup with a cleared link writes its note next to the archive', async () => {
  const res = await arch.createBackupArchive(ctx, { destFilePath: zip, isAuto: true });
  assert.equal(res.success, true, String(res.error || ''));
  const notePath = `${zip}.notes.json`;
  assert.ok(fs.existsSync(notePath), 'مفيش ملاحظة جنب النسخة');
  const note = JSON.parse(fs.readFileSync(notePath, 'utf8'));
  console.log('      الملاحظة:', JSON.stringify(note).slice(0, 200));
  assert.ok((note.warnings || []).join(' | ').includes('بلا مندوب'), 'الملاحظة مش بتسمّي التفضية');
});

await test('the backups list carries that note with the entry', () => {
  const list = backupMod.listBackupsInFolder(FOLDER);
  const entry = (list.files || []).find((f) => f.name === zip.split(path.sep).pop());
  console.log('      ملاحظة القايمة:', JSON.stringify(entry && entry.notes).slice(0, 200));
  assert.ok(entry, 'النسخة مش في القايمة');
  assert.ok(Array.isArray(entry.notes?.warnings) && entry.notes.warnings.length > 0, 'القايمة مش شايفة الملاحظة');
  assert.match(entry.notes.warnings.join(' | '), /بلا مندوب/);
});

await test('control: a clean backup writes no note, and the list shows none', async () => {
  const cleanFolder = path.join(TMP, 'clean-backups');
  fs.mkdirSync(cleanFolder, { recursive: true });
  try { dbMod.closeDb(); } catch { /* ignore */ }
  const raw = new Compat(DB);
  // قاعدة نضيفة فعلاً: لا استلام بلا مندوب ولا رابط مقطوع
  raw.prepare("DELETE FROM stock_receipts").run();
  raw.prepare("UPDATE customers SET representative_id = '' WHERE id = 'c1'").run();
  // الـWAL: الكتابة من وصلة تانية ما تبانش في لقطة بتقرا الملف الرئيسي وحده
  try { raw.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
  raw.close();
  const cleanZip = path.join(cleanFolder, 'agriplus-auto-backup-clean.agpbackup');
  const res = await arch.createBackupArchive(ctx, { destFilePath: cleanZip, isAuto: true });
  assert.equal(res.success, true, String(res.error || ''));
  assert.ok(!fs.existsSync(`${cleanZip}.notes.json`), 'ملاحظة اتكتبت لنسخة نضيفة');
  const list = backupMod.listBackupsInFolder(cleanFolder);
  assert.equal((list.files || []).filter((f) => f.notes).length, 0, 'القايمة عرضت ملاحظة لنسخة نضيفة');
});

await test('pruning removes the note with its backup — no notes for deleted files', async () => {
  const pruneFolder = path.join(TMP, 'prune');
  fs.mkdirSync(pruneFolder, { recursive: true });
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    const f = path.join(pruneFolder, `agriplus-auto-backup-${n}.agpbackup`);
    fs.writeFileSync(f, 'x');
    fs.writeFileSync(`${f}.notes.json`, JSON.stringify({ warnings: ['w'] }));
  }
  // أقدم ملف يُحذف عند الاحتفاظ بسبعة من ثمانية
  const old = path.join(pruneFolder, 'agriplus-auto-backup-a.agpbackup');
  const t = new Date(Date.now() - 3600_000);
  fs.utimesSync(old, t, t);
  const removed = backupMod.pruneOldAutoBackups(pruneFolder, 7);
  console.log('      اتحذف:', removed, '| ملاحظة الملف القديم موجودة؟', fs.existsSync(`${old}.notes.json`));
  assert.ok(removed >= 1, 'التقليم ما حذفش');
  assert.ok(!fs.existsSync(`${old}.notes.json`), 'ملاحظة النسخة المحذوفة فضلت في المجلد');
});

await test('the backups screen renders the note under the entry', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8');
  assert.match(src, /data-backup-note="1"/, 'الشاشة مش بتعرض الملاحظة');
  assert.match(src, /item\.notes\?\.warnings/, 'الشاشة مش بتقرا ملاحظات النسخة');
});

try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
