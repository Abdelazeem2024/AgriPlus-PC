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
      },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (v) => Buffer.from('enc:' + v, 'utf8'),
        decryptString: (b) => Buffer.from(b).toString('utf8').replace(/^enc:/, '')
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

// شعار PNG حقيقي 1x1 بكسل للاختبار الفعلي للمرفقات الثنائية
const SAMPLE_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✔ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✖ ${name}:`, err?.stack || err?.message || err);
  }
}

function buildRichDataset(countScale = 1) {
  const now = '2026-12-08T10:00:00.000Z';
  const stockMovements = [];
  for (let i = 0; i < 2500 * countScale; i++) {
    stockMovements.push({
      id: `mov-${i}`,
      productId: 'prod-1',
      productName: 'مبيد سوبر أجري ١ لتر',
      type: i % 2 === 0 ? 'sale' : 'purchase',
      quantity: 1 + (i % 3),
      reference: `REF-${i}`,
      date: '2026-12-08',
      notes: `حركة مخزنية رقم ${i}`
    });
  }
  const auditLogs = [];
  for (let i = 0; i < 620 * countScale; i++) {
    auditLogs.push({
      id: `aud-${i}`,
      action: 'update',
      entity: 'product',
      entityId: 'prod-1',
      details: `سجل مراجعة باللغة العربية رقم ${i}`,
      timestamp: now
    });
  }

  return {
    customers: [
      {
        id: 'cust-1',
        name: 'الحاج أحمد الزيات — مزرعة النور',
        phone: '01001234567',
        address: 'مركز بدر - البحيرة',
        region: 'البحيرة',
        notes: 'عميل رئيسي جملة',
        status: 'active',
        representativeId: 'rep-1',
        openingBalance: 1500.5,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'cust-2',
        name: 'شركة الوادي الأخضر',
        phone: '01112223334',
        address: 'النوبارية',
        region: 'النوبارية',
        notes: '',
        status: 'active',
        openingBalance: 250,
        createdAt: now,
        updatedAt: now
      }
    ],
    representatives: [
      {
        id: 'rep-1',
        name: 'م. محمود الشاذلي',
        phone: '01234567890',
        company: 'شركة كيميا مصر',
        region: 'غرب الدلتا',
        notes: 'مندوب توريد مبيدات',
        createdAt: now,
        updatedAt: now
      }
    ],
    products: [
      {
        id: 'prod-1',
        name: 'مبيد سوبر أجري ١ لتر',
        tradeName: 'Super Agri 1L',
        activeIngredient: 'إيمامكتين بنزوات',
        concentration: '5.7% WDG',
        company: 'كيميا مصر',
        unit: 'عبوة',
        purchasePrice: 120,
        salePrice: 165,
        minStock: 10,
        currentStock: 85,
        category: 'insecticide',
        notes: 'يحفظ في مكان جاف',
        createdAt: now,
        updatedAt: now
      }
    ],
    invoices: [
      {
        id: 'inv-1',
        number: 'INV-2026-0001',
        customerId: 'cust-1',
        customerName: 'الحاج أحمد الزيات — مزرعة النور',
        items: [{ productId: 'prod-1', productName: 'مبيد سوبر أجري ١ لتر', quantity: 5, unitPrice: 165, purchasePrice: 120, total: 825 }],
        subtotal: 825,
        discount: 25,
        total: 800,
        notes: 'فاتورة آجل 15 يوم',
        date: '2026-12-08',
        createdAt: now,
        updatedAt: now
      }
    ],
    collections: [
      {
        id: 'col-1',
        customerId: 'cust-1',
        customerName: 'الحاج أحمد الزيات — مزرعة النور',
        amount: 500,
        date: '2026-12-08',
        notes: 'تحصيل نقدي',
        createdAt: now
      }
    ],
    returns: [
      {
        id: 'ret-1',
        invoiceId: 'inv-1',
        customerId: 'cust-1',
        customerName: 'الحاج أحمد الزيات — مزرعة النور',
        items: [{ productId: 'prod-1', productName: 'مبيد سوبر أجري ١ لتر', quantity: 1, unitPrice: 165, total: 165 }],
        total: 165,
        totalCost: 120,
        refundAmount: 165,
        date: '2026-12-08',
        notes: 'مرتجع سليم',
        createdAt: now
      }
    ],
    stockReceipts: [
      {
        id: 'rec-1',
        representativeId: 'rep-1',
        representativeName: 'م. محمود الشاذلي',
        items: [{ productId: 'prod-1', productName: 'مبيد سوبر أجري ١ لتر', quantity: 50, purchasePrice: 120, total: 6000 }],
        totalValue: 6000,
        paidAmount: 2000,
        date: '2026-12-01',
        notes: 'توريدة أول الشهر',
        createdAt: now
      }
    ],
    representativeReturns: [
      {
        id: 'rret-1',
        representativeId: 'rep-1',
        representativeName: 'م. محمود الشاذلي',
        items: [{ productId: 'prod-1', productName: 'مبيد سوبر أجري ١ لتر', quantity: 2, purchasePrice: 120, total: 240 }],
        totalValue: 240,
        date: '2026-12-03',
        notes: 'مرتجع للمندوب',
        createdAt: now
      }
    ],
    payments: [
      {
        id: 'pay-1',
        representativeId: 'rep-1',
        representativeName: 'م. محمود الشاذلي',
        amount: 1500,
        date: '2026-12-05',
        notes: 'دفعة حساب',
        createdAt: now
      }
    ],
    stockMovements,
    inventoryLayers: [
      { id: 'lay-1', productId: 'prod-1', quantity: 85, unitCost: 120, receiptId: 'rec-1', date: '2026-12-01' }
    ],
    openingInventoryDocs: [
      {
        id: 'opd-1',
        docNumber: 'OPN-0001',
        openingDate: '2026-11-01',
        createdAt: now,
        updatedAt: now,
        approvedAt: now,
        createdBy: 'صاحب المحل',
        approvedBy: 'صاحب المحل',
        status: 'approved',
        entryMode: 'manual',
        groups: [{ id: 'g1', name: 'شركة كيميا مصر' }],
        items: [{ productId: 'prod-1', quantity: 35, unitCost: 120 }],
        itemCount: 1,
        totalQuantity: 35,
        totalValuedAmount: 4200,
        unknownCostCount: 0,
        notes: 'بضاعة بداية المدة'
      }
    ],
    openingInventoryAdjustments: [
      {
        id: 'opa-1',
        docId: 'opd-1',
        docNumber: 'OPN-0001',
        adjustmentType: 'reconciliation',
        reason: 'تسوية جرد أولي',
        adjustedBy: 'صاحب المحل',
        date: '2026-11-02',
        createdAt: now,
        items: [{ productId: 'prod-1', deltaQuantity: 2 }],
        notes: 'تعديل سليم'
      }
    ],
    settings: {
      name: 'مؤسسة النصر للمبيدات والأسمدة',
      phone: '01099887766',
      address: 'المنيا - طريق مصر أسوان الزراعي',
      logo: SAMPLE_PNG_DATA_URL,
      currency: 'ج.م',
      profitPassword: 'secret-profit-pass'
    },
    license: { activated: false, type: 'trial', machineId: '', licenseCode: '' },
    auditLogs,
    trialStart: '2026-12-01T00:00:00.000Z'
  };
}

// ── 1. اختبارات ZIP القياسي والحماية من Zip-Slip ──
await test('1. ZIP writer/reader handles UTF-8 Arabic names and rejects Zip-Slip & corruption', async () => {
  const zipPath = path.join(TEMP_ROOT, 'test-archive.zip');
  const arabicBuf = Buffer.from('بيانات اختبار عربية سليمة ١٢٣', 'utf8');
  zipUtil.writeZipFile(zipPath, [
    { name: 'manifest.json', data: Buffer.from('{"ok":true}', 'utf8'), compress: true },
    { name: 'مرفقات/بيان-عربي.txt', data: arabicBuf, compress: true }
  ]);
  const map = zipUtil.readZipArchive(fs.readFileSync(zipPath));
  assert.equal(map.get('مرفقات/بيان-عربي.txt').toString('utf8'), 'بيانات اختبار عربية سليمة ١٢٣');

  assert.throws(() => zipUtil.sanitizeZipEntryName('../outside.txt'), /Path Traversal/);
  assert.throws(() => zipUtil.sanitizeZipEntryName('/etc/passwd'), /Path Traversal/);
  assert.throws(() => zipUtil.sanitizeZipEntryName('C:\\Windows\\system32\\cmd.exe'), /Path Traversal/);
});

// ── 2. اختبار النسخ والترقية التلقائية Pre-Migration Safety Copy ──
await test('2. Pre-migration safety hook protects older SQLite v1 databases before schema upgrade', async () => {
  const dbPath = dbMod.getDbPath();
  if (fs.existsSync(dbPath)) { dbMod.closeDb(); fs.unlinkSync(dbPath); }

  // بناء قاعدة بيانات قديمة v1 فعلياً تفتقد عموداً أو تحتوي schema_version = '1'
  const oldDb = new dbMod.Database(dbPath);
  oldDb.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta (key, value) VALUES ('schema_version', '1');
    CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT DEFAULT '', address TEXT DEFAULT '', region TEXT DEFAULT '', notes TEXT DEFAULT '', status TEXT DEFAULT 'active', representative_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO customers (id, name, created_at, updated_at) VALUES ('old-c1', 'عميل من النسخة القديمة v1', '2025-01-01', '2025-01-01');
  `);
  oldDb.close();

  let hookTriggered = false;
  let safetyCopyPath = '';
  dbMod.setBeforeSchemaMigrateHook((database, targetDbPath, prevSchema, nextSchema) => {
    hookTriggered = true;
    assert.equal(prevSchema, '1');
    assert.equal(nextSchema, dbMod.CURRENT_SCHEMA_VERSION);
    safetyCopyPath = backupMod.runPreMigrationSafetyCopy(database, targetDbPath, prevSchema, nextSchema, TEST_USER_DATA);
  });

  const upgradedDb = dbMod.initDatabase();
  assert.equal(hookTriggered, true);
  assert.ok(safetyCopyPath && fs.existsSync(safetyCopyPath), 'Pre-migration safety DB copy should exist');
  assert.ok(fs.existsSync(`${safetyCopyPath}.meta.json`), 'Pre-migration safety metadata JSON should exist');

  const metaVer = upgradedDb.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
  assert.equal(metaVer, dbMod.CURRENT_SCHEMA_VERSION);
  const cust = upgradedDb.prepare("SELECT name FROM customers WHERE id = 'old-c1'").get();
  assert.equal(cust?.name, 'عميل من النسخة القديمة v1');
  dbMod.setBeforeSchemaMigrateHook(null);
});

