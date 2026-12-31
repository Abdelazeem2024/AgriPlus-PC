/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * تطبيع جذري لعناوين النص الحر في منقّح Agri PC، المرآتان
 * (electron/db.cjs + src/db/storage.ts) وكل الأسطح:
 *  - أرقام عربية/مشرقية/كاملة العرض ملتصقة بالعنوان أولًا أو
 *    آخرًا أو داخلًا: التكلفة١٢٣/الرمز۱۲۳/١٢٣التكلفة/التكل١فة/
 *    cost١٢٣/2cost/٢cost/co١st — تُحكم كالعنوان النقي وتقطع
 *    الحقل من عندها لنهايته، والبادئة البريئة وحدها تنجو.
 *  - عنوان مقسّم/مموّه يُضمّ ويُحكم كعنوان واحد: pass word/
 *    pass-word/pass.word/ZWSP داخل العنوان/a.p.i key/a p i key/
 *    c o s t/التكل فة/كلم ة السر/كلمةـالسر، وdigit-insertion
 *    وleet (co2st/c0st/p455w0rd/api k3y) وحروف كاملة العرض.
 *  - المركّب البريء يُفحص قبل الضمّ فينجو حرفيًا: low cost/
 *    seed variety/pin location/public key/author name/
 *    secretary name/costume/profitable/pass through/product
 *    code/سرعة١٢٣/الأسرة١٢٣، ولا يبتلع الضمّ بادئة بريئة قبل
 *    a.p.i key أو pwd.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح نصي/
 * متدفق/أرشيف/واجهة بلا سرّ ولا ذيل والبادئة باقية، وإعادة
 * استيراد المنقّح بالرصيد نفسه.
 * ضوابط سلبية: حجب ما قبل التطبيع (عنوان نقي فقط، جذر عربي
 * بلا حذف أرقام، بلا ضمّ مقسّم) يسرّب كل صنف، وضمّ substring
 * ساذج يبتلع البادئة البريئة والمركّب البريء — فيثبت أن
 * الحارس يمسك العيبين لا أنه أخضر بالصدفة.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-obfuscated-label' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;
const ZW = '\u200B';

const SECRET_LABELS = [
  // أرقام عربية/مشرقية/كاملة العرض ملتصقة بعنوان عربي
  'التكلفة١٢٣', 'التكلفه١٢٣', 'كود١٢٣', 'الرمز١٢٣', 'الربح١٢٣',
  'مفتاح١٢٣', 'أرباح١٢٣', 'تكاليف١٢٣', 'رموز١٢٣', 'أسرار١٢٣',
  'للدخول١٢٣', 'بالرمز١٢٣', 'التكلفة۱۲۳', 'التكلفة１２３',
  '١٢٣التكلفة', '123التكلفة', 'التكل١فة', 'رم١ز', 'كو٢د',
  'كلمة السر١٢٣', 'سعر الشراء١٢٣', 'كلمةـالسر', 'سعر١الشراء',
  'كلمة١السر', 'رمز١الدخول', 'كودالتفعيل', 'صافيالربح',
  // أرقام ملتصقة بعنوان لاتيني / digit-insertion / leet
  'cost١٢٣', 'password١٢٣', 'apiKey١٢٣', 'unitCost١٢٣',
  '2cost', '٢cost', '123password', '2token', '2profit', '2pwd',
  'co2st', 'pass2word', 'api2key', 'unit2cost', 'total2profit',
  'user2pwd', 'c0st', 'p455w0rd', 's3cr3t', 'pr0fit',
  'ｃｏｓｔ', 'ｐａｓｓｗｏｒｄ',
  // عنوان مقسّم/مموّه
  'pass word', 'pass-word', 'pass_word', 'pass.word', 'pass/word',
  'pass|word', 'pass phrase', 'a.p.i key', 'a p i key',
  'a-p-i-key', 'a.p.i. key', 'api k e y', 'api k3y',
  'c o s t', 'p a s s w o r d', 'p.a.s.s.w.o.r.d', 't o k e n',
  's e c r e t', 'pass' + ZW + 'word', 'passw' + ZW + 'ord',
  'pa' + ZW + 'ssword', 'api' + ZW + 'key', 'co' + ZW + 'st',
  'التكل' + ZW + 'فة', 'التكل فة', 'كلم ة السر', 'co١st',
  'pass١word', 'api١key', 'pass..........word', 'api          key',
  '2 fa', '٢ factor', 'enc' + ZW + '1', 'scr ypt',
  'p@ssword', 'pa$$word', 'p\u0430ssword',
  'v e r i f i c a t i o n code', 'l i c e n s e key'
];
const INNOCENT = [
  'low cost item9', 'low-cost123: item9', 'seed variety wheat9',
  'seedVariety: wheat9', 'seedVariety123: wheat9',
  'pinLocation123: gate9', 'pin location gate9',
  'author name Ahmed9', 'secretary name Sara9',
  'costume party9', 'profitable season9', 'nonprofit org9',
  'cost-effective item9', 'public key shown9', 'public k3y shown9',
  'a b c note9', 'pass through gate9', 'word count 5',
  'api documentation page9', 'key location gate9',
  'product code 123', 'product c0de 123', 'barcode keep9',
  'activation status active9', '2 items keep9', 'item2cost keep9',
  'mycost123 keep9', 'cost123abc keep9', 'xpwd keep9',
  'pwdx keep9', 'auth0r name Ahmed9', '5ecretary name Sara9',
  'c05tume party9', 'low2cost item9', 'seed2variety wheat9',
  'map pin gate9', 'seed quantity 5', 'pin latitude 30',
  'سرعة١٢٣ عالية', 'الأسرة١٢٣ كبيرة', 'كسر١٢٣ بسيط',
  'سرعة التسليم عالية', 'الكمية ٥ عبوات', 'التسليم١٢٣ الخميس',
  'name: Ahmed9; quantity: 5'
];

