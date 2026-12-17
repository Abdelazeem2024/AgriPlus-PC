/**
 * Agri Plus — اختبارات شاملة للنسخ الاحتياطي والاستعادة الذرية والتشفير والتراجع التلقائي
 * تشغيل: node tests/backup-restore-test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import Module from 'node:module';

const ROOT = process.cwd();
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'agriplus-test-suite-'));
const TEST_USER_DATA = path.join(TEMP_ROOT, 'userData');
const TEST_INSTALL_DIR = path.join(TEMP_ROOT, 'programFiles', 'AgriPlus');
const TEST_BACKUP_DIR = path.join(TEMP_ROOT, 'externalBackups');
fs.mkdirSync(TEST_USER_DATA, { recursive: true });
fs.mkdirSync(TEST_INSTALL_DIR, { recursive: true });
fs.mkdirSync(TEST_BACKUP_DIR, { recursive: true });

import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

// محوّل توافق خفيف بين better-sqlite3 و node:sqlite المدمج في Node 22،
// لأن ملف better_sqlite3.node مُجمَّع لبيئة Electron 33 (ABI 130) ونُبقيه كما هو للبناء النهائي.
function createBetterSqliteCompatClass() {
  return class BetterSqliteCompat {
    constructor(filePath, options = {}) {
      this._db = new DatabaseSync(filePath, { readOnly: !!options.readonly });
    }
    exec(sql) {
      return this._db.exec(sql);
    }
    pragma(stmt, options = {}) {
      const rows = this._db.prepare(`PRAGMA ${stmt}`).all();
      if (options.simple) {
        if (!rows.length) return undefined;
        const firstVal = Object.values(rows[0])[0];
        return firstVal;
      }
      return rows;
    }
    prepare(sql) {
      // تحويل معاملات @name في استعلامات better-sqlite3 إلى :name أو استبدال آمن لكائن المعاملات في node:sqlite
      const normalizedSql = sql.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, ':$1');
      const stmt = this._db.prepare(normalizedSql);
      const wrapArg = (args) => {
        if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && !(args[0] instanceof Uint8Array)) {
          const out = {};
          for (const [k, v] of Object.entries(args[0])) {
            out[k] = v === undefined ? null : v;
          }
          return [out];
        }
        return args.map(a => (a === undefined ? null : a));
      };
      return {
        run: (...args) => stmt.run(...wrapArg(args)),
        get: (...args) => stmt.get(...wrapArg(args)),
        all: (...args) => stmt.all(...wrapArg(args))
      };
    }
    transaction(fn) {
      return (...args) => {
        this._db.exec('BEGIN IMMEDIATE');
        try {
          const res = fn(...args);
          this._db.exec('COMMIT');
          return res;
        } catch (err) {
          try { this._db.exec('ROLLBACK'); } catch { /* ignore */ }
          throw err;
        }
      };
    }
    async backup(destPath) {
      return nodeSqliteBackup(this._db, destPath);
    }
    close() {
      this._db.close();
    }
  };
}

const BetterSqliteCompat = createBetterSqliteCompatClass();

// Mock 'electron' & bridge 'better-sqlite3' cleanly BEFORE requiring Electron .cjs modules in Node CLI
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        getPath: (key) => {
          if (key === 'userData') return TEST_USER_DATA;
          if (key === 'exe') return path.join(TEST_INSTALL_DIR, 'Agri Plus.exe');
          if (key === 'temp') return os.tmpdir();
          return TEST_USER_DATA;
        },
        getVersion: () => '1.7.6',
        isPackaged: true
      }
    };
  }
  if (request === 'better-sqlite3') {
    return BetterSqliteCompat;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { createRequire } = Module;
const require = createRequire(import.meta.url);

const zipUtil = require(path.join(ROOT, 'electron', 'zipUtil.cjs'));
const dbMod = require(path.join(ROOT, 'electron', 'db.cjs'));
const licenseMod = require(path.join(ROOT, 'electron', 'license.cjs'));
const backupArchive = require(path.join(ROOT, 'electron', 'backupArchive.cjs'));
const backupMod = require(path.join(ROOT, 'electron', 'backup.cjs'));

const ctx = {
  dbMod,
  licenseMod,
  userDataDir: TEST_USER_DATA,
  appVersion: '1.7.6',
  appInstallDir: TEST_INSTALL_DIR
};

// ── tip25 (الجولة الثانية): استعادة نسخة قديمة فيها فاتورتان بنفس الرقم ─────────
const { DatabaseSync: RawDb } = await import('node:sqlite');
const LEGACY_ARCHIVE = path.join(TEST_BACKUP_DIR, 'legacy-duplicate-numbers.agpbackup');
const DAY = '2026-12-09';

function emptyPayload() {
  return {
    customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل قديم', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial' },
    auditLogs: [],
    trialStart: DAY
  };
}

