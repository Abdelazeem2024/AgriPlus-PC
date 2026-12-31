/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * مرادفات المنقّح Agri PC: surplus/bottomLine/markOn/yieldRate/
 * commissionRate وعربي الدخل/الكسب/الفائض/العمولة (وملكيتها/جمعها/
 * نسبتها/معدلها)، المرآتان (electron/db.cjs + src/db/storage.ts)
 * مهيكلًا ونصًّا وكل الأسطح (نصي/متدفق/أرشيف+لقطة SQLite بعمود
 * وفهرس مرادف/واجهة/إعادة استيراد).
 * بريء ينجو حرفيًا: surplus stock/crop yield/yield quantity/
 * commission meeting/commission committee/markOnCalendar/
 * الكسبان (الفائز)/ضريبة الدخل/قائمة الدخل/فائض المخزون/دخل العميل.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح بلا سرّ ولا ذيل.
 * ضوابط سلبية: منطق ما قبل الإصلاح يسرّب كل صنف، وحجب ساذج
 * (surplus/كسب/دخل substring) يبتلع البريء.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-syn-surplus-commission' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const SECRET_LABELS = [
  'surplus', 'surpluses', 'netSurplus', 'totalSurplus', 'surplusRate',
  'net surplus', 'gross surplus', 'total surplus', 'sur plus',
  'bottomLine', 'bottomLines', 'bottom_line', 'bottomline',
  'bottom line', 'bottom lines', 'bottom-line',
  'markOn', 'markOns', 'mark_on', 'mark-on', 'markon', 'mark on',
  'yieldRate', 'yieldRates', 'yield_rate', 'yield rate',
  'yield rates', 'rate of yield', 'rateOfYield',
  'commission', 'commissions', 'commissionRate',
  'commissionRates', 'commission_rate', 'commission rate', 'commission rates', 'rate of commission',
  'rateOfCommission',
  'الدخل', 'دخل', 'دخله', 'دخلها', 'نسبة الدخل', 'معدل الدخل',
  'الكسب', 'كسب', 'كسبه', 'كسبهم', 'صافي الكسب', 'إجمالي الكسب',
  'نسبة الكسب', 'معدل الكسب',
  'الفائض', 'فائض', 'فائضه', 'فائضنا', 'فوائض', 'صافي الفائض',
  'إجمالي الفائض', 'نسبة الفائض', 'معدل الفائض',
  'العمولة', 'عمولة', 'عمولته', 'عمولتها', 'عمولتي', 'العمولات',
  'نسبة العمولة', 'معدل العمولة', 'عمولة المندوب', 'صافي العمولة',
  'إجمالي العمولة'
];
const INNOCENT = [
  'surplus stock shown9', 'surplus stocks shown9',
  'surplus quantity shown9', 'crop yield shown9',
  'crop yields shown9', 'yield quantity shown9', 'yield shown9',
  'commission meeting shown9', 'commission committee shown9',
  'surplusStock shown9', 'yieldQuantity shown9',
  'commissionCommittee shown9', 'markOnCalendar shown9',
  'page margin shown9', 'income tax shown9', 'sale price shown9',
  'الكسبان: الموبايل', 'الكسبان معروف', 'ضريبة الدخل معروفة',
  'قائمة الدخل معروفة', 'فائض المخزون معروف', 'دخل العميل معروف',
  'دخل الزبون معروف', 'هامش الصفحة معروف', 'ثمن البيع معروف',
  'name: Ahmed9; quantity: 5'
];
const SECRET_KEYS = [
  'surplus', 'surpluses', 'netSurplus', 'surplusValue', 'surplusRate',
  'bottomLine', 'bottomLines', 'bottom_line', 'bottomline',
  'markOn', 'mark_on', 'mark-on', 'markon', 'markOnRate',
  'yieldRate', 'yieldRates', 'yield_rate', 'rateOfYield',
  'commissionRate', 'commissionRates', 'commission_rate',
  'rateOfCommission', 'commission', 'commissions',
  'الدخل', 'دخل', 'دخله', 'الكسب', 'كسب', 'كسبه', 'الفائض', 'فائض',
  'فائضه', 'فوائض', 'العمولة', 'عمولة', 'عمولته', 'عمولتي',
  'العمولات', 'نسبة العمولة', 'معدل العمولة'
];
const INNOCENT_KEYS = [
  'surplusStock', 'surplusStocks', 'surplusQuantity', 'cropYield',
  'cropYields', 'yieldQuantity', 'yield',
  'commissionMeeting', 'commissionCommittee', 'markOnCalendar',
  'pageMargin', 'incomeTax', 'salePrice', 'productCode',
  'الكسبان', 'كسبان', 'ضريبة الدخل', 'قائمة الدخل', 'فائض المخزون',
  'دخل العميل', 'دخل الزبون'
];

