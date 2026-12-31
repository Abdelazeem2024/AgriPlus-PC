/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * مرادفات المنقّح Agri PC ومثيلاتها البصرية، المرآتان
 * (electron/db.cjs + src/db/storage.ts) مهيكلًا ونصًّا وكل الأسطح
 * (نصي/متدفق/أرشيف+لقطة SQLite بعمود وفهرس مثيل/واجهة/إعادة استيراد):
 *  - مرادفات: margin/markup/earning/gain/profitability/income/cogs/roi
 *    وdealer/trade/distributor/factory/import price/rate، وعربي
 *    هامش الربح/صافي الدخل/سعر التاجر/سعر المصنع.
 *  - مثيلات بصرية: سيريلي рrofit/pрofit/сost/mаrgin/dealerРrice،
 *    يوناني ρrofit، أرمني prօfit، قبطي ⲣrofit، شيروكي Ꭼarning/cᎾst،
 *    تشكيل prófit/márgin وعلامة مركّبة ṕrofit، مربّع سالب 🅿rofit،
 *    صغير ᴘʀᴏꜰɪᴛ، معدّل ᶜost، IPA mɑrgin/ɡain، ø في cøst.
 *  - بريء ينجو حرفيًا: page margin/margin note/gain weight/markup
 *    language/trade name/dealer name/import date/income tax/income
 *    statement/exchange rate/seed variety/pin location/public key/
 *    sale price/supplier name/café/résumé وهامش الصفحة/ثمن البيع.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح بلا سرّ ولا ذيل.
 * ضوابط سلبية: طيّ ما قبل الإصلاح (NFKC وحده) يسرّب كل صنف مثيل،
 * وحجب ساذج لأي margin/gain/income يبتلع البريء.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-synonym-homoglyph' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const SECRET_LABELS = [
  // مرادفات صريحة
  'margin', 'margins', 'markup', 'markups', 'earning', 'earnings',
  'gain', 'gains', 'profitability', 'income', 'incomes', 'netIncome',
  'grossIncome', 'net income', 'gross income', 'cogs', 'roi',
  'returnOnInvestment', 'return on investment', 'costOfGoodsSold',
  'dealerPrice', 'tradePrice', 'distributorPrice', 'factoryPrice',
  'importPrice', 'dealer price', 'trade price', 'factory price',
  'purchaseRate', 'supplierRate', 'wholesaleRate', 'dealerRate',
  'marginRate', 'profitRate', 'costRate', 'myprofit', 'profitsx',
  'هامش الربح', 'صافي الدخل', 'دخله الصافي', 'سعر التاجر', 'سعر المصنع',
  'سعر الموزع', 'سعر الاستيراد', 'نسبة الربح', 'معدل الهامش',
  // مثيلات بصرية: سيريلي/يوناني/أرمني/قبطي/شيروكي
  'рrofit', 'pрofit', 'prоfit', 'profіt', 'Рrofit', 'сost', 'cоst',
  'mаrgin', 'mаrkup', 'еarning', 'gаin', 'profitаbility',
  'dealerРrice', 'dеalerPrice', 'trаdePrice', 'fаctoryPrice',
  'purchаsePrice', 'supplierРrice', 'pаssword', 'tоken', 'sеcret',
  'ρrofit', 'prοfit', 'cοst', 'mαrgin', 'pαssword',
  'prօfit', 'cօst', 'mաrgin', 'eաrning', 'gաin', 'pաssword',
  'deաlerPrice', 'sեcret',
  'ⲣrofit', 'prⲟfit', 'ⲥost', 'mⲁrgin', 'ⲉarning', 'gⲁin',
  'pⲁssword', 'ⲧoken', 'deⲁlerPrice', 'ⲥecret',
  'Ꭼarning', 'cᎾst', 'mᎪrgin', 'Ꮦoken', 'secreᏖ', 'pᎪssword',
  'deaӏerPrice', 'profӏt', 'ϲost', 'mɑrgin', 'eɑrning', 'ɡain',
  'earninɡ', 'cøst', 'tøken', 'łicenseCode',
  // تشكيل/علامات مركّبة/محاط/صغير/معدّل/رباط
  'prófit', 'pŕofit', 'pröfit', 'profït', 'ṗrofit', 'çost', 'cöst',
  'márgin', 'màrgin', 'éarning', 'gáin', 'pässword', 'tóken',
  'sécret', 'déalerPrice', 'trádePrice',
  'ṕrofit', 'pŕofit', 'ćost', 'ḿargin',
  '🅿rofit', '🄿rofit', '🅟🅡🅞🅕🅘🅣', '𝐩𝐫𝐨𝐟𝐢𝐭', 'ⓟⓡⓞⓕⓘⓣ',
  'ᴘʀᴏꜰɪᴛ', 'ᵖʳᵒᶠⁱᵗ', 'ᶜost', 'ｐｒｏｆｉｔ', 'proﬁt', '℘rofit'
];
const INNOCENT = [
  'page margin shown9', 'margin note shown9', 'margin of error shown9',
  'gain weight shown9', 'weight gain shown9', 'markup language shown9',
  'trade name shown9', 'dealer name Ahmed9', 'distributor name Ahmed9',
  'factory name Ahmed9', 'import date shown9', 'exchange rate shown9',
  'interest rate shown9', 'tax rate shown9', 'income tax shown9',
  'income statement shown9', 'page margins shown9',
  'gain weights shown9', 'trade names shown9', 'dealer names shown9', 'seed variety wheat9', 'pin location gate9',
  'public key shown9', 'author name Ahmed9', 'secretary name Ahmed9',
  'low cost shown9', 'cost effective shown9', 'fingerprint reader works9',
  'sale price shown9', 'retail price shown9', 'supplier name Ahmed9',
  'wholesale customer Ahmed9', 'pass through gate9', 'profitable shown9',
  'nonprofit shown9', 'café open9', 'résumé shown9', 'naïve shown9',
  'هامش الصفحة معروف', 'هامش الورقة معروف', 'عميل عائد معروف',
  'ثمن البيع معروف', 'سعر البيع معروف', 'أسعار البيع معروفة',
  'name: Ahmed9; quantity: 5'
];
const SECRET_KEYS = [
  'margin', 'markup', 'earnings', 'gain', 'profitability', 'income',
  'netIncome', 'cogs', 'roi', 'returnOnInvestment', 'dealerPrice',
  'tradePrice', 'distributorPrice', 'factoryPrice', 'importPrice',
  'purchaseRate', 'marginRate', 'myprofit', 'profitsx',
  'рrofit', 'pрofit', 'сost', 'mаrgin', 'dealerРrice', 'ρrofit',
  'prօfit', 'ⲣrofit', 'Ꭼarning', 'cᎾst', 'deaӏerPrice', 'mɑrgin',
  'ɡain', 'cøst', 'prófit', 'márgin', 'ṕrofit', '🅿rofit',
  'ᶜost', '℘rofit', 'هامش الربح', 'صافي الدخل', 'سعر التاجر'
];
const INNOCENT_KEYS = [
  'pageMargin', 'marginNote', 'marginOfError', 'gainWeight',
  'weightGain', 'markupLanguage', 'tradeName', 'dealerName',
  'distributorName', 'factoryName', 'importDate', 'exchangeRate',
  'interestRate', 'taxRate', 'incomeTax', 'incomeStatement', 'pageMargins', 'gainWeights',
  'seedVariety', 'pinLocation', 'publicKey', 'authorName',
  'secretaryName', 'fingerprintReader', 'salePrice', 'retailPrice',
  'supplierName', 'wholesaleCustomer', 'passThrough', 'costUnknown',
  'unknownCostCount', 'productCode'
];

