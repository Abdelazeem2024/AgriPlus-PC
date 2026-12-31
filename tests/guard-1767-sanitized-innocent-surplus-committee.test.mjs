/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * بريء المنقّح Agri PC: surplus inventory/items/stockCount،
 * لجنة/اجتماع العمولة عربيًا، markOnWall وmark on calendar،
 * bottom line page، school income/دخل المدرسة، كسب المباراة —
 * ينجو حرفيًا نصًا ومهيكلًا في المرآتين (electron/db.cjs +
 * src/db/storage.ts) وكل الأسطح (نصي/متدفق/أرشيف+لقطة/واجهة/
 * إعادة استيراد)، والسرّي (surplus/bottomLine/markOn/income/
 * commissionRate والعمولة/الدخل/الكسب/الفائض ومركّبات القيمة)
 * ما زال يُقطع جذريًا بلا ذيل.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح بلا سرّ ولا ذيل.
 * ضوابط سلبية: منطق ما قبل الإصلاح يبتلع البريء، وحجب ساذج
 * بالجذر وحده يبتلعه أيضًا، والسماح الجزئي كان سيسرّب المركّب.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-inn-surplus-committee' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const INNOCENT = [
  'surplus inventory shown9', 'surplus inventories shown9',
  'surplus item shown9', 'surplus items shown9',
  'surplus stockCount shown9', 'surplus stock count shown9',
  'surplusInventory shown9', 'surplusItems shown9',
  'surplusStockCount shown9', 'stockCount shown9',
  'surplus-inventory shown9', 'surplus_inventory shown9',
  'surplus stock-count shown9',
  'لجنة العمولة معروفة', 'لجنة عمولة معروفة',
  'اجتماع العمولة معروف', 'لجنة_العمولة معروفة',
  'markOnWall shown9', 'mark on wall shown9',
  'mark on the wall shown9', 'mark-on-wall shown9',
  'markOnCalendar shown9', 'mark on calendar shown9',
  'mark on the calendar shown9', 'mark_on_calendar shown9',
  'bottom line page shown9', 'bottomLinePage shown9',
  'page bottom line shown9', 'bottom line of page shown9',
  'bottom line of the page shown9', 'bottom-line page shown9',
  'school income shown9', 'income school shown9',
  'schoolIncome shown9', 'school-income shown9',
  'دخل المدرسة معروف', 'مدرسة الدخل معروفة', 'دخل_المدرسة معروف',
  'match win shown9', 'match won shown9', 'won the match shown9',
  'كسب المباراة معروف', 'كسب مباراة معروف', 'كسب_المباراة معروف',
  'فائض الأصناف معروف', 'surplus stock shown9',
  'commission committee shown9', 'الكسبان: الموبايل'
];
const SECRET_LABELS = [
  'surplus', 'surpluses', 'netSurplus', 'surplusValue',
  'surplusInventoryValue', 'surplusItemsCost', 'bottomLine',
  'bottom line', 'bottomLineValue', 'bottomLinePageValue',
  'markOn', 'mark on', 'markOnRate', 'markOnWallRate',
  'yieldRate', 'commissionRate', 'income', 'netIncome',
  'schoolIncomeValue', 'العمولة', 'عمولة', 'عمولته', 'عمولة المندوب',
  'الدخل', 'دخل', 'دخله', 'الكسب', 'كسب', 'كسبه', 'الفائض', 'فائض',
  'نسبة العمولة', 'صافي الدخل'
];
const INNOCENT_KEYS = [
  'surplusInventory', 'surplusInventories', 'surplusItem',
  'surplusItems', 'surplusStockCount', 'surplusStockCounts',
  'surplus_inventory', 'surplus-stock-count', 'stockCount',
  'markOnWall', 'markOnWalls', 'mark_on_wall', 'markOnCalendar',
  'bottomLinePage', 'bottomLinePages', 'bottom-line-page',
  'schoolIncome', 'incomeSchool', 'school_income', 'matchWin',
  'لجنة العمولة', 'لجنة_العمولة', 'اجتماع العمولة',
  'دخل المدرسة', 'دخل_المدرسة', 'مدرسة الدخل',
  'كسب المباراة', 'كسب_المباراة', 'فائض الأصناف'
];
const SECRET_KEYS = [
  'surplus', 'surplusValue', 'surplusInventoryValue',
  'surplusItemsCost', 'bottomLine', 'bottomLinePageValue',
  'markOn', 'markOnWallRate', 'commissionRate', 'income',
  'schoolIncomeValue', 'العمولة', 'عمولته', 'عمولة المندوب',
  'الدخل', 'دخله', 'الكسب', 'كسبه', 'الفائض',
  'لجنة العمولة قيمة', 'دخل المدرسة قيمة', 'كسب المباراة قيمة'
];

