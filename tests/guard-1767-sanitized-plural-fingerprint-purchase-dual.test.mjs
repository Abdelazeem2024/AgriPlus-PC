/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * بقايا منقّح Agri PC، المرآتان (electron/db.cjs + src/db/storage.ts)
 * وكل الأسطح (مهيكل/نصي/متدفق/أرشيف+لقطة/واجهة/إعادة استيراد):
 *  - جمع إنجليزي: passwords/api keys مهيكلًا ونصًّا (وsigning keys
 *    بجمع العبارة يُردّ لمفرده)، والبريء public keys ينجو.
 *  - ملكية بصمة بسياق عنوان فقط: بصمته:/بصمتها=/بصمتي:/بصمتاهما:
 *    تُقطع، وبصمته واضحة بلا عنوان تنجو حرفيًا.
 *  - متغيرات سعر الشراء (purchase prices/purchasing/buy/buying/
 *    price of purchase) و«ثمن الشراء» و«بيانات الاعتماد» بملكيتها.
 *  - ملكية مثنى عربية: تكلفتاهما/ربحيهما/كوداكما/مفتاحاي وأخواتها
 *    (ا/ي + ضمير) للتكلفة/الربح/الكود/المفتاح.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح بلا سرّ
 * ولا ذيل والبادئة البريئة باقية، وإعادة الاستيراد بالرصيد نفسه.
 * ضوابط سلبية: منطق ما قبل الإصلاح (مفرد فقط، بصمة بلا ملكية
 * عنوان، سعر شراء بصيغة واحدة، لاحقات بلا مثنى) يسرّب كل صنف،
 * وحجب ساذج لأي بصمت يبتلع بصمته واضحة البريئة.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-plural-fp-purchase-dual' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const SECRET_LABELS = [
  'passwords', 'passwds', 'passphrases', 'userPasswords',
  'api keys', 'api_keys', 'apiKeys', 'API Keys', 'signing keys',
  'master keys', 'license codes', 'activation keys',
  'purchase prices', 'purchasing price', 'purchasing prices',
  'buy price', 'buying price', 'price of purchase', 'purchase cost',
  'purchasePrices', 'purchasingPrice', 'buyPrice', 'buyingPrice',
  'ثمن الشراء', 'ثمن شراء', 'سعر شراء', 'ثمنه الشراء',
  'بيانات الاعتماد', 'بيانات اعتماد', 'بياناتها الاعتماد',
  'بياناته الاعتماد', 'معلومات الاعتماد',
  'تكلفتاهما', 'تكلفتيهما', 'تكلفتاه', 'تكلفتاكما', 'تكلفتاي',
  'ربحاهما', 'ربحيهما', 'ربحاه', 'ربحاكما', 'ربحاي',
  'كوداهما', 'كوديهما', 'كوداه', 'كوديك', 'كوداي',
  'مفتاحاهما', 'مفتاحيهما', 'مفتاحاه', 'مفتاحيها', 'مفتاحاي',
  'سراهما', 'كلمتاهما السر', 'بصمتاهما الجهاز', 'بصمته الجهاز'
];
const FINGERPRINT_LABELS = [
  'بصمته:', 'بصمتها:', 'بصمتي:', 'بصمتك =', 'وبصمته:',
  'بصمتاهما:', 'بصمتيهما =', 'بصمتاه:', 'لبصمته:'
];
const INNOCENT = [
  'بصمته واضحة', 'بصمتها واضحة', 'بصمتاهما واضحتان',
  'كلمته طيبة', 'public keys shown9', 'public key shown9',
  'low costs item9', 'seed varieties wheat9',
  'api documentation page9', 'key location gate9',
  'ثمن البيع معروف', 'سعر البيع معروف', 'ثمنه معروف',
  'بيانات العميل واضحة', 'بياناته واضحة', 'اعتماد العميل معروف',
  'author name Ahmed9', 'secretary name Sara9',
  'product code 123', 'pass through gate9',
  'سرعة عالية', 'الأسرة كبيرة', 'name: Ahmed9; quantity: 5'
];
const SECRET_KEYS = [
  'passwords', 'userPasswords', 'passwordsList', 'passwds',
  'passphrases', 'apiKeys', 'api_keys', 'purchasePrices',
  'purchasingPrice', 'buyPrice', 'buyingPrice', 'purchaseCost',
  'ثمن الشراء', 'بيانات الاعتماد', 'بصمته', 'بصمتاهما',
  'تكلفتاهما', 'ربحاهما', 'كوداهما', 'مفتاحاهما'
];
const INNOCENT_KEYS = [
  'author', 'seedVariety', 'pinLocation', 'publicKey', 'publicKeys',
  'salePrice', 'productCode', 'barcode', 'بيانات العميل',
  'ثمن البيع', 'سرعة'
];

