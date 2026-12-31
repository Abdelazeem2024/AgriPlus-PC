/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * تسريب fieldAhead في منقّح Agri PC، في المرآتين
 * (electron/db.cjs + src/db/storage.ts) وكل الأسطح:
 *  - سياسة جذرية: cost/profit/pwd + قيمة alpha + حقل تالٍ بمسافة/
 *    تاب/قوس/اقتباس: يُقطع الحقل من العنوان لنهايته فلا alpha ولا
 *    ذيل ينجو، والبادئة البريئة قبل العنوان وحدها تنجو. القديم كان
 *    يقرأ «alpha name:» عنوانًا فيظن القيمة فارغة ويترك alpha.
 *  - عناوين بلاحقة أرقام cost123/profit2024/pwd123 (ومركّباتها
 *    unitCost123/totalProfit2024/userPwd123) سرّية بكل فاصل
 *    (: / مسافة / تاب / قوس)، وcost123abc/mycost123/costume123 بريئة.
 *  - عنوان سرّي ولو قيمته فارغة أو وصفه طويل (cost: name: /
 *    cost total: / net profit after expenses:) يقطع من عنده،
 *    والملاحظة البريئة بلا عنوان سرّي تنجو حرفيًا.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي نصيًا ومتدفقًا،
 * والمنقّح نصي/متدفق/أرشيف .agpbackup/واجهة بلا سرّ والبريء باقٍ،
 * وإعادة استيراد المنقّح بالرصيد نفسه وبلا سرّ راجع.
 * ضوابط سلبية: fieldAhead القديم يبتلع alpha في عنوان الحقل،
 * ومصنّف الرمز الكامل القديم يُبرّئ cost123، وفاصل القديم (: فقط)
 * يفوّت [cost] alpha وcost\talpha — فيثبت أن الحارس يمسك العيب.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'fieldahead-alpha' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