// ── 3. اختبار دورة التصدير والاستعادة الكاملة (Round-Trip .agpbackup) بدون تشفير ──
const unencryptedArchivePath = path.join(TEST_BACKUP_DIR, 'full-roundtrip-unencrypted.agpbackup');
let richDataset;

await test('3. Round-Trip Export & Atomic Restore preserves 100% of 14 tables (no truncation), WAL data, PNG logo, and UI darkMode', async () => {
  richDataset = buildRichDataset(1);
  dbMod.initDatabase();
  // لقطة كاملة معلنة: الحفظ الجزئي لا يحذف صفاً غائباً عنه بعد البند 12
  dbMod.saveAllData(richDataset, { replaceAll: true });

  // التحقق من تصدير JSON لا يقتطع الحركات أو السجلات ولا يكشف profitPassword
  const exportedJson = JSON.parse(dbMod.exportJson());
  assert.equal(exportedJson.stockMovements.length, 2500);
  // تعديل معلن (11 ديسمبر، بند م11): شرط الرابعة ٢ بقى بيكتب سطر تدقيق لكل صف بيتشال من الحفظ،
  // والاختبار ٢ قبله بيسيب العميل old-c1 في نفس قاعدة البيانات، فالحفظ اللقطة بيشيله ويسجّله.
  // المقصود الأصلي «الـ620 سطر بتوع اللقطة ما اتقطعوش» لسه مقيس — بس من غير سطور الحذف.
  const removalAuditRows = exportedJson.auditLogs.filter((a) => String(a.id).startsWith('rm-'));
  // قفل من القارئ (١١ ديسمبر): الطرح لوحده مفتوح — لو ضاع سطر من الـ620 وظهر سطر حذف زيادة في نفس
  // الوقت، الحساب يطلع 620 والتست يعدّي وهو غلط. العدد المتوقَّع لسطور الحذف هنا واحد بالظبط.
  assert.equal(removalAuditRows.length, 1, 'سطور حذف غير متوقعة');
  assert.equal(exportedJson.auditLogs.length - removalAuditRows.length, 620);
  assert.match(exportedJson.settings.profitPassword, /^scrypt:/, 'التصدير الكامل يحمل هاش كلمة الأرباح (كل حرف)');
  assert.ok(!JSON.parse(dbMod.exportJson({ mode: 'sanitized' })).settings.profitPassword, 'المنقّح يحمل كلمة الأرباح');

  const exportRes = await backupArchive.createBackupArchive(ctx, {
    destFilePath: unencryptedArchivePath,
    uiPreferences: { darkMode: false, darkDefaultFlag: '1' },
    backupConfig: { enabled: true, frequency: 'daily', scheduledTime: 'upon_open', retentionCount: 15, backupPath: TEST_BACKUP_DIR },
    reason: 'test_roundtrip'
  });

  assert.equal(exportRes.success, true);
  assert.equal(exportRes.manifest.complete, true);
  assert.equal(exportRes.manifest.tableCounts.stockMovements, 2500);
  assert.equal(exportRes.manifest.tableCounts.auditLogs - removalAuditRows.length, 620); // نفس سبب السطر ٤٢٣: سطور الحذف من م11 برّه الـ620
  assert.equal(exportRes.manifest.tableCounts.openingInventoryDocs, 1);
  assert.equal(exportRes.manifest.tableCounts.openingInventoryAdjustments, 1);
  assert.equal(exportRes.manifest.hasLogo, true);

  // تعديل وتدمير البيانات الحية تماماً لمحاكاة جهاز جديد أو مسح كامل
  dbMod.saveAllData({
    // استبدال صريح معلن: الحذف لا يحدث إلا بطلب المستدعي بعد البند 12
    customers: [{ id: 'temp-1', name: 'بيانات مؤقتة مختلفة', createdAt: '2026-12-08', updatedAt: '2026-12-08' }],
    representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'اسم آخر', phone: '', address: '', logo: '', currency: 'USD', profitPassword: '' },
    license: { activated: false, type: 'trial' },
    auditLogs: [],
    trialStart: '2026-12-08T00:00:00.000Z'
    // إعادة ضبط تحضيرية، ليست اختبار حذف: المحل يُمسح عمداً لاختبار الاستعادة من أرشيف كامل.
  }, { replaceAll: true, fullRestore: true });

  // معاينة قبل الاستعادة
  const inspectRes = await backupArchive.inspectBackupArchive(ctx, unencryptedArchivePath);
  assert.equal(inspectRes.success, true);
  assert.equal(inspectRes.integrityVerified, true);
  assert.equal(inspectRes.attachmentsVerified, true);
  assert.equal(inspectRes.tableCounts.customers, 2);
  assert.equal(inspectRes.tableCounts.stockMovements, 2500);

  // الاستعادة الفعلية مع نسخة أمان تلقائية
  const restoreRes = await backupArchive.restoreBackupArchive(ctx, {
    filePath: unencryptedArchivePath,
    backupBeforeRestore: true,
    currentUiPreferences: { darkMode: true }
  });

  assert.equal(restoreRes.success, true);
  assert.ok(restoreRes.safetyBackupPath && fs.existsSync(restoreRes.safetyBackupPath), 'Pre-restore safety backup must exist');
  assert.equal(restoreRes.restoredUiPreferences.darkMode, false);

  // تحقق أن نسخة الأمان تحتوي فعلاً البيانات السابقة المؤقتة (1 عميل)
  const inspectSafety = await backupArchive.inspectBackupArchive(ctx, restoreRes.safetyBackupPath);
  assert.equal(inspectSafety.success, true);
  assert.equal(inspectSafety.tableCounts.customers, 1);

  // تحقق من تطابق القاعدة الحية المستعادة 1:1 بدون أي نقص أو اقتطاع
  const liveLoaded = dbMod.loadAllData();
  assert.equal(liveLoaded.customers.length, 2);
  assert.equal(liveLoaded.customers[0].name, 'الحاج أحمد الزيات — مزرعة النور');
  assert.equal(liveLoaded.settings.name, 'مؤسسة النصر للمبيدات والأسمدة');
  assert.equal(liveLoaded.settings.logo, SAMPLE_PNG_DATA_URL);
  assert.equal(liveLoaded.settings.profitPassword, '');
  assert.equal(liveLoaded.settings.hasProfitPassword, true);
  assert.equal(dbMod.verifyProfitPassword('secret-profit-pass').valid, true);
  assert.equal(liveLoaded.openingInventoryDocs.length, 1);
  assert.equal(liveLoaded.openingInventoryAdjustments.length, 1);

  const fullExportAfterRestore = JSON.parse(dbMod.exportJson());
  assert.equal(fullExportAfterRestore.stockMovements.length, 2500);
  assert.equal(fullExportAfterRestore.auditLogs.length - fullExportAfterRestore.auditLogs.filter((a) => String(a.id).startsWith('rm-')).length, 620); // م11: سطور حذف الاستعادة برّه الـ620

  const liveStats = dbMod.inspectDatabaseIntegrityAndStats();
  assert.equal(liveStats.integrityOk, true);
  assert.equal(liveStats.foreignKeysOk, true);
  assert.equal(liveStats.financialSummary.totalInvoicesSales, 800);
  assert.equal(liveStats.financialSummary.totalCustomersOpeningBalance, 1750.5);
});