await test('ضوابط سلبية: قبل الإصلاح يسرّب كل صنف، والساذج يبتلع البريء', () => {
  const oldRedact = (t) => {
    if (/(password|api key|purchase price|سعر الشراء|بصمه الجهاز|تكلفه|ربح|كود|مفتاح)\s*[:：]/
      .test(t)) {
      return t.replace(/(password|api key|purchase price|سعر الشراء|بصمه الجهاز|تكلفه|ربح|كود|مفتاح).*$/,
        '[محذوف]');
    }
    return t;
  };
  for (const leak of ['passwords: alpha9 beta9',
    'api keys: alpha9 beta9', 'purchase prices: alpha9 beta9',
    'ثمن الشراء: alpha9 beta9', 'بيانات الاعتماد: alpha9 beta9',
    'بصمته: alpha9 beta9', 'تكلفتاهما: alpha9 beta9',
    'ربحيهما: alpha9 beta9', 'كوداكما: alpha9 beta9',
    'مفتاحاي: alpha9 beta9']) {
    assert.ok(oldRedact(leak).includes('alpha9'),
      'القديم لم يسرّب: ' + JSON.stringify(leak));
    assert.ok(!redact(leak).includes('alpha9')
      && !redact(leak).includes('beta9'),
      'الجديد سرّب: ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
  const naiveFp = (t) => (/بصمت/.test(t) ? '[محذوف]' : t);
  assert.equal(naiveFp('بصمته واضحة'), '[محذوف]',
    'الساذج لم يبتلع البريء — الضابط لا يثبت العيب');
  assert.equal(redact('بصمته واضحة'), 'بصمته واضحة');
  assert.equal(redact('innPrefix9; بصمته: alpha9'),
    'innPrefix9; [محذوف]');
});

await test('مصفوفة بقايا × بادئة وذيل: قطع جذري والبادئة تنجو', () => {
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const label of FINGERPRINT_LABELS) {
    const input = 'innPrefix9; ' + label + ' alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'ملكية بصمة بعنوان سرّبت: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const sep of [': ', '=', ' | ', '; ', ' ', '\t', '\n']) {
    for (const label of ['passwords', 'api keys', 'ثمن الشراء',
      'بيانات الاعتماد', 'تكلفتاهما']) {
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
  assert.equal(redact('بصمته واضحة; passwords: alpha9'),
    'بصمته واضحة; [محذوف]');
  assert.equal(redact('public keys shown9; api keys: alpha9'),
    'public keys shown9; [محذوف]');
  assert.equal(redact('ثمن البيع معروف; ثمن الشراء: alpha9'),
    'ثمن البيع معروف; [محذوف]');
});

await test('مصنّف مهيكل: جمع/شراء/اعتماد/مثنى سرّي والبريء ينجو', () => {
  for (const k of SECRET_KEYS) {
    assert.equal(db.isSecretNamedKey(k), true, k + ' سرّي ولم يُمسك');
  }
  for (const k of INNOCENT_KEYS) {
    assert.equal(db.isSecretNamedKey(k), false, k + ' بريء وحُجب');
  }
});

const SURFACE_SECRETS = ['secPlurCust9', 'secPlurProd9', 'secPlurInv9',
  'secPlurSet9', 'secPlurAudit9', 'secPlurRep9', 'secPlurKey9',
  'secPlurKey2', 'secPlurKey3', 'secPlurKey4'];
const SURFACE_TAILS = ['tailPlurCust9', 'tailPlurProd9', 'tailPlurInv9',
  'tailPlurSet9', 'tailPlurAudit9', 'tailPlurRep9'];
const SURFACE_INNOCENT = ['innPlurCust9', 'innPlurProd9', 'innPlurInv9',
  'innPlurSet9', 'innPlurAudit9', 'innPlurRep9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'innPlurCust9; passwords: secPlurCust9'
    + ' | name: tailPlurCust9';
  p.customers[0].passwords = 'secPlurKey9';
  p.customers[0].apiKeys = 'secPlurKey2';
  p.customers[0].purchasePrices = 'secPlurKey3';
  p.customers[0]['بيانات الاعتماد'] = 'secPlurKey4';
  p.products[0].company = 'innPlurProd9; api keys: secPlurProd9'
    + ' | name: tailPlurProd9';
  p.invoices[0].notes = 'innPlurInv9; ثمن الشراء: secPlurInv9'
    + ' | name: tailPlurInv9';
  p.settings.address = 'innPlurSet9؛ بيانات الاعتماد: secPlurSet9'
    + '؛ name: tailPlurSet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innPlurAudit9; بصمته: secPlurAudit9'
      + ' | name: tailPlurAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'innPlurRep9; تكلفتاهما: secPlurRep9 | name: tailPlurRep9',
    region: '', notes: 'بصمته واضحة',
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

await test('منقّح نصي/متدفق: لا سرّ ولا ذيل والبادئة باقية', () => {
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success,
    true);
  for (const [label, raw] of [['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', fs.readFileSync(sanFile, 'utf8')]]) {
    assertSurfaces(raw, label + ' منقّح',
      [...SURFACE_SECRETS, ...SURFACE_TAILS], SURFACE_INNOCENT);
    assert.ok(raw.includes('بصمته واضحة'),
      label + ' منقّح ابتلع بصمته واضحة البريئة');
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة وتفضيلات بلا بقايا/ذيل والحية سليمة', async () => {
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['innPlurCat9; api keys: secPlurCat9'
          + ' | name: tailPlurCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\innPlurPath9\\passwords: secPlurPath9'
          + ' | name: tailPlurPath9',
        lastError: 'innPlurErr9؛ بيانات الاعتماد: secPlurErr9'
          + '؛ name: tailPlurErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secPlurCat9', 'tailPlurCat9', 'secPlurPath9', 'tailPlurPath9',
      'secPlurErr9', 'tailPlurErr9'],
    ['innPlurCat9', 'innPlurPath9', 'innPlurErr9']);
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
  snap.close();
  assertSurfaces(cols, 'لقطة أرشيف',
    [...SURFACE_SECRETS, ...SURFACE_TAILS], SURFACE_INNOCENT);
  assert.ok(cols.includes('بصمته واضحة'), 'لقطة ابتلعت بصمته واضحة');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('secPlurCust9'),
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
  assert.ok(sanWeb.includes('بصمته واضحة'),
    'منقّح الواجهة ابتلع بصمته واضحة البريئة');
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