await test('ضوابط سلبية: fieldAhead القديم والرقم والقوس/التاب يسرّبون', () => {
  // fieldAhead القديم حرفيًا: أي عنوان متعدد الكلمات + : حقل تالٍ،
  // فـ«alpha name:» حقل واحد وقيمة cost فارغة فتنجو alpha.
  const oldFieldAhead = (rest) => {
    const mm = /^\s*["'«“]?([A-Za-z\u0621-\u064A\u066E-\u06D3][^:：=|؛;،,\n]{0,60}?)["'»”]?\s*[:：=]/.exec(rest);
    return !!(mm && !/^(https?|ftp)$/i.test(mm[1].trim()));
  };
  assert.equal(oldFieldAhead('alpha name: Ahmed9'), true,
    'القديم لم يقرأ alpha name عنوانًا — الضابط لا يثبت العيب');
  assert.equal(redact('cost: alpha name: Ahmed9'), '[محذوف]');
  assert.equal(redact('name: Ahmed9 cost: alpha quantity: 5'),
    'name: Ahmed9 [محذوف]');
  // مصنّف الرمز الكامل القديم بلا تجريد لاحقة الأرقام
  const oldSecretToken = (w) => ['cost', 'costs', 'profit', 'profits', 'pwd']
    .includes(w);
  for (const label of ['cost123', 'profit2024', 'pwd123']) {
    assert.equal(oldSecretToken(label), false,
      'القديم لم يُبرّئ ' + label + ' — الضابط لا يثبت العيب');
    assert.ok(!redact(label + ': sec9').includes('sec9'),
      'الجديد سرّب ' + label);
  }
  // فاصل القديم (: أو =) يفوّت القوس والتاب والمسافة
  const oldHead = /(cost|profit|pwd)\s*[:：=]\s*(\S+)/i;
  for (const leak of ['[cost] alpha9', 'cost\talpha9', 'cost alpha9',
    '[pwd123] alpha9', 'profit2024 alpha9']) {
    assert.ok(!oldHead.test(leak) || oldHead.exec(leak)[2] !== 'alpha9',
      'القديم أمسك ' + JSON.stringify(leak) + ' — الضابط لا يثبت العيب');
    assert.ok(!redact(leak).includes('alpha9'),
      'الجديد سرّب ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
});

await test('alpha + ذيل بمسافة/تاب/قوس: قطع من العنوان', () => {
  const cases = [
    ['cost: alpha9 name: Ahmed9', 'Ahmed9'],
    ['profit: alpha9 quantity: 5', 'quantity: 5'],
    ['pwd: alpha9 seedVariety: wheat9', 'wheat9'],
    ['cost alpha9 name: Ahmed9', 'Ahmed9'],
    ['profit alpha9 customer name: Ahmed9', 'Ahmed9'],
    ['pwd alpha9 name Ahmed9', 'name Ahmed9'],
    ['cost\talpha9\tname:\tAhmed9', 'Ahmed9'],
    ['cost: alpha9\tname Ahmed9', 'name Ahmed9'],
    ['[cost] alpha9 [name]: Ahmed9', '[name]: Ahmed9'],
    ['(profit) alpha9 (quantity): 5', '(quantity): 5'],
    ['{pwd} alpha9 {name}: Ahmed9', '{name}: Ahmed9'],
    ['[cost]: alpha9 "name": Ahmed9', '"name": Ahmed9'],
    ['cost: alpha9 [customer name]: Ahmed9', '[customer name]: Ahmed9'],
    ['cost: alpha9, [name]: Ahmed9', '[name]: Ahmed9'],
    ['cost: alpha9; [name] Ahmed9', '[name] Ahmed9'],
    ['cost: alpha9\n[name]: Ahmed9', '[name]: Ahmed9'],
    ['cost: alpha9 seed variety: wheat9', 'seed variety: wheat9'],
    ['cost: alpha9 العميل: أحمد9', 'العميل: أحمد9'],
    ['cost: alpha9 اسم العميل: أحمد9', 'اسم العميل: أحمد9'],
    ['note cost alpha9 name: Ahmed9', 'Ahmed9'],
    ['transport cost alpha9 name: Ahmed9', 'Ahmed9'],
    ['ملاحظة الربح alpha9 العميل: أحمد9', 'أحمد9'],
    ['cost: "alpha9 beta9" name: Ahmed9', 'Ahmed9'],
    ['cost: [alpha9] name: Ahmed9', 'Ahmed9'],
    ['[ cost ]: alpha9 name: Ahmed9', 'Ahmed9'],
    ['[ cost ] alpha9 [ name ]: Ahmed9', '[ name ]: Ahmed9'],
    ['( profit2024 ) alpha9 quantity: 5', 'quantity: 5'],
    ['{ pwd123 }\talpha9 name: Ahmed9', 'Ahmed9'],
    ['password: alpha9 name: Ahmed9', 'Ahmed9'],
    ['رمز: alpha9 العميل: أحمد9', 'أحمد9']
  ];
  for (const [input, innocent] of cases) {
    const out = redact(input);
    assert.ok(!out.includes('alpha9') && !out.includes('beta9'),
      'سرّب alpha: ' + JSON.stringify(input) + ' => ' + out);
    assert.ok(!out.includes(innocent),
      'ذيل بعد العنوان نجا: ' + JSON.stringify(input) + ' => ' + out);
  }
});

await test('لاحقة أرقام cost123/profit2024/pwd123 بكل فاصل وقوس وتاب', () => {
  for (const label of ['cost123', 'profit2024', 'pwd123', 'costs123',
    'profits2024', 'unitCost123', 'totalProfit2024', 'userPwd123',
    'COST123', 'Profit2024', 'PWD123']) {
    for (const form of [label + ': sec9 name: Ahmed9',
      label + ' sec9 name: Ahmed9',
      label + '\tsec9\tname:\tAhmed9',
      '[' + label + '] sec9 [name]: Ahmed9',
      '(' + label + '): sec9 quantity: 5',
      '{' + label + '}\tsec9 quantity: 5',
      label + ' 500 name: Ahmed9']) {
      const out = redact(form);
      assert.ok(!out.includes('sec9') && !out.includes('500'),
        'سرّب ' + JSON.stringify(form) + ' => ' + out);
      assert.ok(!out.includes('Ahmed9') && !out.includes('quantity: 5'),
        'ذيل بعد العنوان نجا ' + JSON.stringify(form) + ' => ' + out);
    }
  }
});

await test('بريء حرفيًا وعنوان فارغ/وصف يقطع', () => {
  for (const s of ['costume123: keep9', 'profitable2024: keep9',
    '[costume] keep9', 'costume\tkeep9', 'cost123abc: keep9',
    'mycost123: keep9', 'costume alpha9', 'xpwd alpha9',
    'seed variety wheat9', 'pin location alpha9', 'public key alpha9',
    'author name Ahmed9', 'secretary name Mona9',
    'low-cost: item9', 'cost-effective: item9', 'low cost alpha9',
    'name Ahmed9', 'quantity 5', '[name] Ahmed9',
    'customer name Ahmed9', 'seedVariety\twheat9', '[ name ] Ahmed9',
    '[ customer name ] Ahmed9', 'سرعة التسليم: عالية']) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + JSON.stringify(s)
      + ' => ' + redact(s));
  }
  // وصف العنوان: القيمة بعد : تُحجب والوصف لا يُقرأ قيمة
  for (const s of ['cost total: 500', 'cost of goods: 500',
    'net profit after expenses: 500', 'صافي الربح بعد المصروفات: 500',
    'transport cost total: 500']) {
    assert.ok(!redact(s).includes('500'), 'وصف سرّب: ' + s
      + ' => ' + redact(s));
  }
  assert.equal(
    redact('{"رمز الدخول": "AB12 CD34", "العميل": "أحمد"}'), '[محذوف]');
  assert.equal(
    redact('{"العميل": "أحمد", "رمز الدخول": "AB12 CD34"}'),
    '{"العميل": "أحمد", [محذوف]');
  assert.equal(db.isSecretNamedKey('pwd'), true);
  assert.equal(db.isSecretNamedKey('xpwd'), true);
});

const SECRET_VALUES = ['secFieldCost9', 'secFieldProfit9', 'secDigitPwd9',
  'secDigitCost9', 'secDigitProfit9', 'secBracket9', 'secDigitColon9',
  'secAudit9', 'secSettings9', 'secProduct9', 'secInvoice9', 'secPath9'];
const INNOCENT_VALUES = ['innName9', 'innBracketName9', 'innCustomer9',
  'innWheat9', 'innArabic9', 'AhmedInn9', 'innCostume9', 'innGrain9',
  'innAudit9', 'innSettings9', 'innInvoice9', 'innProduct9'];
const TAIL_VALUES = ['tailName9', 'tailInvoice9', 'tailSettings9',
  'tailAudit9', 'tailProduct9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = [
    'name: innName9', '[name]: innBracketName9',
    'customer name: innCustomer9', 'seedVariety: innWheat9',
    'العميل: innArabic9', 'name AhmedInn9', 'costume123: innCostume9',
    'seed variety: innGrain9',
    'cost: secFieldCost9 name: tailName9',
    'profit secFieldProfit9 quantity: 5',
    'pwd123\tsecDigitPwd9 [name]: tailName9',
    '[cost123] secDigitCost9 customer name: tailName9',
    '(profit2024) secDigitProfit9 seedVariety: tailName9',
    '{pwd} secBracket9 العميل: tailName9',
    'cost123: secDigitColon9 name tailName9'
  ].join(' | ');
  p.products[0].company = 'innProduct9 profit2024 secProduct9 quantity: 7'
    + ' name: tailProduct9';
  p.invoices[0].notes = 'innInvoice9 [pwd123]\tsecInvoice9'
    + ' [customer name]: tailInvoice9';
  p.settings.address = 'innSettings9 pwd: secSettings9 name: tailSettings9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innAudit9 note cost secAudit9 name: tailAudit9' }];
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
  for (const v of secrets) {
    assert.ok(!raw.includes(v), label + ' سرّب: ' + v);
  }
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
    for (const v of [...SECRET_VALUES.filter((v) => v !== 'secPath9'),
      ...INNOCENT_VALUES, ...TAIL_VALUES]) {
      assert.ok(raw.includes(v), label + ' فقد حرفيًا: ' + v);
    }
  }
});