// ── 4. اختبار تنبيه استعادة نفس النسخة (Duplicate Guard) ونسخة أقل سجلات ──
await test('4. Inspect detects already-imported backupId duplicate and warns on smaller/older backup', async () => {
  const reInspect = await backupArchive.inspectBackupArchive(ctx, unencryptedArchivePath);
  assert.equal(reInspect.success, true);
  assert.ok(reInspect.warnings.some(w => w.includes('سبق استعادة هذه النسخة')), 'Should warn on duplicate backupId');

  // مقارنة نسخة أصغر مقابل القاعدة الحالية الأكبر
  const safetyFiles = fs.readdirSync(path.join(TEST_USER_DATA, 'safety-backups')).filter(f => f.endsWith('.agpbackup'));
  const smallerInspect = await backupArchive.inspectBackupArchive(ctx, path.join(TEST_USER_DATA, 'safety-backups', safetyFiles[0]));
  assert.equal(smallerInspect.success, true);
  // حكم 21:28/21:37: التحذير صار بالتاريخ وبما سيُحذف بالأسماء، لا بمقارنة عددين.
  // العقد الجديد: restoreImpact يحمل تاريخ النسخة وتاريخ آخر حركة على الجهاز وما سيُحذف بالجداول.
  assert.ok(smallerInspect.restoreImpact, 'Should expose restoreImpact');
  assert.ok(smallerInspect.restoreImpact.backupDate, 'Should expose the backup date');
  assert.ok(smallerInspect.restoreImpact.liveLatestActivityAt, 'Should expose the latest activity on this machine');
  assert.ok(Object.values(smallerInspect.restoreImpact.removedByTable).reduce((a, b) => a + b, 0) > 0, 'Should report what the restore will remove');
});

