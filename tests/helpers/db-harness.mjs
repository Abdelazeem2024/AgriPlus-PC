/**
 * حزمة اختبار: تحمّل electron/db.cjs داخل Node عبر محوّل بين better-sqlite3
 * ووحدة node:sqlite المدمجة (نفس أسلوب اختبارات المشروع)، مع stub لوحدة electron
 * ومجلد بيانات مؤقت. تُستخدم لاختبار سلوك الحفظ والاستعادة الحقيقي.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

const require = createRequire(import.meta.url);

export class SqliteCompat {
  constructor(file, options = {}) {
    this._db = new DatabaseSync(file, options.readonly ? { readOnly: true } : {});
    this._depth = 0;
  }
  // better-sqlite3: db.pragma(sql) يردّ صفوف الـpragma (مثل busy/log/checkpointed في wal_checkpoint)،
  // وdb.pragma(sql, {simple:true}) يردّ أول قيمة. المحوّل كان يردّ undefined دائماً، فقارئ حقيقي
  // يستنتج من busy أن الاندماج لم يتم، بينما الاختبار كان يرى undefined فيكسر الحلقة بعد محاولة واحدة.
  pragma(sql, options = {}) {
    let rows = [];
    try {
      rows = this._db.prepare('PRAGMA ' + sql).all();
    } catch {
      try { this._db.exec('PRAGMA ' + sql + ';'); } catch { /* advisory */ }
      return options && options.simple ? undefined : [];
    }
    if (options && options.simple) {
      const first = rows && rows[0];
      return first ? Object.values(first)[0] : undefined;
    }
    return rows;
  }
  exec(sql) { return this._db.exec(sql); }
  prepare(sql) { return this._db.prepare(sql); }
  close() { if (this._db) { this._db.close(); this._db = null; } }
  get open() { return !!this._db; }
  transaction(fn) {
    return (...args) => {
      const sp = 'sp_' + (this._depth++);
      this._db.exec('SAVEPOINT ' + sp);
      try {
        const out = fn(...args);
        this._db.exec('RELEASE ' + sp);
        return out;
      } catch (err) {
        try { this._db.exec('ROLLBACK TO ' + sp); this._db.exec('RELEASE ' + sp); } catch { /* ignore */ }
        throw err;
      } finally { this._depth--; }
    };
  }
  async backup(destPath) { return nodeSqliteBackup(this._db, destPath); }
}


/**
 * حماية من قراءة ضغط القرص كعيب كود: كل تشغيل اختبار يتحقق من المساحة الحرة في /tmp
 * ويطبع تحذيراً صريحاً لو أقل من الحد. الفشل الغامض أغلى من الفشل.
 */
export const MIN_FREE_GB_FOR_TESTS = 2;

export function checkWorkDiskSpace(minGb = MIN_FREE_GB_FOR_TESTS) {
  try {
    const st = fs.statfsSync(os.tmpdir());
    const freeGb = (Number(st.bavail) * Number(st.bsize)) / (1024 ** 3);
    if (freeGb < minGb) {
      console.warn(`[harness] تحذير: المساحة الحرة في ${os.tmpdir()} هي ${freeGb.toFixed(1)} ج.ب — أقل من ${minGb} ج.ب. أي فشل هنا قد يكون ضغط قرص لا عيب كود.`);
    }
    return freeGb;
  } catch { return null; }
}

/**
 * إعادة محاولة قصيرة على ضغط القرص/القاعدة (SQLITE_BUSY، ENOSPC) بدل فشل غامض.
 */
export async function withDiskRetry(fn, attempts = 3, delayMs = 250) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); }
    catch (e) {
      lastErr = e;
      const msg = String((e && (e.code || e.message)) || '');
      if (!/SQLITE_BUSY|SQLITE_LOCKED|ENOSPC|EAGAIN|disk/i.test(msg)) throw e;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw lastErr;
}

