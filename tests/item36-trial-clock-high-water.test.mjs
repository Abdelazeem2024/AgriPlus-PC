/**
 * بند 36 — علامة أعلى ساعة للجهاز: ترجيع الساعة ما يفتحش الكتابة.
 * ============================================================
 * العيب المقيس: `getTrialDaysLeft` في الواجهة محمي بعلامة أعلى ساعة، لكن `trialExpiredAt`
 * في المحرّك كان بيقارن بساعة النظام لحظتها. بساعة مرجّعة ٤٥ يوماً، تجربة منتهية رجعت
 * «غير منتهية» لحارس الكتابة: الواجهة تقول منتهية والكتابة تفتح.
 *
 * الحكم: الزمن المستخدم في الحكم هو أعلى ساعة شافها الجهاز، والقيمة تتخزن في
 * `meta.trial_high_water` — مصدر واحد بيستخدمه حارس الكتابة والإقلاع والواجهة.
 *
 * التشغيل: node tests/item36-trial-clock-high-water.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const ROOT = process.cwd();
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-hw-'));
const USER_DATA = path.join(TEMP, 'userData');
const INSTALL = path.join(TEMP, 'program');
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(INSTALL, { recursive: true });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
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
  if (request === 'electron') {
    return {
      app: {
        getPath: (k) => (k === 'exe' ? path.join(INSTALL, 'Agri Plus.exe') : k === 'temp' ? os.tmpdir() : USER_DATA),
        getVersion: () => '1.7.6',
        isPackaged: true
      }
    };
  }
  if (request === 'better-sqlite3') return Compat;
  return originalLoad.call(this, request, parent, isMain);
};
const { createRequire } = Module;
const req = createRequire(import.meta.url);
const db = req(path.join(ROOT, 'electron/db.cjs'));
process.on('exit', () => { try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const DAY = 86400000;
const realNow = Date.now;
const clockAt = (offsetDays, fn) => { Date.now = () => realNow() + offsetDays * DAY; try { return fn(); } finally { Date.now = realNow; }; };

console.log('\n=== بند 36: علامة أعلى ساعة للجهاز ===\n');

const handle = db.initDatabase();
handle.prepare("UPDATE license SET activated = 0, type = 'trial', license_code = NULL WHERE id = 1").run();
handle.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(new Date(realNow() - 40 * DAY).toISOString());
// تعديل مباشر في قاعدة الاختبار بيسيب الختم قديماً، فأول حفظ حقيقي بيترفض «اتغيّرت من برّه»
// قبل ما الحارس يقيس علامة الساعة. إعادة الختم = نفس اللي البرنامج بيعمله بعد كاتب شرعي.
db.resignDbSeal(handle);
const highWater = () => {
  const row = handle.prepare("SELECT value FROM meta WHERE key = 'trial_high_water'").get();
  return row ? Number(row.value) : null;
};

function tryWrite(label) {
  const payload = {
    products: [], customers: [], invoices: [{
      id: 'inv-' + label, number: 'INV-' + label, customerId: 'c1', customerName: 'عميل',
      items: [], subtotal: 100, discount: 0, total: 100, date: new Date().toLocaleDateString('en-CA'),
      paidAmount: 0, notes: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    }],
    returns: [], collections: [], stockReceipts: [], representativeReturns: [], representatives: [],
    payments: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [],
    openingInventoryAdjustments: [], auditLogs: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' }
  };
  try { return db.saveAllData(payload); } catch (e) { return { success: false, message: e.message }; }
}
const countInvoices = () => handle.prepare('SELECT COUNT(*) AS c FROM invoices').get().c;

// ١) إقلاع عادي: العلامة بتتكتب، والتجربة منتهية (٤٠ يوم > ٣٠)
const firstLoad = db.loadAllData();
console.log('      إقلاع ١: state=' + firstLoad.license.state + ' · canWrite=' + firstLoad.license.canWrite + ' · high_water=' + highWater());
test('١) العلامة بتتحسب عند الفتح وقريبة من ساعة الجهاز — والقراءة ما بتكتبش على القرص', () => {
  // حكم 13:58: loadAllData قراءة. القيمة بترجع في الحمولة، وmeta ما بتتكتبش غير مع حفظ حقيقي.
  const hw = Date.parse(String(firstLoad.trialHighWater));
  assert.ok(Number.isFinite(hw), 'العلامة مش راجعة في التحميل');
  assert.ok(Math.abs(hw - realNow()) < 5 * 60 * 1000, 'العلامة بعيدة عن الساعة: ' + (realNow() - hw));
  assert.equal(highWater(), null, 'القراءة كتبت meta.trial_high_water على القرص');
});
test('٢) التجربة منتهية فعلاً قبل أي ترجيع للساعة', () => {
  assert.equal(firstLoad.license.state, 'expired', 'الحالة ' + firstLoad.license.state);
  assert.equal(firstLoad.license.canWrite, false);
});

// ٢) الساعة بترجع ٤٥ يوم — الحكم ما يتغيّرش
const rolled = clockAt(-45, () => db.loadAllData());
console.log('      إقلاع ٢ بساعة −٤٥ يوم: state=' + rolled.license.state + ' · canWrite=' + rolled.license.canWrite);
test('٣) ساعة مرجّعة ٤٥ يوم: الحالة لسه expired (الحكم بأعلى ساعة، مش بساعة النظام)', () => {
  assert.equal(rolled.license.state, 'expired', 'الساعة المرجّعة رجّعت التجربة: ' + rolled.license.state);
  assert.equal(rolled.license.canWrite, false, 'canWrite اتفتح بالساعة المرجّعة');
});

// ٣) حارس الكتابة نفسه، بالساعة المرجّعة
const before = countInvoices();
const res = clockAt(-45, () => tryWrite('rolled-back'));
const after = countInvoices();
console.log('      saveAllData بساعة −٤٥: success=' + (res && res.success) + ' · صفوف ' + before + ' ⇒ ' + after);
test('٤) الكتابة مرفوضة بالساعة المرجّعة، ومفيش صف اتكتب على القرص', () => {
  assert.equal(res && res.success, false, 'الكتابة نجحت بالساعة المرجّعة: ' + JSON.stringify(res).slice(0, 200));
  assert.equal(before, after, 'صف اتكتب على القرص رغم الرفض');
});

// ٤) العلامة ما بتنزلش أبداً: قفزة لقدام ثم رجوع
const forward = clockAt(30, () => db.loadAllData());
const hwForward = Date.parse(String(forward.trialHighWater));
const back = clockAt(0, () => db.loadAllData());
const hwBack = Date.parse(String(back.trialHighWater));
console.log('      قفزة +٣٠ يوم: high_water=' + hwForward + ' · رجوع: high_water=' + hwBack + ' · state=' + back.license.state);
test('٥) العلامة بتزيد مع القفزة الأمامية وما بتنزلش بعد الرجوع', () => {
  assert.ok(hwForward > realNow() + 29 * DAY, 'القفزة الأمامية ما رفعتش العلامة');
  assert.equal(hwBack, hwForward, 'العلامة نزلت بعد الرجوع');
  assert.equal(forward.license.state, 'expired');
  assert.equal(back.license.state, 'expired');
});

// ٥) ومع أول حفظ حقيقي: العلامة بتتكتب على القرص (ومش بتنزل)
test('٦) أول حفظ حقيقي بيكتب العلامة على القرص', () => {
  // نخلّي الحالة قابلة للكتابة: صف مفعّل بكود مش متحقق ⇒ unknown (الكتابة مسموحة).
  handle.prepare("UPDATE license SET activated=1, type='permanent', expires_at=NULL, license_code='X' WHERE id=1").run();
  db.resignDbSeal(handle);
  const ok = tryWrite('persist-hw');
  assert.equal(ok && ok.success, true, 'حفظ عادي فشل: ' + JSON.stringify(ok).slice(0, 160));
  const stored = highWater();
  assert.ok(stored, 'العلامة ما اتكتبتش مع الحفظ');
  assert.ok(stored >= hwForward, 'العلامة المخزَّنة أقل من أعلى ساعة شافها الجهاز');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ناجح (' + passed + '/' + passed + ')' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