await test('ضوابط سلبية: ما قبل الإصلاح يسرّب، والساذج يبتلع البريء', () => {
  const oldRedact = (t) => {
    const folded = t.normalize('NFKC');
    return /(profit|cost|margin|markup|earning|gain|password|token|secret|income)\s*[:：]/i
      .test(folded) ? '[محذوف]' : t;
  };
  for (const leak of ['surplus: alpha9', 'bottomLine: alpha9',
    'bottom line: alpha9', 'markOn: alpha9', 'yieldRate: alpha9',
    'commissionRate: alpha9', 'الدخل: alpha9', 'الكسب: alpha9',
    'الفائض: alpha9', 'العمولة: alpha9', 'نسبة العمولة: alpha9']) {
    assert.ok(oldRedact(leak).includes('alpha9'),
      'القديم لم يسرّب: ' + JSON.stringify(leak));
    assert.ok(!redact(leak).includes('alpha9'),
      'الجديد سرّب: ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
  const naive = (t) => (/surplus|كسب|دخل|فائض|عمولة/i.test(t)
    ? '[محذوف]' : t);
  for (const s of ['surplus stock shown9', 'الكسبان: الموبايل',
    'ضريبة الدخل معروفة', 'فائض المخزون معروف']) {
    assert.equal(naive(s), '[محذوف]');
    assert.equal(redact(s), s, 'الجديد ابتلع بريئًا: ' + s);
  }
  assert.equal(redact('innPrefix9; surplus: alpha9'),
    'innPrefix9; [محذوف]');
});

await test('مصفوفة مرادفات: قطع جذري والبادئة البريئة تنجو', () => {
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const sep of [': ', '=', ' | ', '; ', ' ', '\t', '\n']) {
    for (const label of ['surplus', 'bottomLine', 'markOn',
      'yieldRate', 'commissionRate', 'العمولة', 'الدخل']) {
      const out = redact('innPrefix9; ' + label + sep
        + 'alpha9 beta9; name: tail9');
      assert.equal(out, 'innPrefix9; [محذوف]',
        'فاصل سرّب: ' + JSON.stringify(label + sep) + ' => ' + out);
    }
  }
});

await test('بريء حرفيًا وذيل سرّي بعده يُقطع من عنده', () => {
  for (const s of INNOCENT) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + JSON.stringify(s)
      + ' => ' + redact(s));
  }
  assert.equal(redact('surplus stock shown9; surplus: alpha9'),
    'surplus stock shown9; [محذوف]');
  assert.equal(redact('crop yield shown9; yieldRate: alpha9'),
    'crop yield shown9; [محذوف]');
  assert.equal(redact('commission meeting shown9; commissionRate: alpha9'),
    'commission meeting shown9; [محذوف]');
  assert.equal(redact('الكسبان: الموبايل; الكسب: alpha9'),
    'الكسبان: الموبايل; [محذوف]');
  assert.equal(redact('ضريبة الدخل معروفة; الدخل: alpha9'),
    'ضريبة الدخل معروفة; [محذوف]');
  assert.equal(redact('فائض المخزون معروف; الفائض: alpha9'),
    'فائض المخزون معروف; [محذوف]');
});

await test('مصنّف مهيكل: المرادفات سرّية والبريء ينجو', () => {
  for (const k of SECRET_KEYS) {
    assert.equal(db.isSecretNamedKey(k), true, k + ' سرّي ولم يُمسك');
  }
  for (const k of INNOCENT_KEYS) {
    assert.equal(db.isSecretNamedKey(k), false, k + ' بريء وحُجب');
  }
});

const SURFACE_SECRETS = ['secSurCust9', 'secSurProd9', 'secSurInv9',
  'secSurSet9', 'secSurAudit9', 'secSurRep9', 'secSurKey9',
  'secSurKey2', 'secSurKey3', 'secSurKey4', 'secSurKey5', 'secSurKey6'];