// ── 5. اختبار التشفير AES-256-GCM + scryptSync وكلمة المرور الخاطئة ──
const encryptedArchivePath = path.join(TEST_BACKUP_DIR, 'encrypted-backup.agpbackup');
await test('5. Encrypted AES-256-GCM backup enforces password, never stores password in plain bytes, and restores cleanly', async () => {
  const secretPwd = 'AgriPass#2026!';
  const expRes = await backupArchive.createBackupArchive(ctx, {
    destFilePath: encryptedArchivePath,
    password: secretPwd,
    uiPreferences: { darkMode: true },
    reason: 'test_encrypted'
  });
  assert.equal(expRes.success, true);
  assert.equal(expRes.manifest.encrypted, true);

  // التأكد أن كلمة المرور غير مخزنة في أي بايت خام أو manifest داخل الملف
  const rawArchiveBytes = fs.readFileSync(encryptedArchivePath);
  assert.equal(rawArchiveBytes.includes(Buffer.from(secretPwd, 'utf8')), false);

  const noPwdInspect = await backupArchive.inspectBackupArchive(ctx, encryptedArchivePath, '');
  assert.equal(noPwdInspect.success, false);
  assert.equal(noPwdInspect.needsPassword, true);

  const wrongPwdInspect = await backupArchive.inspectBackupArchive(ctx, encryptedArchivePath, 'WrongPassword99');
  assert.equal(wrongPwdInspect.success, false);
  assert.equal(wrongPwdInspect.wrongPassword, true);

  const okInspect = await backupArchive.inspectBackupArchive(ctx, encryptedArchivePath, secretPwd);
  assert.equal(okInspect.success, true);
  assert.equal(okInspect.encrypted, true);
  assert.equal(okInspect.tableCounts.stockMovements, 2500);
});

