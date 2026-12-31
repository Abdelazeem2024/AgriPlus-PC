/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * منقّح Agri PC: commission العارية ومركّباتها، takeHome،
 * net/gross pay، payout، dividend، EBITDA، bonus، salary،
 * وعربي عمولةالبيع الملتصقة (مهيكلًا) وأخواتها الراتب/المكافأة —
 * كلها سرّية تُقطع جذريًا بلا ذيل في المرآتين
 * (electron/db.cjs + src/db/storage.ts) وكل الأسطح
 * (نصي/متدفق/أرشيف+لقطة/واجهة/إعادة استيراد).
 * بريء ينجو حرفيًا: fingerprint painting/art/artwork/artist
 * ولوحة بصمة/بصمة فنية، commission meeting/committee،
 * commissioner/decommission، pay/payment العاريتان.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح بلا سرّ ولا ذيل.
 * ضوابط سلبية: منطق ما قبل الإصلاح يسرّب كل صنف جديد، وحجب
 * ساذج بالجذر يبتلع البريء (painting/meeting/commissioner).
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-commission-pay-fpart' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const SECRET_LABELS = [
  'commission', 'commissions', 'salesCommission', 'commissionAmount',
  'commissionValue', 'commissionTotal', 'netCommission',
  'grossCommission', 'commissionEarned', 'earnedCommission',
  'commissionPayable', 'repCommission', 'commissionDue',
  'salescommission', 'commissionamount', 'customercommissionamount',
  'sales commission', 'commission amount', 'commission_amount',
  'takeHome', 'takeHomePay', 'take-home', 'take home',
  'take home pay', 'takehome', 'takehomepay', 'takeHomeAmount',
  'netPay', 'grossPay', 'net pay', 'gross pay', 'netpay',
  'grosspayamount', 'net_pay', 'payout', 'payouts', 'totalPayout',
  'payoutAmount', 'payoutamount', 'dividend', 'dividends',
  'dividendYield', 'dividendyield', 'EBITDA', 'ebitda',
  'adjustedEbitda', 'adjusted ebitda', 'bonus', 'bonuses',
  'salesBonus', 'bonusAmount', 'bonusamount', 'salary', 'salaries',
  'netSalary', 'grossSalary', 'monthlySalary', 'monthlysalary',
  'salaryAmount', 'net salary', 'عمولةالبيع', 'عمولاتالبيع',
  'عمولة المبيعات', 'عمولتهالبيع', 'عمولة البيع', 'صافيالراتب',
  'الراتب', 'راتبه', 'رواتب', 'مكافأة', 'المكافأة', 'حافز',
  'صافي الراتب', 'إجمالي الراتب', 'مرتب', 'مرتبها'
];
const INNOCENT = [
  'fingerprint painting shown9', 'fingerprint paintings shown9',
  'fingerprint art shown9', 'fingerprint artwork shown9',
  'fingerprint artist shown9', 'fingerprintPainting shown9',
  'fingerprintArt shown9', 'fingerprintArtwork shown9',
  'commission meeting shown9', 'commission committee shown9',
  'commissionMeeting shown9', 'commissioner shown9',
  'decommission shown9', 'pay shown9', 'payment shown9',
  'net payroll shown9', 'bonus track shown9', 'مرتبة معروفة', 'لوحة بصمة معروفة', 'بصمة فنية معروفة',
  'لجنة العمولة معروفة', 'name: Ahmed9; quantity: 5'
];
const SECRET_KEYS = [
  'commission', 'commissions', 'salesCommission', 'commission_amount',
  'salescommission', 'takeHome', 'take_home_pay', 'takehomepay',
  'netPay', 'gross_pay', 'netpay', 'payout', 'totalPayout',
  'dividend', 'dividendYield', 'ebitda', 'adjustedEbitda', 'bonus',
  'salesBonus', 'salary', 'netSalary', 'monthlysalary',
  'عمولةالبيع', 'عمولاتالبيع', 'عمولة المبيعات', 'صافيالراتب',
  'الراتب', 'مكافأة', 'fingerprint', 'fingerprintArtValue'
];
const INNOCENT_KEYS = [
  'fingerprintPainting', 'fingerprintPaintings', 'fingerprintArt',
  'fingerprint_art', 'fingerprintArtwork', 'fingerprintArtist',
  'commissionMeeting', 'commissionCommittee', 'commissioner',
  'decommission', 'pay', 'payment', 'bonusTrack', 'مرتبة', 'لوحة بصمة', 'بصمة فنية',
  'لجنة العمولة'
];

