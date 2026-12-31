/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * سياسة النص الحر الجذرية في منقّح Agri PC، المرآتان
 * (electron/db.cjs + src/db/storage.ts) وكل الأسطح:
 *  - أول عنوان سرّي يُكتشف في الحقل يقطع الحقل كله من عنده لنهايته،
 *    ولا ينجو إلا البادئة البريئة قبله حرفيًا. لا محلّل حفظ ذيل:
 *    قيمة بعد = أو | أو ; أو ؛ أو فاصلة أو سطر أو مسافة أو تاب أو
 *    NBSP أو قوس أو اقتباس لا تنجو، ولا حقل بريء بعد العنوان ينجو.
 *  - لقطة أرشيف .agpbackup المنقّحة بلا ترشيح أولي بالفاصل/الكلمة:
 *    عنوان بفاصل | أو ; أو مسافة أو قوس أو جذر عربي (رمز/سر/مفتاح)
 *    في أي عمود نصي معروف يُحجب، ولا يُفلت من اللقطة أصلًا.
 *  - الملاحظة العادية بلا عنوان سرّي تنجو حرفيًا (عربي/إنجليزي،
 *    low-cost/seed variety/author name/secretary/سرعة/أسرة).
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح نصي/متدفق/
 * أرشيف/واجهة بلا سرّ ولا ذيل والبادئة البريئة باقية، وإعادة
 * استيراد المنقّح بالرصيد نفسه.
 * ضوابط سلبية: محلّل ذيل قديم (يقف عند ; أو | أو حقل مسمّى) يسرّب
 * ما بعد الفاصل، ومرشّح لقطة قديم (: و= وكلمات قليلة) يُفلت
 * عناوين | و; والمسافة والقوس والجذر العربي — فيثبت أن الحارس
 * يمسك العيبين لا أنه أخضر بالصدفة.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-free-text-root' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;
const NB = '\u00A0';

await test('ضوابط سلبية: محلّل الذيل ومرشّح اللقطة القديمين يسرّبان', () => {
  // محلّل ذيل قديم بمنطقه: يحجب قيمة العنوان حتى ; أو | أو حقل مسمّى
  // ثم يحفظ الباقي — فينجو ما بعد الفاصل ولو كان قيمة سرّية ثانية.
  const oldTail = (t) => t.replace(
    /(cost|profit|pwd)(\s*[:=|;]\s*|\s+)([^;|]*?)(?=;|\||\s+name:|$)/gi,
    '$1$2[محذوف]');
  for (const leak of ['cost=alpha9; beta9', 'cost|alpha9|beta9',
    'cost;alpha9;beta9', 'cost alpha9 name: beta9']) {
    assert.ok(oldTail(leak).includes('beta9'),
      'محلّل الذيل القديم لم يسرّب: ' + leak + ' => ' + oldTail(leak));
    assert.ok(!redact(leak).includes('alpha9')
      && !redact(leak).includes('beta9'),
      'الجديد سرّب ذيلًا: ' + leak + ' => ' + redact(leak));
  }
  // مرشّح لقطة قديم بمنطقه: : أو = أو كلمات إنجليزية/عربية قليلة
  const oldFilter = (s) => s.includes(':') || s.includes('=')
    || /password|secret|token|cost|profit|bearer|credential/i.test(s)
    || ['الربح', 'التكلفة', 'كلمة', 'كود', 'توكن', 'بصمة', 'سعر الشراء']
      .some((w) => s.includes(w));
  for (const leak of ['pwd|alpha9|beta9', 'رمز؛alpha9؛beta9',
    'pwd alpha9 beta9', '[pwd] alpha9 beta9', 'سر alpha9 beta9',
    'مفتاح alpha9 beta9', 'api|key|alpha9']) {
    assert.equal(oldFilter(leak), false,
      'مرشّح اللقطة القديم أمسك: ' + leak + ' — الضابط لا يثبت العيب');
    assert.ok(!redact(leak).includes('alpha9')
      && !redact(leak).includes('beta9'),
      'الجديد سرّب: ' + leak + ' => ' + redact(leak));
  }
});