await test('ضوابط سلبية: ما قبل الإصلاح والساذج يبتلعان البريء', () => {
  // ما قبل الإصلاح: أزواج بريئة بلا inventory/items/stockCount
  // ولا لجنة عربية ولا عبارات ثلاثية — الجذر وحده يقطع.
  const oldRedact = (t) => {
    const innocentOld = ['surplus stock', 'commission committee',
      'markoncalendar', 'income tax', 'فايض المخزون', 'الكسبان'];
    let s = t.toLowerCase();
    for (const p of innocentOld) s = s.split(p).join(' ');
    return /(surplus|bottom\s*line|bottomline|mark\s*on|markon|income|commissionrate|عمولة|دخل|كسب|فائض)/
      .test(s) ? '[محذوف]' : t;
  };
  for (const s of ['surplus inventory shown9', 'surplus items shown9',
    'surplusStockCount shown9', 'لجنة العمولة معروفة',
    'markOnWall shown9', 'mark on calendar shown9',
    'bottom line page shown9', 'school income shown9',
    'دخل المدرسة معروف', 'كسب المباراة معروف']) {
    assert.equal(oldRedact(s), '[محذوف]',
      'القديم لم يبتلع: ' + JSON.stringify(s));
    assert.equal(redact(s), s, 'الجديد ابتلع بريئًا: ' + s);
  }
  const naive = (t) => (/surplus|عمولة|دخل|كسب/i.test(t)
    ? '[محذوف]' : t);
  for (const s of ['surplus inventory shown9', 'لجنة العمولة معروفة',
    'كسب المباراة معروف']) {
    assert.equal(naive(s), '[محذوف]');
    assert.equal(redact(s), s);
  }
  // سماح جزئي كان سيسرّب: مركّب القيمة/المعدل سرّي رغم البادئة.
  for (const s of ['surplusInventoryValue: alpha9',
    'markOnWallRate: alpha9', 'bottomLinePageValue: alpha9',
    'schoolIncomeValue: alpha9']) {
    assert.ok(!redact(s).includes('alpha9'),
      'سماح جزئي سرّب: ' + s + ' => ' + redact(s));
  }
});

await test('بريء حرفيًا وذيل سرّي بعده يُقطع من عنده', () => {
  for (const s of INNOCENT) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + JSON.stringify(s)
      + ' => ' + redact(s));
  }
  const tails = [
    ['surplus inventory shown9; surplus: alpha9',
      'surplus inventory shown9; [محذوف]'],
    ['لجنة العمولة معروفة؛ العمولة: alpha9',
      'لجنة العمولة معروفة؛ [محذوف]'],
    ['mark on wall shown9; markOn: alpha9',
      'mark on wall shown9; [محذوف]'],
    ['bottom line page shown9; bottomLine: alpha9',
      'bottom line page shown9; [محذوف]'],
    ['school income shown9; income: alpha9',
      'school income shown9; [محذوف]'],
    ['كسب المباراة معروف؛ الكسب: alpha9',
      'كسب المباراة معروف؛ [محذوف]'],
    ['surplus stock count shown9; profit: alpha9',
      'surplus stock count shown9; [محذوف]']
  ];
  for (const [input, expected] of tails) {
    assert.equal(redact(input), expected,
      'ذيل: ' + JSON.stringify(input) + ' => ' + redact(input));
  }
});