dbMod.initDatabase();
dbMod.saveAllData({
  ...emptyPayload(),
  customers: [{ id: 'c1', name: 'أحمد', phone: '0100', address: '', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
  invoices: [
    { id: 'i1', number: 'INV-7', customerId: 'c1', customerName: 'أحمد', date: DAY, subtotal: 100, discount: 0, total: 100, items: [], createdAt: DAY, updatedAt: DAY }
  ],
  auditLogs: [{ id: 'a1', action: 'create', entity: 'invoice', entityId: 'i1', details: '', timestamp: DAY }]
}, { replaceAll: true, fullRestore: true });

// قاعدة قديمة: الرقم المكرر كان مسموحاً قبل الفهرس الفريد
const rawDb = new RawDb(dbMod.getDbPath());
rawDb.exec('DROP INDEX IF EXISTS idx_invoices_number_unique');
rawDb.exec(`INSERT INTO invoices (id, number, customer_id, customer_name, date, subtotal, discount, total, items_json, created_at, updated_at)
  VALUES ('i2','INV-7','c1','أحمد','2026-12-09',200,0,200,'[]','${DAY}','${DAY}')`);
rawDb.close();

const created = await backupArchive.createBackupArchive(ctx, { destFilePath: LEGACY_ARCHIVE, reason: 'legacy_duplicate_numbers' });
console.log('archive created:', created.success, '| manifest auditLogs =', created.manifest && created.manifest.tableCounts && created.manifest.tableCounts.auditLogs);

// الفحص المسبق: نفس الأرشيف لازم يفحص بنجاح — الرسالة اللي كان المحل بيشوفها أولاً
const inspected = await backupArchive.inspectBackupArchive(ctx, LEGACY_ARCHIVE);
console.log('inspect success:', inspected.success, '| error:', inspected.error || '—',
  '| inspect auditLogs =', inspected.tableCounts && inspected.tableCounts.auditLogs,
  '| invoiceRenames =', JSON.stringify(inspected.invoiceRenames));

// المحل يمسح بياناته ثم يستعيد النسخة القديمة
dbMod.saveAllData({ ...emptyPayload() }, { replaceAll: true, fullRestore: true });
const restored = await backupArchive.restoreBackupArchive(ctx, { filePath: LEGACY_ARCHIVE, backupBeforeRestore: false });
console.log('restore success:', restored.success, '| error:', restored.error || '—');

const after = new RawDb(dbMod.getDbPath());
console.log('restored numbers:', JSON.stringify(after.prepare('SELECT number FROM invoices ORDER BY number').all().map(r => r.number)));
console.log('migration audit rows:', JSON.stringify(after.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'migration_rename'").all()));
const metaRows = after.prepare("SELECT value FROM meta WHERE key = 'invoice_migration_renames'").all().map(r => r.value);
const metaValue = metaRows[0] || '{}';
console.log('meta renames:', JSON.stringify(metaRows));
after.close();
const failures = [];
const inspectedRenames = Array.isArray(inspected.invoiceRenames) ? inspected.invoiceRenames : null;
{ const __agriCond = (!inspectedRenames); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('الفحص المسبق ما رجّعش قائمة إعادة التسمية');
else { const __agriCond = (inspectedRenames.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('عدد إعادات التسمية في الفحص ' + inspectedRenames.length + ' مش 1');
else if (!inspectedRenames[0] || !inspectedRenames[0].invoiceId || !inspectedRenames[0].oldNumber || !inspectedRenames[0].newNumber) {
  globalThis.__agriCheck?.(0, 1); failures.push('قائمة الفحص ناقصة الحقول: ' + JSON.stringify(inspectedRenames[0]));
} } }
// الفحص والاستعادة يتكلمان عن نفس الإعادة بنفس الأرقام
const restoredRenames = JSON.parse(metaValue || '{}').renames || [];
if (JSON.stringify(inspectedRenames) !== JSON.stringify(restoredRenames)) {
  globalThis.__agriCheck?.(0, 1); failures.push('قائمة الفحص لا تطابق ما استعادته القاعدة: ' + JSON.stringify(inspectedRenames) + ' ≠ ' + JSON.stringify(restoredRenames));
}
{ const __agriCond = (!inspected.success); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('الفحص المسبق رفض نسخة سليمة: ' + inspected.error); }
{ const __agriCond = (!restored.success); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) failures.push('الاستعادة رفضت نسخة سليمة: ' + restored.error); }
// ١١ ديسمبر (بوابة عدّاد التنفيذ): نفس السبب — مصفوفة فشل يدوية بتخلي عدّاد التنفيذ صفر.
assert.deepEqual(failures, [], failures.join(' | '));
console.log('OK: نسخة قديمة برقم فاتورة مكرّر تُفحص وتُستعاد، والرقمان محفوظان، وإعادة التسمية معلنة');
process.exit(0);
