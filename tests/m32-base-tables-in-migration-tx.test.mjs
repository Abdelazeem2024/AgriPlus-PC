/**
 * حارس M-32 — إنشاء الجداول الأساسية جوا معاملة الترقية.
 *
 * العيب (1.7.22): `ensureBaseTables` كانت بتتنفذ قبل `database.transaction`، فانقطاع في نص
 * الترقية (كهربا، قرص، خطأ) بيسيب ملفاً نص مرقّى: ١٧ جدول أساسي مكتوبين، و`schema_version` لسه 1.
 *
 * الحارس بيفشل لو الملف بعد الفشل فيه أي جدول أساسي (يعني الإنشاء وقع برا المعاملة).
 * الطريقة: ملف قديم بـ`schema_version=1` وعليه قيد يرفض كتابة النسخة الحالية (تُقرأ من db.cjs) في آخر الترقية،
 * فبنشغّل `initDatabase` وبنقرأ الملف بعدها باتصال مستقل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { SqliteCompat } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function loadDbAt(userData) {
  const electronStub = {
    app: { getPath: () => userData, getName: () => 'agri-plus', getVersion: () => '1.7.22', isPackaged: false, getAppPath: () => ROOT },
    ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
  };
  const originalLoad = Module._load;
  // تعديل مقصود ١٢/١٢ (سبب قياس، مش شرط): التحميل كان بياخد `better-sqlite3` الحقيقي، ومبني
  // لـABI إلكترون — فالتحميل التاني في نفس العملية بيرمي «Module did not self-register» وبيقرا
  // حارساً سليماً على إنه أحمر. كل حراس الشجرة بتحوّل `better-sqlite3` لـ`SqliteCompat` من
  // الهيلبر. الشرط والسيناريو زي ما هما: نفس db.cjs، نفس الداتا، نفس التأكيدات.
  Module._load = function (request) {
    if (request === 'electron') return electronStub;
    if (request === 'better-sqlite3') return SqliteCompat;
    return originalLoad.apply(this, arguments);
  };
  try {
    const p = path.join(ROOT, 'electron', 'db.cjs');
    delete require.cache[require.resolve(p)];
    return require(p);
  } finally { Module._load = originalLoad; }
}

console.log('\n=== M-32: انقطاع في نص الترقية ===\n');

await test('فشل في آخر الترقية ما بيسيبش جدولاً أساسياً واحداً على القرص', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-m32-'));
  const userData = path.join(work, 'userData');
  const dataDir = path.join(userData, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'agri-plus.db');
  const seed = new DatabaseSync(dbPath);
  const currentSchema = (fs.readFileSync(path.join(ROOT, 'electron/db.cjs'), 'utf8').match(/CURRENT_SCHEMA_VERSION = '(\d+)'/) || [])[1];
  assert.ok(currentSchema && currentSchema !== '1', 'رقم المخطط الحالي مش مقروء من db.cjs');
  seed.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL CHECK (value <> '${currentSchema}'));`);
  seed.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '1')").run();
  seed.prepare("INSERT INTO meta (key, value) VALUES ('invoice_seq', '0')").run();
  seed.close();

  const db = loadDbAt(userData);
  let threw = false;
  try { db.initDatabase(); } catch { threw = true; }
  assert.equal(threw, true, 'الترقية ما رمتش رغم قيد يمنع كتابة النسخة الحالية');

  const after = new DatabaseSync(dbPath);
  const tables = after.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name);
  const version = after.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value;
  after.close();
  assert.deepEqual(tables, ['meta'], 'جداول أساسية اتكتبت برا معاملة الترقية: ' + tables.join(', '));
  assert.equal(version, '1', 'رقم المخطط اتغيّر رغم فشل الترقية');
  fs.rmSync(work, { recursive: true, force: true });
});

await test('الترقية السليمة بتكتب الجداول ورقم المخطط مع بعض', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-m32b-'));
  const userData = path.join(work, 'userData');
  fs.mkdirSync(path.join(userData, 'data'), { recursive: true });
  const db = loadDbAt(userData);
  const conn = db.initDatabase();
  const version = conn.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value;
  const tables = conn.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  assert.equal(version, db.CURRENT_SCHEMA_VERSION);
  assert.ok(tables.includes('stock_movements') && tables.includes('customers'), 'جداول أساسية ناقصة: ' + tables.length);
  fs.rmSync(work, { recursive: true, force: true });
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