await test('قطع من العنوان لنهاية الحقل بكل فاصل، والبادئة وحدها تنجو', () => {
  const labels = ['cost', 'profit', 'pwd', 'password', 'unitCost',
    'cost123', 'api key', 'license code', 'purchase price',
    'رمز', 'كلمة السر', 'سعر الشراء', 'الربح', 'بيانات الدخول'];
  const seps = [': ', '=', ' = ', '|', ' | ', ';', '; ', '؛ ', ', ',
    '، ', ' ', '\t', NB, '\n', ' - '];
  let n = 0;
  for (const label of labels) {
    for (const sep of seps) {
      const input = 'name: innPrefix9; ' + label + sep
        + 'alpha9 beta9; name: tailName9 | quantity: 5';
      const out = redact(input);
      assert.equal(out, 'name: innPrefix9; [محذوف]',
        'قطع غير جذري: ' + JSON.stringify(input) + ' => ' + out);
      n++;
    }
  }
  assert.equal(n, labels.length * seps.length);
  for (const [input, expected] of [
    ['cost=alpha9; name: Ahmed9', '[محذوف]'],
    ['cost|alpha9|name: Ahmed9', '[محذوف]'],
    ['cost;alpha9;name: Ahmed9', '[محذوف]'],
    ['[cost] alpha9 [name]: Ahmed9', '[محذوف]'],
    ['"pwd": "alpha9", "name": "Ahmed9"', '[محذوف]'],
    ['{"العميل": "أحمد", "رمز الدخول": "AB12"}',
      '{"العميل": "أحمد", [محذوف]'],
    ['low-cost item9 | profit: alpha9', 'low-cost item9 | [محذوف]'],
    ['seed variety wheat9, cost alpha9', 'seed variety wheat9, [محذوف]'],
    ['العميل: أحمد؛ الربح=alpha9؛ الكمية: 5', 'العميل: أحمد؛ [محذوف]'],
    ['cost: name: Ahmed9', '[محذوف]'],
    ['api|key|alpha9', '[محذوف]'],
    ['license;code;alpha9', '[محذوف]'],
    ['كلمة|السر|alpha9', '[محذوف]'],
    ['settings_password=alpha9; name: Ahmed9', '[محذوف]'],
    ['api     key: alpha9', '[محذوف]'],
    ['author name token: alpha9', 'author name [محذوف]'],
    ['seed variety code: alpha9', '[محذوف]'],
    ['seed variety token: alpha9', 'seed variety [محذوف]'],
    ['manual_unit_cost alpha9', '[محذوف]']
  ]) {
    assert.equal(redact(input), expected,
      'قطع: ' + JSON.stringify(input) + ' => ' + redact(input));
  }
});

await test('ملاحظات عادية بريئة تنجو حرفيًا', () => {
  for (const s of [
    'delivered to customer on Monday, quantity 5, price 150, total 300',
    'low-cost item, cost-effective solution, seed variety wheat',
    'author name: Ahmed, secretary name: Sara, public key shown',
    'costume party, profitable season, nonprofit, costly shipping',
    'name: Ahmed; quantity: 5 | seedVariety: wheat9',
    'تم التسليم للعميل يوم الاثنين، الكمية ٥ عبوات',
    'سرعة التسليم عالية وأسرة العميل راضية، كسر بسيط في العبوة',
    'ملاحظة: التسليم بعد الظهر عند المخزن؛ الصنف سماد يوريا',
    'seedVariety: قمح بلدي | pinLocation: عند البوابة',
    'xpwd: keep9', 'cost123abc: keep9', 'mycost123: keep9',
    'map pin: keep9', 'seed quantity: 5', 'pin latitude: 30',
    'barcode: keep9', 'product code: keep9', 'activation status: keep9'
  ]) {
    assert.equal(redact(s), s, 'تغيّرت ملاحظة بريئة: ' + s
      + ' => ' + redact(s));
  }
});