await test('ضوابط سلبية: قبل التطبيع يسرّب كل صنف، والساذج يبتلع البريء', () => {
  // حجب ما قبل التطبيع بمنطقه: عنوان لاتيني نقي معروف فقط،
  // وجذر عربي بلا حذف أرقام ملتصقة، وبلا ضمّ عنوان مقسّم.
  const oldRedact = (t) => t.replace(
    /(password|api key|cost|profit|pwd|token|secret|التكلفة|الرمز|كلمة السر)\s*[:：]\s*([^\s|،؛]+)/gi,
    '$1: [محذوف]');
  for (const leak of ['التكلفة١٢٣: alpha9 beta9', '2cost: alpha9 beta9',
    'pass word: alpha9 beta9', 'pass' + ZW + 'word: alpha9 beta9',
    'a.p.i key: alpha9 beta9', 'co١st: alpha9 beta9']) {
    assert.ok(oldRedact(leak).includes('alpha9')
      || oldRedact(leak).includes('beta9'),
      'القديم لم يسرّب: ' + JSON.stringify(leak));
    assert.ok(!redact(leak).includes('alpha9')
      && !redact(leak).includes('beta9'),
      'الجديد سرّب: ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
  // ضمّ substring ساذج: يقطع من أول كلمة لو الضمّ يحوي عنوانًا،
  // فيبتلع البادئة البريئة قبل a.p.i key والمركّب البريء نفسه.
  const naiveJoin = (t) => {
    const joined = t.toLowerCase().replace(/[^a-z]/g, '');
    return /apikey|password|seedvariety|lowcost/.test(joined)
      && /apikey|password/.test(joined) ? '[محذوف]' : t;
  };
  assert.equal(naiveJoin('innPrefix9; a.p.i key: alpha9'), '[محذوف]',
    'الساذج لم يبتلع البادئة — الضابط لا يثبت العيب');
  assert.equal(redact('innPrefix9; a.p.i key: alpha9'),
    'innPrefix9; [محذوف]');
  assert.equal(redact('innPrefix9; pwd: alpha9'), 'innPrefix9; [محذوف]');
});

await test('مصفوفة عناوين مموّهة × بادئة وذيل: قطع جذري والبادئة تنجو', () => {
  let n = 0;
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
    n++;
  }
  assert.equal(n, SECRET_LABELS.length);
  for (const sep of [': ', '=', ' | ', '; ', ', ', ' ', '\t', '\n']) {
    for (const label of ['التكلفة١٢٣', '2cost', 'pass word',
      'a.p.i key', 'pass' + ZW + 'word']) {
      const out = redact('innPrefix9; ' + label + sep
        + 'alpha9 beta9; name: tail9');
      assert.equal(out, 'innPrefix9; [محذوف]',
        'فاصل سرّب: ' + JSON.stringify(label + sep) + ' => ' + out);
    }
  }
});

await test('بريء حرفيًا: مركّب وشبيه وملاحظة عادية بأرقام عربية', () => {
  for (const s of INNOCENT) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + JSON.stringify(s)
      + ' => ' + redact(s));
  }
  // ذيل سرّي بعد مركّب بريء يُقطع من عنده والمركّب ينجو
  assert.equal(redact('seed variety wheat9; pass word: alpha9'),
    'seed variety wheat9; [محذوف]');
  assert.equal(redact('low cost item9; التكلفة١٢٣ alpha9'),
    'low cost item9; [محذوف]');
  assert.equal(redact('author name Ahmed9; a.p.i key alpha9'),
    'author name Ahmed9; [محذوف]');
  // مصنّف أسماء الحقول لم يتغيّر
  assert.equal(db.isSecretNamedKey('pwd'), true);
  assert.equal(db.isSecretNamedKey('xpwd'), true);
  assert.equal(db.isSecretNamedKey('seedVariety'), false);
});