// ── 6. اختبار تلف الملف وكشف SHA-256 دون المساس بالبيانات الحية ──
await test('6. Corrupted archive or tampered entry is rejected cleanly without modifying live database', async () => {
  const tamperedPath = path.join(TEMP_ROOT, 'tampered.agpbackup');
  const entries = zipUtil.readZipArchive(fs.readFileSync(unencryptedArchivePath));
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'));
  const corruptedDb = Buffer.from(entries.get('database/agri-plus.db'));
  // تغيير بايت في منتصف قاعدة البيانات بينما manifest.files ما زال يحمل SHA الأصلي
  corruptedDb[Math.floor(corruptedDb.length / 2)] ^= 0xff;

  const rebuilt = [];
  for (const [name, data] of entries.entries()) {
    rebuilt.push({ name, data: name === 'database/agri-plus.db' ? corruptedDb : data, compress: false });
  }
  zipUtil.writeZipFile(tamperedPath, rebuilt);

  const inspectTampered = await backupArchive.inspectBackupArchive(ctx, tamperedPath);
  assert.equal(inspectTampered.success, false);
  assert.ok(inspectTampered.error.includes('SHA-256'), `Expected SHA mismatch error, got: ${inspectTampered.error}`);

  // يجب رفض الاستعادة أيضاً مع بقاء بيانات القاعدة الحية سليمة تماماً
  const restoreTampered = await backupArchive.restoreBackupArchive(ctx, { filePath: tamperedPath });
  assert.equal(restoreTampered.success, false);
  assert.equal(dbMod.loadAllData().customers.length, 2);
});

