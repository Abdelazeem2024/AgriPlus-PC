// Shared harness for the Agri Plus repro scripts. Never writes inside the source tree.
// SRC resolution: env AGRI_SRC (a project root containing electron/), else the original zip is
// extracted to a temp dir (env AGRI_ZIP, default /downloads/agri-plus-source-3c394748.zip).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Module, { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { DatabaseSync, backup as nodeSqliteBackup } from 'node:sqlite';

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

export function resolveSrc() {
  // مفيش رجوع صامت لأرشيف قديم: هارنس بياخد مصدر مش بتاعك بيطلع أرقام مش بتاعتك.
  if (process.env.AGRI_SRC) return path.resolve(process.env.AGRI_SRC);
  // قرار ١٤ ديسمبر (PC-045): من غير `AGRI_SRC` السكربتات دي كانت بتطبع NOT-RUN وتخرج ٣،
  // فالبوابة كانت بتعدّها «مش مقيسة» للأبد. الافتراضي بقى **الشجرة اللي فيها الملف ده** —
  // مفيش رجوع لأرشيف تاني، والـenv الصريح بيفضل الأول.
  const selfRoot = path.resolve(new URL('../../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  if (!process.env.AGRI_ZIP) {
    if (fs.existsSync(path.join(selfRoot, 'electron', 'db.cjs'))) return selfRoot;
  }
  const zip = process.env.AGRI_ZIP;
  if (!zip) {
    console.error('NOT-RUN: حدّد الشجرة — AGRI_SRC=/path/to/tree أو AGRI_ZIP=/path/to/source.zip');
    process.exit(3);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-src-'));
  execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
  const looksLikeApp = (d) => fs.existsSync(path.join(d, 'package.json')) && fs.existsSync(path.join(d, 'electron', 'db.cjs'));
  if (looksLikeApp(dir)) return dir;                    // زيب مسطّح
  const inner = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(dir, d.name)).find(looksLikeApp);
  if (!inner) { console.error('NOT-RUN: مفيش جذر تطبيق في ' + zip); process.exit(3); }
  return inner;
}

/** Returns { ROOT, userData, installDir, tmp, require, mods } with electron + better-sqlite3 stubbed. */
export function boot({ userData } = {}) {
  const ROOT = resolveSrc();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-repro-'));
  let ud = userData || path.join(tmp, 'userData');
  const installDir = path.join(tmp, 'ProgramFiles', 'AgriPlus');
  fs.mkdirSync(ud, { recursive: true }); fs.mkdirSync(installDir, { recursive: true });
  const orig = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: (k) => k === 'exe' ? path.join(installDir, 'Agri Plus.exe') : k === 'temp' ? os.tmpdir() : ud, getVersion: () => '1.7.6', isPackaged: true } };
    if (request === 'better-sqlite3') return BetterSqliteCompat;
    return orig.call(this, request, parent, isMain);
  };
  const require = createRequire(path.join(ROOT, 'package.json'));
  const load = (f) => require(path.join(ROOT, 'electron', f));
  return { ROOT, get userData() { return ud; }, setUserData(d) { fs.mkdirSync(d, { recursive: true }); ud = d; }, installDir, tmp, require, load, DatabaseSync };
}

let _assertDone = false;
// NOT-RUN ≠ أحمر: سكربت بيموت قبل سطر ASSERT عمره ما يتحسب «العيب موجود».
process.on('exit', (code) => {
  if (code === 1 && !_assertDone) { console.error('NOT-RUN: السكربت مات قبل سطر ASSERT'); process.exitCode = 3; }
});
/** Prints the single final assertion line and sets the exit code. PASS = true after the fix. */
export function finalAssert(id, sentence, ok) {
  _assertDone = true;
  console.log(`\nASSERT ${id}: ${sentence} => ${ok ? 'PASS' : 'FAIL'}`);
  process.exitCode = ok ? 0 : 1;
}

export function sampleData(n = 3) {
  const now = new Date().toISOString();
  const customers = [{ id: 'c1', name: 'عميل تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }];
  const products = [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 10, salePrice: 15, minStock: 1, currentStock: 100, createdAt: now, updatedAt: now }];
  const invoices = [];
  for (let i = 1; i <= n; i++) invoices.push({ id: 'i' + i, number: 'INV-' + String(i).padStart(4, '0'), customerId: 'c1', customerName: 'عميل تجريبي', date: now.slice(0, 10), items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 15 }], subtotal: 15, discount: 0, total: 15, createdAt: now, updatedAt: now });
  return { customers, representatives: [], products, invoices, collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' }, license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: now };
}

/** Import a TypeScript source module from the project under test (Node strip-types + tiny resolver). */
export async function importTs(ROOT, rel) {
  const { register } = await import('node:module');
  register(new URL('./_ts_hooks.mjs', import.meta.url));
  return import(pathToFileURLCompat(path.join(ROOT, rel)));
}
import { pathToFileURL } from 'node:url';
function pathToFileURLCompat(p) { return pathToFileURL(p).href; }