await test('منقّح نصي/متدفق: لا سرّ والبريء باقٍ والأرقام ثابتة', () => {
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success,
    true);
  for (const [label, raw] of [['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', fs.readFileSync(sanFile, 'utf8')]]) {
    assertSurfaces(raw, label + ' منقّح',
      [...SECRET_VALUES.filter((v) => v !== 'secPath9'), ...TAIL_VALUES],
      INNOCENT_VALUES);
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة وتفضيلات بلا سرّ والبريء باقٍ والحية سليمة',
  async () => {
    const archPath = path.join(work, 'san.agpbackup');
    const arch = await backupArchive.createBackupArchive(
      { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
        userDataDir: userData, appVersion: '1.7.67' },
      { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
        uiPreferences: { darkMode: true },
        backupConfig: { enabled: true,
          backupPath: 'D:\\innPath9\\cost: secPath9 name: tailPath9' } });
    assert.ok(arch && arch.success !== false,
      'إنشاء الأرشيف المنقّح: ' + JSON.stringify(arch && arch.error));
    const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
    const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
    const textEntries = [...entries.entries()]
      .filter(([n]) => !n.endsWith('.db'))
      .map(([, d]) => d.toString('utf8')).join('\n');
    assert.ok(!textEntries.includes('secPath9')
      && !textEntries.includes('tailPath9')
      && textEntries.includes('innPath9'), 'أرشيف سرّب/أسقط بادئة backupPath');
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
      snap.prepare('SELECT details FROM audit_logs').get().details
    ].join('\n');
    snap.close();
    assertSurfaces(cols, 'لقطة أرشيف',
      [...SECRET_VALUES.filter((v) => v !== 'secPath9'), ...TAIL_VALUES],
      INNOCENT_VALUES);
    assert.deepEqual(numbers(db.loadAllData()),
      { custBal: 200, profit: 100 });
  });

await test('واجهة (مرآة storage.ts): كامل حرفي ومنقّح بلا سرّ والبريء باقٍ',
  async () => {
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
    for (const v of [...SECRET_VALUES.filter((v) => v !== 'secPath9'),
      ...INNOCENT_VALUES, ...TAIL_VALUES]) {
      assert.ok(fullWeb.includes(v), 'كامل الواجهة فقد حرفيًا: ' + v);
    }
    assertSurfaces(storage.exportToJSON('sanitized'), 'منقّح الواجهة',
      [...SECRET_VALUES.filter((v) => v !== 'secPath9'), ...TAIL_VALUES],
      INNOCENT_VALUES);
  });

await test('إعادة استيراد المنقّح: رصيد ٢٠٠ ولا سرّ يرجع والبريء باقٍ', () => {
  const res = db.importJsonFromFile(path.join(work, 'san.json'), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const data = db.loadAllData();
  assert.equal(numbers(data).custBal, 200);
  assertSurfaces(JSON.stringify(data), 'إعادة استيراد',
    [...SECRET_VALUES.filter((v) => v !== 'secPath9'), ...TAIL_VALUES],
      INNOCENT_VALUES);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
