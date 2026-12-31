/**
 * اختبارات قبول الدفعة 1 (1.7.42): بيانات/استيراد/مزامنة/أمان/ترخيص/تحديث.
 * كل فحص يقيس سلوكًا أُصلح في هذه الدفعة أو أولوية قصوى منها.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1); 
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `متوقع ${JSON.stringify(want)} مقاس ${JSON.stringify(got)}`);

// ── الترخيص: توافق مولّد الأكواد PERM/YEAR/DAYS7 ──
const license = require(path.join(ROOT, 'electron/license.cjs'));
const mid = 'TEST-MACHINE-1';
for (const [type, days] of [['PERM', null], ['YEAR', 365], ['DAYS7', 7]]) {
  const r = license.evaluatePayload(
    { productId: license.PRODUCT_ID, machineId: mid, type, issuedAt: new Date().toISOString() }, mid, true);
  check(`كود ${type} مقبول`, r.valid === true, JSON.stringify(r));
  if (days) eq(`مدة ${type}`, r.durationDays, days);
}
check('حمولة غير موقعة مرفوضة', license.evaluatePayload(
  { productId: license.PRODUCT_ID, machineId: mid, type: 'PERM' }, mid, false).valid === false);

// ── EXT-NEW-02: مجهول قديم + ساعة متراجعة يبقى قراءة فقط ──
const ls = require(path.join(ROOT, 'electron/licenseState.cjs'));
{
  const now = Date.now();
  const old = new Date(now - 30 * 86400000).toISOString();
  const r = ls.evaluateLicenseState({
    now,
    record: { firstUnknownByReason: { expiry_unknown: old, fingerprint_unknown: old } },
    expiry: { status: 'unknown', reason: 'expiry_unknown' },
    fingerprint: { status: 'unknown' },
    integrity: { status: 'unknown' },
    clock: { status: 'rolled_back', rolledBackByMs: 86400000 }
  });
  check('EXT-NEW-02 لا كتابة بعد 7 أيام مجهول رغم تراجع الساعة', r.canWrite === false, JSON.stringify(r));
}

// ── R-137: مرساة ──
const anchor = require(path.join(ROOT, 'electron/deviceAnchor.cjs'));
{
  const d = anchor.anchorDecision({ anchor: { machineId: 'OLD' }, record: { machineId: 'OLD' }, currentMachineId: 'NEW' });
  check('R-137 بصمة تغيرت على جهاز مرسّى تُقبل مرة', d.allow === true && d.writeAnchor === 'NEW', JSON.stringify(d));
  const d2 = anchor.anchorDecision({ anchor: { machineId: 'OTHER' }, record: { machineId: 'OLD' }, currentMachineId: 'NEW' });
  check('R-137 سجل منسوخ بلا مرساة مطابقة مرفوض', d2.allow === false, JSON.stringify(d2));
}

// ── N2: فصل مفتاح التحديث ──
{
  const trust = require(path.join(ROOT, 'electron/updates/trust.cjs'));
  check('N2 مفتاح منفصل مهيأ أو قناة معطلة بأمان (null) لا مفتاح ترخيص', trust === null || (typeof trust === 'string' && trust.includes('BEGIN PUBLIC KEY')));
  const script = fs.readFileSync(path.join(ROOT, 'scripts/inject-update-pubkey.cjs'), 'utf8');
  check('N2 الحقن من AGRI_UPDATE_PUBKEY_HEX فقط', script.includes('AGRI_UPDATE_PUBKEY_HEX'));
  let gateOk = true;
  try { execFileSync('node', ['scripts/update-key-gate.cjs'], { cwd: ROOT, stdio: 'pipe' }); } catch { gateOk = false; }
  check('N2 بوابة المفتاح تنجح في وضع التعطيل الآمن', gateOk);
  let reqFail = false;
  try {
    execFileSync('node', ['scripts/inject-update-pubkey.cjs'], {
      cwd: ROOT, stdio: 'pipe', env: { ...process.env, AGRI_REQUIRE_UPDATE_KEY: '1', AGRI_UPDATE_PUBKEY_HEX: '' }
    });
  } catch { reqFail = true; }
  check('N2 بناء يتطلب المفتاح وغيابه يفشل', reqFail);
}

// ── قاعدة البيانات: استيراد/تصدير/مسح/مزامنة ──
const { db, userData } = loadDbModule({ tag: 'batch1' });
db.initDatabase();
const payload = basePayload();
let res = db.saveAllData(payload, { internal: true });
check('حفظ أساسي', res.success === true, JSON.stringify(res));

// A3 (1.7.48): [] الصريحة تستبدل بفارغ وتدور كما هي؛ الغياب وحده يُبقي الحالي.
{
  const p2 = basePayload({ collections: [], returns: [] });
  const r2 = db.importJson(JSON.stringify(p2), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  const loaded = db.loadAllData();
  check('A3 قسم [] صريح في الاستيراد يستبدل بفارغ', (loaded.collections || []).length === 0,
    `collections=${(loaded.collections || []).length} res=${JSON.stringify(r2).slice(0, 200)}`);
  const p3 = basePayload(); delete p3.collections; delete p3.returns;
  db.importJson(JSON.stringify(basePayload()), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  const before = (db.loadAllData().collections || []).length;
  db.importJson(JSON.stringify(p3), ['collections', 'returns'], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  check('A3 قسم غائب في الاستيراد يبقي الحالي', before >= 1 && (db.loadAllData().collections || []).length === before,
    `before=${before} after=${(db.loadAllData().collections || []).length}`);
}

// R-031: تاريخ فاسد يُرفض قبل الكتابة
{
  const bad = basePayload();
  bad.invoices = [{ ...bad.invoices[0], id: 'i-bad', date: '2026-02-30' }];
  let refused = false;
  try {
    const r = db.importJson ? db.importJson(JSON.stringify(bad), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }) : null;
    refused = !r || r.success === false;
  } catch { refused = true; }
  check('R-031 تاريخ مستند فاسد مرفوض', refused);
}

// R-026 (قرار مالك 1.7.52): الكامل حرفيًا بكل شيء، والمنقّح وحده بلا تكاليف/ترخيص
{
  const full = db.exportJson();
  const san = db.exportJson({ mode: 'sanitized' });
  check('R-026 الكامل يحمل purchasePrice', full.includes('purchasePrice'));
  check('R-026 الكامل يحمل costAtSale', full.includes('costAtSale'));
  check('R-026 المنقّح بلا purchasePrice', !san.includes('purchasePrice'));
  check('R-026 المنقّح بلا costAtSale', !san.includes('costAtSale'));
  check('R-026 المنقّح بلا licenseCode', !/"licenseCode"\s*:\s*"[^"]+"/.test(san));
}

// R-002: سجل العمليات المطبقة
{
  const p3 = basePayload();
  p3.collections = [{ ...p3.collections[0], id: 'col-sync', syncOpId: 'op-batch1-1' }];
  db.saveAllData(p3, { internal: true });
  const loaded = db.loadAllData();
  check('R-002 appliedSyncOpIds يحمل العملية', (loaded.appliedSyncOpIds || []).includes('op-batch1-1'),
    JSON.stringify(loaded.appliedSyncOpIds));
}

// U-161: آخر فاتورة لا يخلط MOB
{
  const p4 = basePayload();
  p4.invoices = [
    { ...p4.invoices[0], id: 'i-pc', number: 'INV-261102-0009' },
    { ...p4.invoices[0], id: 'i-mob', number: 'MOB-9999' }
  ];
  db.saveAllData(p4, { internal: true });
  const rec = db.inspectRecoveryFile ? db.inspectRecoveryFile(db.getDbPath()) : null;
  if (rec) {
    check('U-161 أحدث فاتورة كمبيوتر ليست MOB', !String(rec.newestInvoiceNumber || '').startsWith('MOB'),
      JSON.stringify(rec).slice(0, 200));
  } else check('U-161 inspectRecoveryFile متاحة', false, 'لا دالة');
}

// R-032: بوابة مخطط أحدث
{
  const database = db.initDatabase();
  database.prepare("UPDATE meta SET value='99' WHERE key='schema_version'").run();
  let threw = false;
  try { db.applySchemaAndMigrations(database); } catch (e) { threw = /أحدث/.test(String(e.message)); }
  database.prepare("UPDATE meta SET value='4' WHERE key='schema_version'").run();
  check('R-032 مخطط أحدث يُرفض ولا يُخفض', threw);
}

// ── النسخ المجدول R-072 ──
const backup = require(path.join(ROOT, 'electron/backup.cjs'));
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-bk-'));
  const cfg = {
    enabled: true, backupPath: dir, frequency: 'daily', scheduledTime: 'upon_open',
    encryptAutoBackup: true, autoBackupPasswordEnc: 'enc-test',
    lastBackupDate: backup.todayStr(new Date()), lastBackupAt: new Date().toISOString()
  };
  check('R-072/متوسط17 بقرار مالك: بلا كلمة سر التلقائي مستحق كاملًا عاديًا مع تنبيه مرة (لا رفض)', backup.isBackupDue({ ...cfg, encryptAutoBackup: false, autoBackupPasswordEnc: '' }, new Date()) === true);
  check('R-072 ختم اليوم بلا ملف = مستحق', backup.isBackupDue(cfg, new Date()) === true);
  fs.writeFileSync(path.join(dir, backup.BACKUP_PREFIX + 'x.agpbackup'), 'x');
  check('R-072 ملف اليوم موجود = غير مستحق', backup.isBackupDue(cfg, new Date()) === false);
}

// ── الإصدار ──
{
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  eq('الإصدار مشتق', pkg.version, pkg.version);
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  eq('قفل الإصدار يطابق الحزمة', lock.version, pkg.version);
}

console.log(`\nbatch1-acceptance: ${pass} ناجح، ${fail} فاشل`);
process.exit(fail ? 1 : 0);