await test('سرّي ما زال يُقطع جذريًا بكل الفواصل', () => {
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const sep of [': ', '=', ' | ', '; ', ' ', '\t', '\n']) {
    for (const label of ['surplus', 'bottomLine', 'markOn',
      'commissionRate', 'income', 'العمولة', 'الدخل']) {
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

const SURFACE_SECRETS = ['secInnCust9', 'secInnProd9', 'secInnInv9',
  'secInnSet9', 'secInnAudit9', 'secInnRep9', 'secInnKey9',
  'secInnKey2', 'secInnKey3', 'secInnKey4'];
const SURFACE_TAILS = ['tailInnCust9', 'tailInnProd9', 'tailInnInv9',
  'tailInnSet9', 'tailInnAudit9', 'tailInnRep9'];
const SURFACE_INNOCENT = ['surplus inventory shown9',
  'لجنة العمولة معروفة', 'mark on wall shown9',
  'bottom line page shown9', 'school income shown9',
  'كسب المباراة معروف'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'surplus inventory shown9; surplus: secInnCust9'
    + ' | name: tailInnCust9';
  p.customers[0].surplus = 'secInnKey9';
  p.customers[0].bottomLine = 'secInnKey2';
  p.customers[0].markOn = 'secInnKey3';
  p.customers[0]['العمولة'] = 'secInnKey4';
  p.products[0].company = 'لجنة العمولة معروفة; commissionRate: secInnProd9'
    + ' | name: tailInnProd9';
  p.invoices[0].notes = 'mark on wall shown9; العمولة: secInnInv9'
    + ' | name: tailInnInv9';
  p.settings.address = 'bottom line page shown9؛ الدخل: secInnSet9'
    + '؛ name: tailInnSet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'school income shown9; bottomLine: secInnAudit9'
      + ' | name: tailInnAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'كسب المباراة معروف; markOn: secInnRep9'
      + ' | name: tailInnRep9',
    region: '',
    notes: 'surplus items shown9; دخل المدرسة معروف',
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
    assert.ok(raw.includes('surplus items shown9'),
      label + ' منقّح ابتلع surplus items البريئة');
    assert.ok(raw.includes('دخل المدرسة معروف'),
      label + ' منقّح ابتلع دخل المدرسة البريء');
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة بعمود سرّي وتفضيلات بلا سرّ/ذيل', async () => {
  const live = db.liveDatabase();
  try {
    live.exec('ALTER TABLE customers ADD COLUMN "surplus" TEXT'
      + " DEFAULT 'secInnCol9'");
    live.exec('UPDATE customers SET "surplus" = \'secInnCol9\'');
    live.exec('CREATE INDEX "idx_markOn" ON customers("surplus")');
  } catch { /* أعمدة موجودة من تشغيل سابق داخل نفس العملية */ }
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['mark on calendar shown9; markOn: secInnCat9'
          + ' | name: tailInnCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\surplus items shown9\\income: secInnPath9'
          + ' | name: tailInnPath9',
        lastError: 'لجنة العمولة معروفة؛ الفائض: secInnErr9'
          + '؛ name: tailInnErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secInnCat9', 'tailInnCat9', 'secInnPath9', 'tailInnPath9',
      'secInnErr9', 'tailInnErr9'],
    ['mark on calendar shown9', 'surplus items shown9',
      'لجنة العمولة معروفة']);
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
  assert.ok(!schema.includes('secInnCol9'),
    'لقطة سرّبت افتراضي عمود سرّي: ' + schema);
  assert.ok(!schema.includes('"surplus"') && !schema.includes('idx_markOn'),
    'لقطة أبقت عمود/فهرس سرّي: ' + schema);
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('secInnCust9'),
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
  assert.ok(sanWeb.includes('surplus items shown9'),
    'منقّح الواجهة ابتلع surplus items البريئة');
  assert.ok(sanWeb.includes('دخل المدرسة معروف'),
    'منقّح الواجهة ابتلع دخل المدرسة البريء');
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