export function loadDbModule({ tag = 'phase1', work: workDir = null, userData: userDataDir = null } = {}) {
  // work/userData صريحان: لازمان لعملية ثانية (اختبار وفاة العملية) تقرأ نفس الملف الذي كتبته الأولى.
  checkWorkDiskSpace();
  const work = workDir || fs.mkdtempSync(path.join(os.tmpdir(), `agri-${tag}-`));
  const userData = userDataDir || path.join(work, 'userData');
  fs.mkdirSync(userData, { recursive: true });
  const electronStub = {
    app: {
      getPath: () => userData,
      getName: () => 'agri-plus',
      getVersion: () => '1.7.6',
      isPackaged: false,
      getAppPath: () => process.cwd()
    },
    ipcMain: { handle() {}, on() {}, once() {} },
    dialog: {}, BrowserWindow: function () {}, shell: {}
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electronStub;
    if (request === 'better-sqlite3') return SqliteCompat;
    return originalLoad.apply(this, arguments);
  };
  try {
    const db = require(path.join(process.cwd(), 'electron', 'db.cjs'));
    // ١٥ ديسمبر (إصلاح تجهيزة، مش هوك في المنتج): فتح القاعدة بيكتب فيها بعد كتابة الختم، فأول
    // `saveAllData` في أي تست كان بيترفض «البيانات اتغيّرت من برّه». بنختم بعد الفتح بنفس دالة المنتج.
    try { if (typeof db.resignDbSeal === 'function' && typeof db.initDatabase === 'function') db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
    return { db, userData, work };
  } finally {
    Module._load = originalLoad;
  }
}

export function basePayload(overrides = {}) {
  const OLD = '2026-11-02T09:15:00.000Z';
  // tip30-تجربة: التجربة بقت بتنتهي بعد ٣٠ يوماً من `trial_start` (زي ما الشاشة بتوعد).
  // التاريخ الثابت OLD (2026-11-02) بقى أقدم من ٣٠ يوماً، فكل تست بيجهّز محل بـbasePayload
  // كان بيقع في حالة `expired` ويُرفض حفظه — والتستات دي مش عن الترخيص. التجهيز بقى
  // تجربة سارية (بدأت من يومين) و`license` زي ما هي (`activated:false, type:'trial'`).
  const TRIAL_LIVE = new Date(Date.now() - 2 * 86400000).toISOString();
  const base = {
    customers: [{ id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد تجريبي', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD }],
    invoices: [{
      id: 'i1', number: 'INV-261102-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }],
      subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD
    }],
    collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 100, invoiceId: 'i1', date: '2026-11-02', notes: '', createdAt: OLD }],
    returns: [],
    stockReceipts: [],
    representativeReturns: [],
    payments: [],
    stockMovements: [{ id: 'sm1', productId: 'p1', productName: 'مبيد تجريبي', type: 'out', quantity: 2, reference: 'INV-261102-0001', date: '2026-11-02', notes: 'بيع' }],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 8, unitCost: 100, receiptId: 'r1', date: '2026-11-01', seq: 1, createdAt: OLD }],
    openingInventoryDocs: [],
    openingInventoryAdjustments: [],
    settings: { name: 'محل المبيدات', phone: '0100', address: 'القاهرة', logo: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' },
    auditLogs: [{ id: 'a1', action: 'create', entity: 'invoice', entityId: 'i1', details: 'INV-261102-0001 | الصافي: 300', timestamp: OLD }],
    trialStart: TRIAL_LIVE
  };
  return { ...base, ...overrides };
}

/** تحميل db.cjs و backupArchive.cjs معاً بنفس محوّل electron و node:sqlite. */
export function loadArchiveModule({ tag = 'archive' } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `agri-${tag}-`));
  const userData = path.join(work, 'userData');
  fs.mkdirSync(userData, { recursive: true });
  const electronStub = {
    app: { getPath: () => userData, getName: () => 'agri-plus', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => process.cwd() },
    ipcMain: { handle() {}, on() {}, once() {} },
    dialog: {}, BrowserWindow: function () {}, shell: {}
  };
  const originalLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return electronStub;
    if (request === 'better-sqlite3') return SqliteCompat;
    return originalLoad.apply(this, arguments);
  };
  try {
    const db = require(path.join(process.cwd(), 'electron', 'db.cjs'));
    const backupArchive = require(path.join(process.cwd(), 'electron', 'backupArchive.cjs'));
    return { db, backupArchive, userData, work };
  } finally {
    Module._load = originalLoad;
  }
}