await test('ضوابط سلبية: ما قبل الإصلاح يسرّب والساذج يبتلع البريء', () => {
  // ما قبل الإصلاح: الجذور الجديدة غير معروفة أصلًا فيمرّ العنوان
  // بقيمته، وfingerprint العارية تبتلع اللوحة/الفن البريئين.
  const oldRedact = (t) => (/(profit|cost|margin|income|fingerprint|عمولة|راتب)\s*[:：]/i
    .test(t) || /fingerprint/i.test(t) ? '[محذوف]' : t);
  for (const leak of ['commission: alpha9', 'takeHome: alpha9',
    'netPay: alpha9', 'payout: alpha9', 'dividend: alpha9',
    'EBITDA: alpha9', 'bonus: alpha9', 'salary: alpha9',
    'عمولةالبيع: alpha9']) {
    assert.ok(oldRedact(leak).includes('alpha9'),
      'القديم لم يسرّب: ' + JSON.stringify(leak));
    assert.ok(!redact(leak).includes('alpha9'),
      'الجديد سرّب: ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
  assert.equal(oldRedact('fingerprint painting shown9'), '[محذوف]');
  assert.equal(redact('fingerprint painting shown9'),
    'fingerprint painting shown9');
  const naive = (t) => (/commission|fingerprint/i.test(t)
    ? '[محذوف]' : t);
  for (const s of ['commission meeting shown9', 'commissioner shown9',
    'fingerprint art shown9']) {
    assert.equal(naive(s), '[محذوف]');
    assert.equal(redact(s), s, 'الجديد ابتلع بريئًا: ' + s);
  }
});

await test('بريء حرفيًا وذيل سرّي بعده يُقطع من عنده', () => {
  for (const s of INNOCENT) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + JSON.stringify(s)
      + ' => ' + redact(s));
  }
  const tails = [
    ['fingerprint painting shown9; commission: alpha9',
      'fingerprint painting shown9; [محذوف]'],
    ['fingerprint art shown9; fingerprint: alpha9',
      'fingerprint art shown9; [محذوف]'],
    ['لوحة بصمة معروفة؛ عمولةالبيع: alpha9',
      'لوحة بصمة معروفة؛ [محذوف]'],
    ['commission meeting shown9; salary: alpha9',
      'commission meeting shown9; [محذوف]'],
    ['pay shown9; netPay: alpha9', 'pay shown9; [محذوف]']
  ];
  for (const [input, expected] of tails) {
    assert.equal(redact(input), expected,
      'ذيل: ' + JSON.stringify(input) + ' => ' + redact(input));
  }
});

await test('سرّي يُقطع جذريًا بكل الفواصل وبلا ذيل', () => {
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const sep of [': ', '=', ' | ', '; ', ' ', '\t', '\n']) {
    for (const label of ['commission', 'takeHome', 'netPay',
      'dividend', 'EBITDA', 'salary', 'عمولةالبيع']) {
      const out = redact('innPrefix9; ' + label + sep
        + 'alpha9 beta9; name: tail9');
      assert.equal(out, 'innPrefix9; [محذوف]',
        'فاصل سرّب: ' + JSON.stringify(label + sep) + ' => ' + out);
    }
  }
});

await test('مصنّف مهيكل: البريء ينجو والسرّي يُمسك', () => {
  for (const k of INNOCENT_KEYS) {
    assert.equal(db.isSecretNamedKey(k), false, k + ' بريء وحُجب');
  }
  for (const k of SECRET_KEYS) {
    assert.equal(db.isSecretNamedKey(k), true, k + ' سرّي ولم يُمسك');
  }
});