await test('ضوابط سلبية: طيّ NFKC وحده يسرّب المثيلات، والساذج يبتلع البريء', () => {
  // منطق ما قبل الإصلاح: NFKC وحده + مطابقة ASCII صريحة
  const oldRedact = (t) => {
    const folded = t.normalize('NFKC');
    return /(profit|cost|margin|markup|earning|gain|password|token|secret|dealerPrice|income)\s*[:：]/i
      .test(folded) ? folded.replace(/(profit|cost|margin|markup|earning|gain|password|token|secret|dealerPrice|income).*$/i, '[محذوف]') : t;
  };
  for (const leak of ['рrofit: alpha9 beta9', 'сost: alpha9 beta9',
    'mаrgin: alpha9 beta9', 'dealerРrice: alpha9 beta9',
    'prօfit: alpha9 beta9', 'ⲣrofit: alpha9 beta9',
    'Ꭼarning: alpha9 beta9', 'cᎾst: alpha9 beta9',
    'prófit: alpha9 beta9', 'ṕrofit: alpha9 beta9',
    '🅿rofit: alpha9 beta9',
    'mɑrgin: alpha9 beta9', 'cøst: alpha9 beta9']) {
    assert.ok(oldRedact(leak).includes('alpha9'),
      'القديم لم يسرّب: ' + JSON.stringify(leak));
    assert.ok(!redact(leak).includes('alpha9')
      && !redact(leak).includes('beta9'),
      'الجديد سرّب: ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
  const naive = (t) => (/margin|gain|income/i.test(t) ? '[محذوف]' : t);
  assert.equal(naive('page margin shown9'), '[محذوف]');
  assert.equal(naive('gain weight shown9'), '[محذوف]');
  assert.equal(naive('income tax shown9'), '[محذوف]');
  assert.equal(redact('page margin shown9'), 'page margin shown9');
  assert.equal(redact('gain weight shown9'), 'gain weight shown9');
  assert.equal(redact('income tax shown9'), 'income tax shown9');
  assert.equal(redact('innPrefix9; рrofit: alpha9'), 'innPrefix9; [محذوف]');
});

await test('مصفوفة مرادفات×مثيلات: قطع جذري والبادئة البريئة تنجو', () => {
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const sep of [': ', '=', ' | ', '; ', ' ', '\t', '\n']) {
    for (const label of ['рrofit', 'mаrgin', 'income', 'dealerPrice',
      'هامش الربح']) {
      const out = redact('innPrefix9; ' + label + sep
        + 'alpha9 beta9; name: tail9');
      assert.equal(out, 'innPrefix9; [محذوف]',
        'فاصل سرّب: ' + JSON.stringify(label + sep) + ' => ' + out);
    }
  }
});

await test('بريء حرفيًا وذيل سرّي مثيل بعده يُقطع من عنده', () => {
  for (const s of INNOCENT) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + JSON.stringify(s)
      + ' => ' + redact(s));
  }
  assert.equal(redact('page margin shown9; рrofit: alpha9'),
    'page margin shown9; [محذوف]');
  assert.equal(redact('income tax shown9; income: alpha9'),
    'income tax shown9; [محذوف]');
  assert.equal(redact('dealer name Ahmed9; dealerРrice: alpha9'),
    'dealer name Ahmed9; [محذوف]');
  assert.equal(redact('هامش الصفحة معروف; هامش الربح: alpha9'),
    'هامش الصفحة معروف; [محذوف]');
});