const SECRET_VALUES = ['secObfCust9', 'secObfProd9', 'secObfInv9',
  'secObfSet9', 'secObfAudit9', 'secObfRep9', 'secObfCat9',
  'secObfPath9', 'secObfErr9'];
const TAIL_VALUES = ['tailObfCust9', 'tailObfProd9', 'tailObfInv9',
  'tailObfSet9', 'tailObfAudit9', 'tailObfRep9', 'tailObfCat9',
  'tailObfPath9', 'tailObfErr9'];
const INNOCENT_VALUES = ['innObfCust9', 'innObfProd9', 'innObfInv9',
  'innObfSet9', 'innObfAudit9', 'innObfRep9', 'innObfCat9',
  'innObfPath9', 'innObfErr9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'innObfCust9; التكلفة١٢٣: secObfCust9'
    + ' | name: tailObfCust9';
  p.products[0].company = 'innObfProd9; pass word: secObfProd9'
    + ' | name: tailObfProd9';
  p.invoices[0].notes = 'innObfInv9; a.p.i key: secObfInv9'
    + ' | name: tailObfInv9';
  p.settings.address = 'innObfSet9؛ 2cost: secObfSet9'
    + '؛ name: tailObfSet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innObfAudit9; pass' + ZW + 'word: secObfAudit9'
      + ' | name: tailObfAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'innObfRep9; co١st: secObfRep9 | name: tailObfRep9',
    region: '', notes: 'seed variety wheat9',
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
const SURFACE_SECRETS = [...SECRET_VALUES, ...TAIL_VALUES]
  .filter((v) => !/Cat9|Path9|Err9/.test(v));
const SURFACE_INNOCENT = INNOCENT_VALUES
  .filter((v) => !/Cat9|Path9|Err9/.test(v));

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

await test('منقّح نصي/متدفق: لا سرّ ولا ذيل والبادئة باقية', () => {
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success,
    true);
  for (const [label, raw] of [['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', fs.readFileSync(sanFile, 'utf8')]]) {
    assertSurfaces(raw, label + ' منقّح', SURFACE_SECRETS, SURFACE_INNOCENT);
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة وتفضيلات بلا مموّه/ذيل والحية سليمة', async () => {
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['innObfCat9; pass word: secObfCat9'
          + ' | name: tailObfCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\innObfPath9\\a.p.i key: secObfPath9'
          + ' | name: tailObfPath9',
        lastError: 'innObfErr9؛ التكلفة١٢٣: secObfErr9'
          + '؛ name: tailObfErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secObfCat9', 'tailObfCat9', 'secObfPath9', 'tailObfPath9',
      'secObfErr9', 'tailObfErr9'],
    ['innObfCat9', 'innObfPath9', 'innObfErr9']);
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
    snap.prepare('SELECT company FROM representatives').get().company
  ].join('\n');
  snap.close();
  assertSurfaces(cols, 'لقطة أرشيف', SURFACE_SECRETS, SURFACE_INNOCENT);
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('secObfCust9'),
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
  assertSurfaces(storage.exportToJSON('sanitized'), 'منقّح الواجهة',
    SURFACE_SECRETS, SURFACE_INNOCENT);
});

await test('إعادة استيراد المنقّح: رصيد ٢٠٠ ولا سرّ/ذيل يرجع', () => {
  const res = db.importJsonFromFile(path.join(work, 'san.json'), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const data = db.loadAllData();
  assert.equal(numbers(data).custBal, 200);
  assertSurfaces(JSON.stringify(data), 'إعادة استيراد',
    SURFACE_SECRETS, SURFACE_INNOCENT);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