const SURFACE_SECRETS = ['secPayCust9', 'secPayProd9', 'secPayInv9',
  'secPaySet9', 'secPayAudit9', 'secPayRep9', 'secPayKey9',
  'secPayKey2', 'secPayKey3', 'secPayKey4'];
const SURFACE_TAILS = ['tailPayCust9', 'tailPayProd9', 'tailPayInv9',
  'tailPaySet9', 'tailPayAudit9', 'tailPayRep9'];
const SURFACE_INNOCENT = ['fingerprint painting shown9',
  'fingerprint art shown9', 'لوحة بصمة معروفة',
  'commission meeting shown9', 'pay shown9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'fingerprint painting shown9; commission: secPayCust9'
    + ' | name: tailPayCust9';
  p.customers[0].commission = 'secPayKey9';
  p.customers[0].takeHome = 'secPayKey2';
  p.customers[0].salary = 'secPayKey3';
  p.customers[0]['عمولةالبيع'] = 'secPayKey4';
  p.products[0].company = 'fingerprint art shown9; netPay: secPayProd9'
    + ' | name: tailPayProd9';
  p.invoices[0].notes = 'لوحة بصمة معروفة؛ عمولةالبيع: secPayInv9'
    + ' | name: tailPayInv9';
  p.settings.address = 'commission meeting shown9؛ الراتب: secPaySet9'
    + '؛ name: tailPaySet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'pay shown9; EBITDA: secPayAudit9'
      + ' | name: tailPayAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'fingerprint painting shown9; dividend: secPayRep9'
      + ' | name: tailPayRep9',
    region: '',
    notes: 'fingerprint art shown9; بصمة فنية معروفة',
    createdAt: p.customers[0].createdAt,
    updatedAt: p.customers[0].createdAt, openingBalance: 0 }];
  delete p.exportMeta;
  return p;
}
function numbers(d) {
  const inv = d.invoices.reduce((s, i) => s + i.total, 0);
  const col = d.collections.reduce((s, c) => s + c.amount, 0);
  const stamped = d.invoices.flatMap((i) => i.items || [])
    .reduce((s, it) => s + it.quantity * (it.costAtSale || 0), 0);
  return { custBal: inv - col, profit: inv - stamped };
}
function assertSurfaces(raw, label, secrets, innocents) {
  for (const v of secrets) assert.ok(!raw.includes(v), label + ' سرّب: ' + v);
  for (const v of innocents) {
    assert.ok(raw.includes(v), label + ' أسقط بريئًا: ' + v);
  }
}