const SECRET_VALUES = ['secRootEquals9', 'secRootPipe9', 'secRootSemi9',
  'secRootSpace9', 'secRootBracket9', 'secRootArabic9', 'secRootAudit9',
  'secRootSettings9',
  'secRootPath9', 'secRootError9', 'secRootCategory9'];
const TAIL_VALUES = ['tailRootEquals9', 'tailRootPipe9', 'tailRootSemi9',
  'tailRootSpace9', 'tailRootBracket9', 'tailRootArabic9',
  'tailRootAudit9', 'tailRootSettings9',
   'tailRootPath9', 'tailRootError9',
  'tailRootCategory9'];
const INNOCENT_VALUES = ['innRootName9', 'innRootWheat9', 'innRootAudit9',
  'innRootSettings9', 'innRootProduct9', 'innRootInvoice9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = [
    'name: innRootName9', 'seed variety innRootWheat9',
    'cost=secRootEquals9; name: tailRootEquals9',
    'profit|secRootPipe9|name|tailRootPipe9',
    'pwd;secRootSemi9;name: tailRootSemi9',
    'رمز secRootArabic9 العميل tailRootArabic9'
  ].join(' | ');
  p.products[0].company = 'innRootProduct9 [pwd] secRootBracket9'
    + ' [name] tailRootBracket9';
  p.invoices[0].notes = 'innRootInvoice9 pwd secRootSpace9'
    + ' name tailRootSpace9';
  p.settings.address = 'innRootSettings9؛ مفتاح؛secRootSettings9'
    + '؛name: tailRootSettings9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innRootAudit9 api|key|secRootAudit9|name|tailRootAudit9' }];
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
  .filter((v) => !/Path9|Error9|Category9/.test(v));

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
    for (const v of [...SURFACE_SECRETS, ...INNOCENT_VALUES]) {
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
    assertSurfaces(raw, label + ' منقّح', SURFACE_SECRETS, INNOCENT_VALUES);
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة بلا مرشّح أولي وتفضيلات بلا سرّ/ذيل', async () => {
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['innRootCategory9 | رمز؛secRootCategory9'
          + '؛tailRootCategory9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\innRootPath9\\pwd|secRootPath9|tailRootPath9',
        lastError: 'innRootError9 سر secRootError9 tailRootError9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف المنقّح: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  for (const v of ['secRootPath9', 'tailRootPath9', 'secRootError9',
    'tailRootError9', 'secRootCategory9', 'tailRootCategory9']) {
    assert.ok(!textEntries.includes(v), 'أرشيف سرّب تفضيلة: ' + v);
  }
  for (const v of ['innRootPath9', 'innRootError9', 'innRootCategory9']) {
    assert.ok(textEntries.includes(v), 'أرشيف أسقط بادئة تفضيلة: ' + v);
  }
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
  assertSurfaces(cols, 'لقطة أرشيف', SURFACE_SECRETS, INNOCENT_VALUES);
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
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
  for (const v of [...SURFACE_SECRETS, ...INNOCENT_VALUES]) {
    assert.ok(fullWeb.includes(v), 'كامل الواجهة فقد حرفيًا: ' + v);
  }
  assertSurfaces(storage.exportToJSON('sanitized'), 'منقّح الواجهة',
    SURFACE_SECRETS, INNOCENT_VALUES);
});

await test('إعادة استيراد المنقّح: رصيد ٢٠٠ ولا سرّ/ذيل يرجع', () => {
  const res = db.importJsonFromFile(path.join(work, 'san.json'), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const data = db.loadAllData();
  assert.equal(numbers(data).custBal, 200);
  assertSurfaces(JSON.stringify(data), 'إعادة استيراد',
    SURFACE_SECRETS, INNOCENT_VALUES);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