// ── 7. اختبار نقل النسخة لجهاز آخر وحماية ربط الترخيص بالبصمة ──
await test('7. Cross-machine backup restores 100% business data while resetting hardware-bound activation cleanly', async () => {
  const crossMachinePath = path.join(TEMP_ROOT, 'other-machine.agpbackup');
  const entries = zipUtil.readZipArchive(fs.readFileSync(unencryptedArchivePath));
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'));
  manifest.sourceMachineIdHash = crypto.createHash('sha256').update('OTHER-PC-MACHINE-ID-XYZ').digest('hex');
  manifest.sourceMachineIdHashes = [manifest.sourceMachineIdHash];
  manifest.backupId = 'cross-machine-backup-id';

  // بند 16: بيان الأرشيف داخل نطاق بصمة (manifest.sha256). النسخة الحقيقية من جهاز تاني
  // بتبقى بصمتها محسوبة على بيانها، فالتعديل هنا بيعيد حساب البصمة — وإلا الفحص بيرفضها كبيان متغيّر.
  const rebuilt = [{ name: 'manifest.sha256', data: Buffer.from(backupArchive.manifestDigestOf(manifest) + '\n', 'utf8'), compress: true }];
  for (const [name, data] of entries.entries()) {
    if (name === 'manifest.sha256') continue;
    rebuilt.push({
      name,
      data: name === 'manifest.json' ? Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') : data,
      compress: true
    });
  }
  zipUtil.writeZipFile(crossMachinePath, rebuilt);

  const inspectCross = await backupArchive.inspectBackupArchive(ctx, crossMachinePath);
  assert.equal(inspectCross.success, true);
  assert.equal(inspectCross.sameMachine, false);
  assert.ok(String(inspectCross.licenseNotice || '').includes('جهاز آخر'), inspectCross.licenseNotice);
  assert.equal((inspectCross.warnings || []).includes(inspectCross.licenseNotice), false, 'النص بيتعرض مرتين');

  const restoreCross = await backupArchive.restoreBackupArchive(ctx, {
    filePath: crossMachinePath,
    backupBeforeRestore: false
  });
  assert.equal(restoreCross.success, true);
  assert.equal(restoreCross.sameMachine, false);
  assert.equal(restoreCross.restoredData.license.activated, false);
  assert.equal(restoreCross.restoredData.license.machineId, licenseMod.getMachineId());
  assert.equal(restoreCross.restoredData.customers.length, 2);
});