await test('استيراد + كامل حرفي نصي/متدفق وأرقام ٢٠٠/١٠٠', () => {
  const f = path.join(work, 'in.json');
  fs.writeFileSync(f, JSON.stringify(payload()));
  const res = db.importJsonFromFile(f, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  const fullFile = path.join(work, 'full.json');
  assert.equal(db.exportJsonToFile(fullFile, { mode: 'full' }).success, true);
  for (const [label, raw] of [['كامل نصي', db.exportJson({ mode: 'full' })],
    ['كامل متدفق', fs.readFileSync(fullFile, 'utf8')]]) {
    for (const v of [...SURFACE_SECRETS, ...SURFACE_INNOCENT]) {
      assert.ok(raw.includes(v), label + ' فقد حرفيًا: ' + v);
    }
  }
});

await test('منقّح نصي/متدفق: لا سرّ ولا ذيل والبريء باقٍ', () => {
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success,
    true);
  for (const [label, raw] of [['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', fs.readFileSync(sanFile, 'utf8')]]) {
    assertSurfaces(raw, label + ' منقّح',
      [...SURFACE_SECRETS, ...SURFACE_TAILS], SURFACE_INNOCENT);
    assert.ok(raw.includes('بصمة فنية معروفة'),
      label + ' منقّح ابتلع بصمة فنية البريئة');
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة بعمود سرّي وتفضيلات بلا سرّ/ذيل', async () => {
  const live = db.liveDatabase();
  try {
    live.exec('ALTER TABLE customers ADD COLUMN "commission" TEXT'
      + " DEFAULT 'secPayCol9'");
    live.exec('UPDATE customers SET "commission" = \'secPayCol9\'');
    live.exec('CREATE INDEX "idx_salary" ON customers("commission")');
  } catch { /* أعمدة موجودة من تشغيل سابق داخل نفس العملية */ }
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['fingerprint art shown9; bonus: secPayCat9'
          + ' | name: tailPayCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\fingerprint painting shown9\\payout: secPayPath9'
          + ' | name: tailPayPath9',
        lastError: 'لوحة بصمة معروفة؛ عمولةالبيع: secPayErr9'
          + '؛ name: tailPayErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secPayCat9', 'tailPayCat9', 'secPayPath9', 'tailPayPath9',
      'secPayErr9', 'tailPayErr9'],
    ['fingerprint art shown9', 'fingerprint painting shown9',
      'لوحة بصمة معروفة']);
  const snapPath = path.join(work, 'snap.db');
  const dbEntry = [...entries.entries()].find(([n]) => n.endsWith('.db'));
  assert.ok(dbEntry, 'أرشيف بلا قاعدة');
  fs.writeFileSync(snapPath, dbEntry[1]);
  const { DatabaseSync } = await import('node:sqlite');
  const snap = new DatabaseSync(snapPath, { readOnly: true });
  const cols = [
    snap.prepare('SELECT notes FROM customers').get().notes,
    snap.prepare('SELECT company FROM products').get().company,
    snap.prepare('SELECT notes FROM invoices').get().notes,
    snap.prepare('SELECT address FROM settings').get().address,
    snap.prepare('SELECT details FROM audit_logs').get().details,
    snap.prepare('SELECT company FROM representatives').get().company,
    snap.prepare('SELECT notes FROM representatives').get().notes
  ].join('\n');
  const schema = snap.prepare(
    "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")
    .all().map((r) => [r.type, r.name, r.sql || ''].join(' ')).join('\n');
  snap.close();
  assertSurfaces(cols, 'لقطة أرشيف',
    [...SURFACE_SECRETS, ...SURFACE_TAILS], SURFACE_INNOCENT);
  assert.ok(!schema.includes('secPayCol9'),
    'لقطة سرّبت افتراضي عمود سرّي: ' + schema);
  assert.ok(!schema.includes('"commission"')
    && !schema.includes('idx_salary'),
    'لقطة أبقت عمود/فهرس سرّي: ' + schema);
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('secPayCust9'),
    'القاعدة الحية مُسّت بالتنقيح');
});

await test('واجهة (مرآة storage.ts): كامل حرفي ومنقّح بلا سرّ/ذيل', async () => {
  const { build } = await import('esbuild');
  const out = path.join(work, 'storage-bundle.cjs');
  await build({ entryPoints: [path.join(process.cwd(), 'src/db/storage.ts')],
    bundle: true, format: 'cjs', platform: 'node', outfile: out,
    logLevel: 'silent' });
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k), clear: () => store.clear()
  };
  globalThis.window = {};
  delete require.cache[out];
  const storage = require(out);
  storage.setRestoredDataInMemory(payload());
  const fullWeb = storage.exportToJSON('full');
  for (const v of [...SURFACE_SECRETS, ...SURFACE_INNOCENT]) {
    assert.ok(fullWeb.includes(v), 'كامل الواجهة فقد حرفيًا: ' + v);
  }
  const sanWeb = storage.exportToJSON('sanitized');
  assertSurfaces(sanWeb, 'منقّح الواجهة',
    [...SURFACE_SECRETS, ...SURFACE_TAILS], SURFACE_INNOCENT);
  assert.ok(sanWeb.includes('بصمة فنية معروفة'),
    'منقّح الواجهة ابتلع بصمة فنية البريئة');
});

await test('إعادة استيراد المنقّح: رصيد ٢٠٠ ولا سرّ/ذيل يرجع', () => {
  const res = db.importJsonFromFile(path.join(work, 'san.json'), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const data = db.loadAllData();
  assert.equal(numbers(data).custBal, 200);
  assertSurfaces(JSON.stringify(data), 'إعادة استيراد',
    [...SURFACE_SECRETS, ...SURFACE_TAILS], SURFACE_INNOCENT);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
