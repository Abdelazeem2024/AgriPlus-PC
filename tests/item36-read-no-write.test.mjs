/**
 * بند 36 — فتح البرنامج (loadAllData) ما بيكتبش على القرص (حكم 13:58)
 * ================================================================
 * المقاس اللي جاب البند: patch 11 خلّى trialHighWaterNow() تكتب meta.trial_high_water
 * وبتتنادى من loadAllData، فكل فتح للبرنامج كان بيكتب على القرص:
 *   - على جهاز قرصه مليان الـWAL بيكبر قبل أي حارس امتلاء (ص11 حمرّ).
 *   - حمولة فاضية مرفوضة كانت بتغيّر ملف القاعدة (س2 حمرّ).
 *
 * الحارس: نفتح قاعدة فيها بيانات، ونقارن بصمة ملف القاعدة وأحجام الـWAL قبل وبعد الفتح.
 *
 * التشغيل: node tests/item36-read-no-write.test.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const ROOT = process.cwd();
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-nowrite-'));
const USER_DATA = path.join(TEMP, 'userData');
fs.mkdirSync(USER_DATA, { recursive: true });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

class Compat {
  constructor(p, opts = {}) { this._db = new DatabaseSync(p, { readOnly: !!opts.readonly }); }
  exec(sql) { return this._db.exec(sql); }
  pragma(s, o = {}) {
    const rows = this._db.prepare(`PRAGMA ${s}`).all();
    if (o.simple) return rows.length ? Object.values(rows[0])[0] : undefined;
    return rows;
  }
  prepare(sql) { return this._db.prepare(sql); }
  transaction(fn) {
    return (...a) => {
      this._db.exec('BEGIN IMMEDIATE');
      try { const r = fn(...a); this._db.exec('COMMIT'); return r; }
      catch (e) { try { this._db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
    };
  }
  close() { this._db.close(); }
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { app: { getPath: () => USER_DATA, getVersion: () => '1.7.6', isPackaged: true } };
  if (request === 'better-sqlite3') return Compat;
  return originalLoad.call(this, request, parent, isMain);
};
const { createRequire } = Module;
const req = createRequire(import.meta.url);
const db = req(path.join(ROOT, 'electron/db.cjs'));
process.on('exit', () => { try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const DB_PATH = path.join(USER_DATA, 'data', 'agri-plus.db');
const sha = (p) => { try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return 'missing'; } };
const sizeOf = (p) => { try { return fs.statSync(p).size; } catch { return -1; } };
const footprint = () => ({ db: sha(DB_PATH), wal: sizeOf(DB_PATH + '-wal'), shm: sizeOf(DB_PATH + '-shm') });

console.log('\n=== بند 36: القراءة ما بتكتبش على القرص ===\n');

const handle = db.initDatabase();
const payload = {
  products: [], customers: [], invoices: [{
    id: 'inv-1', number: 'INV-1', customerId: 'c1', customerName: 'عميل',
    items: [], subtotal: 100, discount: 0, total: 100, date: new Date().toLocaleDateString('en-CA'),
    paidAmount: 0, notes: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  }],
  returns: [], collections: [], stockReceipts: [], representativeReturns: [], representatives: [],
  payments: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [], auditLogs: [], settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' }
};
const saved = db.saveAllData(payload);
assert.equal(saved && saved.success, true, 'تجهيز القاعدة فشل: ' + JSON.stringify(saved).slice(0, 160));
try { handle.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }

const metaRow = () => {
  const row = handle.prepare("SELECT value FROM meta WHERE key = 'trial_high_water'").get();
  return row ? String(row.value) : null;
};

test('١) فتح البرنامج ما بيغيّرش ملف القاعدة ولا الـWAL', () => {
  const before = footprint();
  const metaBefore = metaRow();
  db.loadAllData();
  db.loadAllData();
  const after = footprint();
  console.log('      db ' + before.db.slice(0, 12) + ' ⇒ ' + after.db.slice(0, 12) + ' · wal ' + before.wal + ' ⇒ ' + after.wal + ' · shm ' + before.shm + ' ⇒ ' + after.shm + ' · meta ' + metaBefore + ' ⇒ ' + metaRow());
  assert.equal(after.db, before.db, 'ملف القاعدة اتغيّر بمجرد الفتح');
  assert.equal(after.wal, before.wal, 'الـWAL كبر بمجرد الفتح');
  assert.equal(after.shm, before.shm, 'ملف الـshm اتغيّر بمجرد الفتح');
  assert.equal(metaRow(), metaBefore, 'القراءة كتبت/غيّرت meta.trial_high_water');
});

test('٢) القراءة ما بتكتبش صف علامة الساعة لو مش موجود', () => {
  handle.prepare("DELETE FROM meta WHERE key = 'trial_high_water'").run();
  try { handle.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
  const before = footprint();
  db.loadAllData();
  assert.equal(metaRow(), null, 'القراءة كتبت meta.trial_high_water على القرص');
  assert.equal(footprint().db, before.db, 'ملف القاعدة اتغيّر');
  assert.equal(footprint().wal, before.wal, 'الـWAL كبر');
});

test('٣) القيمة بترجع في التحميل نفسه (الحكم ما اتضعفش)', () => {
  const data = db.loadAllData();
  const hw = Date.parse(String(data.trialHighWater));
  assert.ok(Number.isFinite(hw), 'مفيش علامة في التحميل');
  assert.ok(Math.abs(hw - Date.now()) < 5 * 60 * 1000, 'العلامة بعيدة عن الساعة');
});

// الفحص ٤ (اتعادت كتابته على السلوك الصح): الكتابة الخام على صف الترخيص **لازم تترفض** بختم
// السلامة (PC-031) — ده مش عيب في التست، ده الحماية شغالة ومحتاجة تغطية. وبعد ما البرنامج نفسه
// يعيد الختم (`resignDbSeal`)، الحفظ العادي بيرجع يكتب علامة الساعة.
test('٤) الكتابة الخام على صف الترخيص ⇒ الحفظ اللي بعدها مرفوض برسالة مسمّاة', () => {
  handle.prepare("UPDATE license SET activated=1, type='permanent', expires_at=NULL, license_code='X' WHERE id=1").run();
  const res = db.saveAllData({ ...db.loadAllData(), settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' } });
  assert.equal(res && res.success, false, 'حفظ بعد كتابة خام على الترخيص **نجح** — الختم مش شايف التغيير: ' + JSON.stringify(res).slice(0, 200));
  assert.match(String(res.error || res.message || ''), /من برّه البرنامج|اتغيّرت/, 'الرفض مش مسمّى: ' + JSON.stringify(res).slice(0, 200));
});

test('٥) بعد إعادة ختم البرنامج نفسه ⇒ الحفظ العادي بيرجع يكتب العلامة', () => {
  db.resignDbSeal(db.initDatabase(), { force: true }); // R-138: إعادة الختم الصريحة بس هي اللي تغسل
  const res = db.saveAllData({ ...db.loadAllData(), settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' } });
  assert.equal(res && res.success, true, 'الحفظ فشل بعد إعادة الختم: ' + JSON.stringify(res).slice(0, 200));
  const row = handle.prepare("SELECT value FROM meta WHERE key = 'trial_high_water'").get();
  assert.ok(row && Number(row.value) > 0, 'الحفظ ما كتبش العلامة');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (' + passed + '/' + passed + ')' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