// ── 8. اختبار Rollback التلقائي عند فشل فحص ما بعد الاستبدال ──
await test('8. Automatic rollback restores previous live database with zero data loss if post-swap verification fails', async () => {
  // التعديل على القاعدة الحية لإثبات أن التراجع أعاد الحالة لما قبل الاستبدال بالضبط
  const preRollbackData = dbMod.loadAllData();
  preRollbackData.customers[0].name = 'اسم خاص قبل محاولة الاستعادة الفاشلة';
  dbMod.saveAllData(preRollbackData);

  const originalInspectFn = dbMod.inspectDatabaseIntegrityAndStats;
  let calls = 0;
  const wrappedDbMod = new Proxy(dbMod, {
    get(target, prop) {
      if (prop === 'inspectDatabaseIntegrityAndStats') {
        return function (targetDb) {
          calls++;
          // الاستدعاء الأول في staging ينجح، والاستدعاء الثاني على القاعدة الحية بعد الاستبدال يفشل لمحاكاة خلل مفاجئ
          if (!targetDb && calls >= 2) {
            return {
              ...originalInspectFn(targetDb),
              integrityOk: false,
              integrityMessage: 'simulated post-swap corruption'
            };
          }
          return originalInspectFn(targetDb);
        };
      }
      return target[prop];
    }
  });

  const failCtx = { ...ctx, dbMod: wrappedDbMod };
  const failRes = await backupArchive.restoreBackupArchive(failCtx, {
    filePath: unencryptedArchivePath,
    backupBeforeRestore: false
  });
  assert.equal(failRes.success, false);
  assert.equal(failRes.rolledBack, true);

  // تحقق أن الاسم الخاص ما زال محفوظاً كما كان قبل الاستعادة الفاشلة
  const afterRollback = dbMod.loadAllData();
  assert.equal(afterRollback.customers[0].name, 'اسم خاص قبل محاولة الاستعادة الفاشلة');
  assert.equal(dbMod.isWriteLocked(), false);
});