const SURFACE_TAILS = ['tailSurCust9', 'tailSurProd9', 'tailSurInv9',
  'tailSurSet9', 'tailSurAudit9', 'tailSurRep9'];
const SURFACE_INNOCENT = ['innSurCust9', 'innSurProd9', 'innSurInv9',
  'innSurSet9', 'innSurAudit9', 'innSurRep9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'innSurCust9; surplus: secSurCust9'
    + ' | name: tailSurCust9';
  p.customers[0].surplus = 'secSurKey9';
  p.customers[0].bottomLine = 'secSurKey2';
  p.customers[0].markOn = 'secSurKey3';
  p.customers[0].yieldRate = 'secSurKey4';
  p.customers[0].commissionRate = 'secSurKey5';
  p.customers[0]['العمولة'] = 'secSurKey6';
  p.products[0].company = 'innSurProd9; commissionRate: secSurProd9'
    + ' | name: tailSurProd9';
  p.invoices[0].notes = 'innSurInv9; العمولة: secSurInv9'
    + ' | name: tailSurInv9';
  p.settings.address = 'innSurSet9؛ الدخل: secSurSet9'
    + '؛ name: tailSurSet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innSurAudit9; bottomLine: secSurAudit9'
      + ' | name: tailSurAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'innSurRep9; yieldRate: secSurRep9'
      + ' | name: tailSurRep9',
    region: '', notes: 'surplus stock shown9; الكسبان: الموبايل',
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
    assert.ok(raw.includes(v), label + ' أسقط بادئة بريئة: ' + v);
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

await test('منقّح نصي/متدفق: لا سرّ ولا ذيل والبادئة والبريء باقيان', () => {
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success,
    true);
  for (const [label, raw] of [['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', fs.readFileSync(sanFile, 'utf8')]]) {
    assertSurfaces(raw, label + ' منقّح',
      [...SURFACE_SECRETS, ...SURFACE_TAILS], SURFACE_INNOCENT);
    assert.ok(raw.includes('surplus stock shown9'),
      label + ' منقّح ابتلع surplus stock البريئة');
    assert.ok(raw.includes('الكسبان: الموبايل'),
      label + ' منقّح ابتلع الكسبان البريء');
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة بعمود/فهرس مرادف وتفضيلات بلا سرّ/ذيل', async () => {
  const live = db.liveDatabase();
  try {
    live.exec('ALTER TABLE customers ADD COLUMN "surplus" TEXT'
      + " DEFAULT 'secSurCol9'");
    live.exec('UPDATE customers SET "surplus" = \'secSurCol9\'');
    live.exec('CREATE INDEX "idx_commissionRate"'
      + ' ON customers("surplus")');
    live.exec('ALTER TABLE products ADD COLUMN "commissionRate" TEXT'
      + " DEFAULT 'secSurCol2'");
  } catch { /* أعمدة موجودة من تشغيل سابق داخل نفس العملية */ }
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['innSurCat9; markOn: secSurCat9'
          + ' | name: tailSurCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\innSurPath9\\yieldRate: secSurPath9'
          + ' | name: tailSurPath9',
        lastError: 'innSurErr9؛ الفائض: secSurErr9'
          + '؛ name: tailSurErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secSurCat9', 'tailSurCat9', 'secSurPath9', 'tailSurPath9',
      'secSurErr9', 'tailSurErr9'],
    ['innSurCat9', 'innSurPath9', 'innSurErr9']);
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
  assert.ok(cols.includes('surplus stock shown9'),
    'لقطة ابتلعت surplus stock البريئة');
  assert.ok(!schema.includes('secSurCol9') && !schema.includes('secSurCol2'),
    'لقطة سرّبت افتراضي عمود مرادف: ' + schema);
  assert.ok(!schema.includes('"surplus"')
    && !schema.includes('commissionRate'),
    'لقطة أبقت عمود/فهرس مرادف: ' + schema);
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('secSurCust9'),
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
  assert.ok(sanWeb.includes('surplus stock shown9'),
    'منقّح الواجهة ابتلع surplus stock البريئة');
  assert.ok(sanWeb.includes('الكسبان: الموبايل'),
    'منقّح الواجهة ابتلع الكسبان البريء');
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
