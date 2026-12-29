/**
 * Agri Plus — Comprehensive Hardening Regression Test Suite
 * Tests database retention, FIFO determinism, discount-aware return math,
 * scrypt profit password, unique invoice sequence, XLSX bounds, storage write guard,
 * and auto-backup safeStorage config.
 * Run: node tests/hardening-stages-test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Module from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const ROOT = process.cwd();
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'agriplus-hardening-suite-'));
const TEST_USER_DATA = path.join(TEMP_ROOT, 'userData');
fs.mkdirSync(TEST_USER_DATA, { recursive: true });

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
        return Object.values(rows[0])[0];
      }
      return rows;
    }
    prepare(sql) {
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
const originalLoad = Module._load;
let safeStorePlainMap = new Map();
let nextEncId = 1;

Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        // ١٥ ديسمبر: `getPath('exe')` كانت بترجع **مجلد بيانات المستخدم**، والبرنامج بيقول
        // `isPackaged: true` ⇒ مجلد التثبيت بقى أبو مجلد البيانات، فحماية «ما تحفظش جوه مجلد
        // التثبيت» بترفض نسخة الأمان والمسح بيترفض — أحمر كاذب من الهارنس مش من البرنامج.
        getPath: (key) => (key === 'temp' ? os.tmpdir() : (key === 'exe' ? path.join(TEMP_ROOT, 'app', 'agri-plus.exe') : TEST_USER_DATA)),
        getVersion: () => '1.7.6',
        isPackaged: true
      },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (str) => {
          const id = `enc:${nextEncId++}`;
          safeStorePlainMap.set(id, str);
          return Buffer.from(id, 'utf8');
        },
        decryptString: (buf) => {
          const id = buf.toString('utf8');
          if (!safeStorePlainMap.has(id)) throw new Error('missing cipher');
          return safeStorePlainMap.get(id);
        }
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
const esbuild = require('esbuild');
const XLSX = require('xlsx');

const dbMod = require(path.join(ROOT, 'electron', 'db.cjs'));
const backupMod = require(path.join(ROOT, 'electron', 'backup.cjs'));

// Bundle TS modules needed for accounting, openingInventory, and storage fail-closed check
const tsBundle = path.join(TEMP_ROOT, 'ts-bundle.cjs');
esbuild.buildSync({
  stdin: {
    contents: `
      export * from ${JSON.stringify(path.resolve('src/lib/accounting.ts'))};
      export * from ${JSON.stringify(path.resolve('src/lib/openingInventory.ts'))};
      export * from ${JSON.stringify(path.resolve('src/db/storage.ts'))};
    `,
    resolveDir: path.resolve('.'),
    loader: 'ts'
  },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: tsBundle
});
const tsMod = require(tsBundle);

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err?.stack || err}`);
  }
}

dbMod.initDatabase();

await test('1. Historical stockMovements (1200+) & auditLogs (650+) are never truncated by regular saveAllData', () => {
  const movements = Array.from({ length: 1250 }, (_, i) => ({
    id: `mv-${i}`,
    productId: 'p1',
    productName: 'صنف اختبار',
    type: 'in',
    quantity: 1,
    date: '2026-01-01',
    reference: `REF-${i}`,
    notes: 'حركة قديمة'
  }));
  const audits = Array.from({ length: 650 }, (_, i) => ({
    id: `au-${i}`,
    action: 'create',
    entity: 'invoice',
    entityId: `inv-${i}`,
    details: `عملية ${i}`,
    timestamp: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z`
  }));

  dbMod.importJson(JSON.stringify({
    customers: [{ id: 'c1', name: 'عميل 1', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    representatives: [],
    products: [{ id: 'p1', name: 'صنف اختبار', activeIngredient: '', tradeName: '', concentration: '', unit: 'عبوة', company: '', purchasePrice: 50, salePrice: 70, minStock: 1, currentStock: 100, category: 'other', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    inventoryLayers: [],
    invoices: [],
    collections: [],
    returns: [],
    stockReceipts: [],
    representativeReturns: [],
    payments: [],
    stockMovements: movements,
    auditLogs: audits,
    openingInventoryDocs: [],
    openingInventoryAdjustments: [],
    settings: { name: 'شركة', phone: '', address: '', currency: 'ج.م', logo: '', profitPassword: '' },
    license: { activated: false, machineId: '', code: '', type: 'trial' },
    // tip30-تجربة: تجربة سارية (بدأت من يومين) — التاريخ الثابت 2026-01-01 بقى أقدم من
    // ٣٠ يوماً، فالحفظ كان بيُرفض بحالة `expired`. التست ده عن التصلّب مش عن الترخيص.
    trialStart: new Date(Date.now() - 2 * 86400000).toISOString()
  }), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });

  // محاكاة حفظ دوري من الواجهة يحتوي فقط على آخر 200 حركة وآخر 50 سجل تدقيق
  const current = dbMod.loadAllData();
  current.stockMovements = current.stockMovements.slice(-200);
  current.auditLogs = current.auditLogs.slice(-50);
  dbMod.saveAllData(current);

  const exported = JSON.parse(dbMod.exportJson());
  assert.equal(exported.stockMovements.length, 1250);
  assert.equal(exported.auditLogs.length, 650);

  // تحقق أن queryStockMovementsReadOnly({ exportAll: true }) لا يقتطع عند 500
  const fullMovQuery = dbMod.queryStockMovementsReadOnly({ exportAll: true });
  assert.equal(fullMovQuery.totalCount, 1250);
  assert.equal(fullMovQuery.rows.length, 1250);
});

await test('2. Scrypt profitPassword never leaks plaintext via loadAllData and clearAllDataVerified enforces password', async () => {
  const setRes = dbMod.setProfitPassword('', 'AgriSecret99');
  assert.equal(setRes.success, true);

  const loaded = dbMod.loadAllData();
  assert.equal(loaded.settings.profitPassword, '');
  assert.equal(loaded.settings.hasProfitPassword, true);

  assert.equal(dbMod.verifyProfitPassword('wrong').valid, false);
  assert.equal(dbMod.verifyProfitPassword('AgriSecret99').valid, true);

  const wipeFail = await dbMod.clearAllDataVerified('wrong-pass');
  assert.equal(wipeFail.success, false);
  assert.equal(dbMod.loadAllData().customers.length, 1);

  const wipeOk = await dbMod.clearAllDataVerified('AgriSecret99');
  assert.equal(wipeOk.success, true);
  assert.equal(dbMod.loadAllData().customers.length, 0);
});

await test('3. Unique sequential invoice allocator & UNIQUE SQLite constraint prevent collisions', () => {
  // AG-P2-20: السؤال عن الرقم لا يحجز شيئاً — السؤالان يُرجعان الرقم نفسه، والرقم يُعطى عند الحفظ.
  const n1 = dbMod.allocateNextInvoiceNumber();
  const n2 = dbMod.allocateNextInvoiceNumber();
  assert.equal(n1, n2, 'السؤال عن الرقم استهلك رقماً: ' + n1 + ' ≠ ' + n2);
  assert.match(n1, /^INV-\d{6}-\d{4}$/);

  const base = dbMod.loadAllData();
  // ١٥ ديسمبر: التست التاني بقى بيمسح فعلاً (كان بيفشل صامت قبل الـawait)، فالقاعدة بتوصل هنا
  // فاضية. الفاتورة لازم يكون ليها عميل، وإلا الرفض ييجي لسبب تاني ومش بيسمّي الرقم المكرر.
  if (!(base.customers || []).some((c) => String(c.id) === 'c1')) {
    base.customers = [...(base.customers || []), { id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-02-01T09:00:00Z', updatedAt: '2026-02-01T09:00:00Z' }];
  }
  base.invoices.push(
    {
      id: 'inv-u1', number: 'INV-DUP-1', customerId: 'c1', customerName: 'أ',
      items: [], subtotal: 100, discount: 0, total: 100, paidAmount: 0,
      date: '2026-02-01', notes: '', createdAt: '2026-02-01T10:00:00Z', updatedAt: '2026-02-01T10:00:00Z'
    },
    {
      id: 'inv-u2', number: 'INV-DUP-1', customerId: 'c1', customerName: 'أ',
      items: [], subtotal: 100, discount: 0, total: 100, paidAmount: 0,
      date: '2026-02-01', notes: '', createdAt: '2026-02-01T10:01:00Z', updatedAt: '2026-02-01T10:01:00Z'
    }
  );
  // بعد إعادة بناء البند 12: رقم مكرر يرفض الحفظ كله ويُسمّى الصف، ولا يُعاد ترقيم رقم مطبوع
  const beforeCount = dbMod.loadAllData().invoices.length;
  const dupRes = dbMod.saveAllData(base);
  assert.equal(dupRes.success, false, 'الحفظ نجح رغم رقم فاتورة مكرر');
  assert.ok(Array.isArray(dupRes.refusals) && dupRes.refusals.some((r) => r.field === 'number'), 'الرفض لم يسمِّ الرقم المكرر');
  const numbersAfter = dbMod.loadAllData().invoices.map(i => i.number);
  assert.equal(new Set(numbersAfter).size, numbersAfter.length, 'ما زال هناك رقم فاتورة مكرر في القاعدة');
  assert.equal(dbMod.loadAllData().invoices.length, beforeCount, 'الرفض كتب شيئاً');

  // الرقم يُعطى داخل الحفظ: الفاتورة الجديدة تأخذ الرقم الذي أُجيب به السؤال، ثم يتقدّم السؤال بعده.
  const saveBase = dbMod.loadAllData();
  saveBase.invoices.push({
    id: 'inv-u3', number: '', customerId: 'c1', customerName: 'أ',
    items: [], subtotal: 10, discount: 0, total: 10, paidAmount: 0,
    date: '2026-02-03', notes: '', createdAt: '2026-02-03T10:00:00Z', updatedAt: '2026-02-03T10:00:00Z'
  });
  const saveRes = dbMod.saveAllData(saveBase);
  assert.equal(saveRes.success, true, 'حفظ فاتورة برقم فارغ فشل: ' + (saveRes.error || ''));
  const storedNew = dbMod.loadAllData().invoices.find((i) => i.id === 'inv-u3');
  assert.equal(storedNew.number, n1, 'الفاتورة لم تأخذ الرقم الذي أُجيب به السؤال: ' + storedNew.number);
  assert.notEqual(dbMod.allocateNextInvoiceNumber(), n1, 'السؤال بعد الحفظ لم يتقدّم');
});

// HB8J (كان تيست كاذب): الاختبار القديم كان بيعمل `SELECT` على نسخة تجهيز خاصة بيه،
// فبيفضل أخضر ولو `backfillLegacyReturnCosts` اتشالت من المنتج. الجديد بينادي الترقية الحقيقية
// عبر `dbMod.initDatabase()` ويقيس اللي كتبته في القاعدة.
await test('4. Legacy returns.total_cost migration backfills NULL only and preserves explicit 0', () => {
  const dbPath = dbMod.getDbPath();
  dbMod.closeDb();
  const raw = new DatabaseSync(dbPath);
  // جدول مرتجعات **قديم**: بلا `total_cost` وبلا `cost_unknown` — ده الشرط اللي بيشغّل الترقية.
  raw.exec(`DROP TABLE IF EXISTS returns;
    CREATE TABLE returns (id TEXT PRIMARY KEY, invoice_id TEXT DEFAULT '', customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL, items_json TEXT NOT NULL, total REAL DEFAULT 0, refund_amount REAL DEFAULT 0,
      date TEXT NOT NULL, notes TEXT DEFAULT '', created_at TEXT NOT NULL);`);
  const ins = raw.prepare(`INSERT OR REPLACE INTO returns
    (id, invoice_id, customer_id, customer_name, items_json, total, refund_amount, date, notes, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  // مرتجع قديم: تكلفته NULL، وبنوده فيها costAtSale ⇒ الترقية بتحسبها.
  ins.run('r-null', 'i1', 'c1', 'عميل', JSON.stringify([{ productId: 'p1', productName: 'ص', quantity: 2, unitPrice: 50, total: 100, costAtSale: 30 }]), 100, 0, '2026-01-01', '', '2026-01-01');
  // مرتجع بند بلا costAtSale ⇒ التكلفة مجهولة (NULL + وسم)، مش صفر.
  ins.run('r-unknown', 'i1', 'c1', 'عميل', JSON.stringify([{ productId: 'p1', productName: 'ص', quantity: 3, unitPrice: 50, total: 150 }]), 150, 0, '2026-01-01', '', '2026-01-01');
  // بندس مش مقروء ⇒ مجهول كمان، مش صفر.
  ins.run('r-broken', 'i1', 'c1', 'عميل', '{ليس JSON', 80, 0, '2026-01-01', '', '2026-01-01');
  raw.close();

  dbMod.initDatabase(); // الترقية الحقيقية بتشتغل هنا

  const check = new DatabaseSync(dbPath);
  const get = (id) => check.prepare('SELECT total_cost, cost_unknown, items_json FROM returns WHERE id = ?').get(id);
  const nul = get('r-null'); const unk = get('r-unknown'); const brk = get('r-brk') || get('r-broken');
  check.close();

  assert.equal(nul.total_cost, 60, 'الترقية ما حسبتش تكلفة المرتجع القديم (2 × 30)');
  assert.equal(nul.cost_unknown, null, 'مرتجع تكلفته معروفة اتوسم مجهول');
  assert.equal(unk.total_cost, null, 'بند بلا costAtSale اتكتب صفر معلوم');
  assert.equal(unk.cost_unknown, 1, 'بند بلا costAtSale ما اتوسمش مجهول');
  assert.equal(brk.total_cost, null, 'بنود مش مقروءة اتكتبت صفر');
  assert.equal(brk.cost_unknown, 1, 'بنود مش مقروءة ما اتوسمتش');
});

await test('5. Deterministic same-day FIFO layer ordering via seq & createdAt', () => {
  let layers = [];
  layers = tsMod.pushInventoryLayer(layers, 'p1', 5, 10, 'rec-1', '2026-05-01');
  layers[0].id = 'z-first-layer'; // UUID يبدأ بـ z لكن أضيف أولاً!
  layers = tsMod.pushInventoryLayer(layers, 'p1', 5, 20, 'rec-2', '2026-05-01');
  layers[1].id = 'a-second-layer'; // UUID يبدأ بـ a لكن أضيف ثانياً في نفس اليوم!

  const consumed = tsMod.consumeFifoLayers(layers, 'p1', 5, 0);
  // يجب أن يستهلك الطبقة الأولى (تكلفة 10) رغم أن ID الخاص بها 'z-first-layer' > 'a-second-layer'
  assert.equal(consumed.averageCost, 10);
  assert.equal(consumed.layers.some(l => l.id === 'z-first-layer'), false);
  const secondAfter = consumed.layers.find(l => l.id === 'a-second-layer');
  assert.equal(secondAfter.quantity, 5);
});

await test('6. Opening inventory duplicate same-ID approval is blocked', () => {
  const approvedDoc = {
    ...tsMod.createEmptyOpeningDocument('admin', 'manual'),
    id: 'open-same-id',
    status: 'approved',
    items: [
      { id: 'item-1', productId: 'p1', productName: 'صنف', unit: 'عبوة', quantity: 10, unitCost: 20, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }
    ]
  };
  const products = [{ id: 'p1', name: 'صنف', activeIngredient: '', tradeName: '', concentration: '', unit: 'عبوة', company: '', purchasePrice: 20, salePrice: 30, minStock: 1, currentStock: 10, category: 'other', notes: '', createdAt: '', updatedAt: '' }];

  const res = tsMod.validateOpeningDocument(approvedDoc, products, { existingDocs: [approvedDoc] });
  assert.equal(res.valid, false);
  assert.ok(res.errors.some(e => e.code === 'ALREADY_ESTABLISHED'));
});

await test('7. importOpeningSpreadsheet enforces 10MB and 10,000-row XLSX safety bounds', async () => {
  // اختبر تجاوز حد الصفوف (> 10,000 صف)
  const aoa = [['اسم الصنف', 'الكمية', 'سعر التكلفة']];
  for (let i = 0; i < 10050; i++) {
    aoa.push([`صنف ${i}`, 1, 10]);
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const bigRowsFile = new File([buf], 'huge-rows.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  await assert.rejects(() => tsMod.importOpeningSpreadsheet(bigRowsFile, [], []), /10000/);

  // اختبر تجاوز حد الحجم (> 10MB)
  const oversizedBuf = new ArrayBuffer(11 * 1024 * 1024);
  await assert.rejects(() => tsMod.importOpeningSpreadsheet(oversizedBuf, [], []), /10 MB/);
});

await test('8. Fail-closed storage guard blocks saves before SQLite loads cleanly', async () => {
  globalThis.window = {
    electronAPI: {
      dbInitStatus: async () => ({ ok: false, error: 'Simulated SQLite lock failure' }),
      dbLoad: async () => ({ success: false, error: 'Simulated SQLite lock failure' }),
      dbSave: async () => {
        throw new Error('dbSave MUST NOT be called when sqliteLoadState is error');
      }
    }
  };

  await assert.rejects(() => tsMod.loadDataAsync(), /Simulated SQLite lock failure/);

  // حاول حفظ بيانات جديدة — يجب أن يرفض دون الكتابة فوق القاعدة وينبه الواجهة
  let saveErrorMsg = '';
  tsMod.setSaveErrorListener(err => { saveErrorMsg = err || ''; });
  tsMod.saveData({ customers: [] });
  assert.match(saveErrorMsg, /Simulated SQLite lock failure/);
  const result = await tsMod.flushToSqlite();
  assert.equal(result.success, false);
  assert.match(result.error, /Simulated SQLite lock failure/);
  delete globalThis.window;
});

await test('9. Auto-backup password encrypts via OS safeStorage and strips secret from UI config', () => {
  const res = backupMod.setAutoBackupPassword('AutoPass#2026', true, TEST_USER_DATA);
  assert.equal(res.success, true);
  assert.equal(res.config.encryptAutoBackup, true);
  assert.ok(res.config.autoBackupPasswordEnc.length > 0);

  const decrypted = backupMod.decryptAutoBackupPassword(res.config);
  assert.equal(decrypted, 'AutoPass#2026');
});

// بوابة العدّاد: الحارس بيعدّ بنفسه — التسجيل بالطريق المسجّل بعدد الفحوص المنفَّذة.
if (typeof globalThis.__agriCheck === 'function') globalThis.__agriCheck(passed);
console.log(`\n📊 Hardening Stages Test Results: ${passed} passed, ${failed} failed\n`);
try { fs.rmSync(TEMP_ROOT, { recursive: true, force: true }); } catch { /* ignore */ }
if (failed > 0) process.exit(1);