// ── 9. اختبار النسخ الاحتياطي التلقائي + الجدولة + منع مجلد التثبيت + Verify-Before-Prune ──
await test('9. Auto-backup scheduler respects daily/weekly windows, blocks install dir, verifies before pruning (retention=7)', async () => {
  // منع الحفظ داخل مجلد التثبيت
  backupMod.saveConfig({ enabled: true, backupPath: path.join(TEST_INSTALL_DIR, 'backups') }, TEST_USER_DATA);
  const blockedRes = await backupMod.runAutoBackupNow(ctx);
  assert.equal(blockedRes.success, false);
  assert.ok(blockedRes.error.includes('مجلد تثبيت البرنامج'));

  // اختبار جدولة التوقيت يومي وأسبوعي
  const nowMorning = new Date('2026-12-08T08:30:00');
  const nowEvening = new Date('2026-12-08T21:15:00');
  const autoCfg = { encryptAutoBackup: true, autoBackupPasswordEnc: 'enc-test' };
  assert.equal(backupMod.isBackupDue({ enabled: true, backupPath: TEST_BACKUP_DIR, frequency: 'daily', scheduledTime: '20:00', lastBackupDate: '2026-12-07' }, nowEvening), true, 'متوسط17: بلا كلمة سر النسخة العادية مستحقة');
  assert.equal(backupMod.isBackupDue({ ...autoCfg, enabled: true, backupPath: TEST_BACKUP_DIR, frequency: 'daily', scheduledTime: '20:00', lastBackupDate: '2026-12-07' }, nowMorning), false);
  assert.equal(backupMod.isBackupDue({ ...autoCfg, enabled: true, backupPath: TEST_BACKUP_DIR, frequency: 'daily', scheduledTime: '20:00', lastBackupDate: '2026-12-07' }, nowEvening), true);
  assert.equal(backupMod.isBackupDue({ ...autoCfg, enabled: true, backupPath: TEST_BACKUP_DIR, frequency: 'weekly', scheduledTime: 'upon_open', lastBackupAt: '2026-12-04T10:00:00Z' }, nowEvening), false);
  assert.equal(backupMod.isBackupDue({ ...autoCfg, enabled: true, backupPath: TEST_BACKUP_DIR, frequency: 'weekly', scheduledTime: 'upon_open', lastBackupAt: '2026-11-29T10:00:00Z' }, nowEvening), true);

  // اختبار Verify-Before-Prune على 8 نسخ متتالية بحد احتفاظ = 7
  const autoDir = path.join(TEMP_ROOT, 'autoRetentionTest');
  fs.mkdirSync(autoDir, { recursive: true });
  backupMod.saveConfig({
    enabled: true,
    backupPath: autoDir,
    frequency: 'daily',
    scheduledTime: 'upon_open',
    retentionCount: 7,
    backupBeforeRestore: true,
    backupBeforeMigrate: true
  }, TEST_USER_DATA);
  // 1.7.56 M4: كلمة النسخ التلقائي هي كلمة سر البرنامج الحالية نفسها
  assert.equal(backupMod.setAutoBackupPassword('secret-profit-pass', true, TEST_USER_DATA).success, true);

  for (let i = 0; i < 8; i++) {
    const fakeNow = new Date(2026, 11, 1 + i, 12, 0, i);
    const runRes = await backupMod.runAutoBackupNow(ctx, { now: fakeNow, manualTrigger: false });
    assert.equal(runRes.success, true, `Auto backup #${i + 1} failed: ${runRes.error}`);
    // جعل mtime يطابق التاريخ لضمان ترتيب الحذف
    const tSec = fakeNow.getTime() / 1000;
    fs.utimesSync(runRes.filePath, tSec, tSec);
  }

  const list = backupMod.listBackupsInFolder(autoDir);
  assert.equal(list.count, 7, 'Must keep exactly 7 newest verified auto-backups and prune only oldest excess');
});

// ── 10. اختبار استعادة ملف JSON قديم عبر الحماية + تزامن المعاملات ──
await test('10. Legacy .json restore works safely through staging + pre-restore safety backup and cleans locks afterward', async () => {
  const legacyJsonPath = path.join(TEMP_ROOT, 'legacy-export.json');
  const legacyPayload = buildRichDataset(1);
  legacyPayload.customers[0].name = 'عميل مستعاد من JSON قديم';
  fs.writeFileSync(legacyJsonPath, JSON.stringify(legacyPayload, null, 2), 'utf8');

  const inspectLegacy = await backupArchive.inspectBackupArchive(ctx, legacyJsonPath);
  assert.equal(inspectLegacy.success, true);
  assert.equal(inspectLegacy.format, 'legacy-json');
  assert.equal(inspectLegacy.tableCounts.stockMovements, 2500);

  const restoreLegacy = await backupArchive.restoreBackupArchive(ctx, {
    filePath: legacyJsonPath,
    backupBeforeRestore: true
  });
  assert.equal(restoreLegacy.success, true);
  const afterJsonRestore = dbMod.loadAllData();
  assert.equal(afterJsonRestore.customers.find(c => c.id === 'cust-1')?.name, 'عميل مستعاد من JSON قديم');
  assert.equal(backupArchive.isOperationInProgress(), false);
  assert.equal(dbMod.isWriteLocked(), false);
});

// تنظيف
try { dbMod.closeDb(); } catch { /* ignore */ }
fs.rmSync(TEMP_ROOT, { recursive: true, force: true });

// بوابة العدّاد: الحارس بيعدّ بنفسه — التسجيل بالطريق المسجّل بعدد الفحوص المنفَّذة.
if (typeof globalThis.__agriCheck === 'function') globalThis.__agriCheck(passed);
console.log(`\n📊 Backup & Restore Test Results: ${passed} passed, ${failed} failed (Total: ${passed + failed})`);
if (failed > 0) process.exit(1);