await test('مصنّف مهيكل: المرادفات والمثيلات سرّية والبريء ينجو', () => {
  for (const k of SECRET_KEYS) {
    assert.equal(db.isSecretNamedKey(k), true, k + ' سرّي ولم يُمسك');
  }
  for (const k of INNOCENT_KEYS) {
    assert.equal(db.isSecretNamedKey(k), false, k + ' بريء وحُجب');
  }
});

const SURFACE_SECRETS = ['secSynCust9', 'secSynProd9', 'secSynInv9',
  'secSynSet9', 'secSynAudit9', 'secSynRep9', 'secSynKey9',
  'secSynKey2', 'secSynKey3', 'secSynKey4'];
const SURFACE_TAILS = ['tailSynCust9', 'tailSynProd9', 'tailSynInv9',
  'tailSynSet9', 'tailSynAudit9', 'tailSynRep9'];
const SURFACE_INNOCENT = ['innSynCust9', 'innSynProd9', 'innSynInv9',
  'innSynSet9', 'innSynAudit9', 'innSynRep9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'innSynCust9; рrofit: secSynCust9'
    + ' | name: tailSynCust9';
  p.customers[0]['рrofit'] = 'secSynKey9';
  p.customers[0]['mаrgin'] = 'secSynKey2';
  p.customers[0].income = 'secSynKey3';
  p.customers[0]['ⲣrofit'] = 'secSynKey4';
  p.products[0].company = 'innSynProd9; dealerРrice: secSynProd9'
    + ' | name: tailSynProd9';
  p.invoices[0].notes = 'innSynInv9; هامش الربح: secSynInv9'
    + ' | name: tailSynInv9';
  p.settings.address = 'innSynSet9؛ صافي الدخل: secSynSet9'
    + '؛ name: tailSynSet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innSynAudit9; prófit: secSynAudit9'
      + ' | name: tailSynAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'innSynRep9; netIncome: secSynRep9'
      + ' | name: tailSynRep9',
    region: '', notes: 'page margin shown9',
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
    assert.ok(raw.includes('page margin shown9'),
      label + ' منقّح ابتلع page margin البريئة');
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة بعمود/فهرس مثيل وتفضيلات بلا سرّ/ذيل', async () => {
  // عمود وفهرس مستقبليان بمثيل بصري وافتراضي سرّي في القاعدة الحية:
  // اللقطة المنقّحة تسقطهما ولا يخرج الافتراضي ولا القيمة.
  const live = db.liveDatabase();
  try {
    live.exec('ALTER TABLE customers ADD COLUMN "рrofit" TEXT'
      + " DEFAULT 'secSynCol9'");
    live.exec('UPDATE customers SET "рrofit" = \'secSynCol9\'');
    live.exec('CREATE INDEX "idx_рrofit" ON customers("рrofit")');
    live.exec('ALTER TABLE products ADD COLUMN "mаrgin" TEXT'
      + " DEFAULT 'secSynCol2'");
  } catch { /* أعمدة موجودة من تشغيل سابق داخل نفس العملية */ }
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['innSynCat9; рrofit: secSynCat9'
          + ' | name: tailSynCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\innSynPath9\\mаrgin: secSynPath9'
          + ' | name: tailSynPath9',
        lastError: 'innSynErr9؛ هامش الربح: secSynErr9'
          + '؛ name: tailSynErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secSynCat9', 'tailSynCat9', 'secSynPath9', 'tailSynPath9',
      'secSynErr9', 'tailSynErr9'],
    ['innSynCat9', 'innSynPath9', 'innSynErr9']);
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
  assert.ok(cols.includes('page margin shown9'),
    'لقطة ابتلعت page margin البريئة');
  assert.ok(!schema.includes('secSynCol9') && !schema.includes('secSynCol2'),
    'لقطة سرّبت افتراضي عمود مثيل: ' + schema);
  assert.ok(!schema.includes('рrofit') && !schema.includes('mаrgin'),
    'لقطة أبقت عمود/فهرس مثيل: ' + schema);
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('secSynCust9'),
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
  assert.ok(sanWeb.includes('page margin shown9'),
    'منقّح الواجهة ابتلع page margin البريئة');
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
