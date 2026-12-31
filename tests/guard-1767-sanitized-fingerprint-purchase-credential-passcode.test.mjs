/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * أصناف منقّح Agri PC، المرآتان (electron/db.cjs + src/db/storage.ts)
 * مهيكلًا ونصًّا وكل الأسطح (نصي/متدفق/أرشيف+لقطة/واجهة/إعادة استيراد):
 *  - بصمة عربية جمع+ملكية بسياق عنوان فقط (بصماتهم:/بصماتها=/لبصماتها:)
 *    وبصمات الجهاز/الأجهزة، وبصماتهم واضحة بلا عنوان تنجو حرفيًا.
 *  - شراء عربي جمع/قيمة/تكلفة (أسعار/أثمان/قيم/مبالغ/إجمالي الشراء
 *    والمشتريات) مع تطبيع همزة جذري (إ/أ/آ→ا، ء تُحذف: سعر الشرا).
 *  - اعتماد بمعلومات/تفاصيل وملكية الطرفين وهمزة (معلومات إعتمادها).
 *  - إنجليزي: machine/device fingerprint(s) مهيكلًا ونصًّا، purchase
 *    value/amount، passcode/pass code، supplier/wholesale/vendor price،
 *    وبصمة مجردة fingerprint(s) عنوانًا.
 *  - بريء ينجو: fingerprint reader/scanner، بصماتهم واضحة، sale/retail
 *    price، supplier name، wholesale customer، pass through، بيانات/
 *    معلومات/تفاصيل العميل، أسعار البيع، اعتماد العميل.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح بلا سرّ ولا ذيل.
 * ضوابط سلبية: منطق ما قبل الإصلاح يسرّب كل صنف، وحجب ساذج لأي
 * fingerprint/بصمات يبتلع البريء.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-fp-purchase-cred-passcode' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const SECRET_LABELS = [
  'بصمات الجهاز', 'بصمات الأجهزة', 'بصماتهم الجهاز', 'بصماتكن الأجهزة',
  'أسعار الشراء', 'اسعار الشراء', 'أثمان الشراء', 'قيم الشراء',
  'قيمة الشراء', 'مبالغ الشراء', 'مبلغ الشراء', 'إجمالي الشراء',
  'اجمالى الشرا', 'سعر الشرا', 'أسعارها الشراء', 'مبلغه الشراء',
  'سعر المشتريات', 'أسعار المشتريات', 'قيمة المشتريات',
  'إجمالي المشتريات', 'تكاليف الشراء', 'تكلفة المشتريات',
  'معلومات اعتماد', 'معلومات إعتماد', 'معلومات إعتمادها',
  'بيانات إعتماده', 'تفاصيل الاعتماد', 'تفاصيل إعتمادهم',
  'معلوماتها الاعتماد', 'بياناتها الاعتماد', 'معلومات الدخول',
  'بيانات تسجيل الدخول', 'معلومات تسجيل الدخول',
  'سعر المورد', 'أسعار المورد', 'سعره المورد', 'سعر الجملة',
  'أسعار الجملة', 'أسعارها الجملة', 'سعر التوريد',
  'machineFingerprints', 'deviceFingerprints', 'machineFingerprint',
  'deviceFingerprint', 'hwFingerprints', 'hardwareFingerprints',
  'machine fingerprints', 'device fingerprint', 'machine_fingerprints',
  'purchaseValue', 'purchaseAmount', 'purchaseValues', 'purchaseAmounts',
  'purchase value', 'purchase amount', 'purchasing amount',
  'buying value', 'value of purchase', 'amount of purchase',
  'purchase_value', 'purchase-amount',
  'passcode', 'passcodes', 'passCode', 'passCodes', 'pass code',
  'pass codes', 'userPasscode', 'pass_code',
  'supplierPrice', 'supplierPrices', 'wholesalePrice', 'wholesalePrices',
  'supplier price', 'wholesale price', 'supplier cost', 'vendor price',
  'supplier_price', 'wholesale-prices',
  'fingerprint', 'fingerprints', 'fingerprintValue', 'finger print',
  'credential information', 'login information'
];
const FINGERPRINT_LABELS = [
  'بصماتهم:', 'بصماتها:', 'بصماتي:', 'بصماتك =', 'وبصماتهم:',
  'لبصماتها:', 'بصماتهما:', 'البصمات:', 'بصمات:'
];
const INNOCENT = [
  'بصماتهم واضحة', 'بصمته واضحة', 'fingerprint reader works9',
  'fingerprint scanner gate9', 'fingerprintReader shown9',
  'publicKeyFingerprint shown9', 'sale price shown9',
  'retail price shown9', 'supplier name Ahmed9',
  'wholesale customer Ahmed9', 'pass through gate9', 'passage clear9',
  'compass clear9', 'بيانات العميل واضحة', 'معلومات العميل واضحة',
  'تفاصيل العميل واضحة', 'أسعار البيع معروفة', 'قيمة البيع معروفة',
  'اعتماد العميل معروف', 'سعر بيع الجملة معروف',
  'seed variety wheat9', 'pin location gate9', 'author name Ahmed9',
  'product code 123', 'name: Ahmed9; quantity: 5'
];
const SECRET_KEYS = [
  'بصماتهم', 'بصماتها', 'بصمات', 'البصمات', 'بصمات الجهاز',
  'أسعار الشراء', 'قيمة الشراء', 'إجمالي المشتريات', 'سعر الشرا',
  'معلومات اعتماد', 'معلومات إعتمادها', 'بياناتها الاعتماد',
  'سعر المورد', 'أسعار الجملة',
  'machineFingerprints', 'deviceFingerprints', 'machineFingerprint',
  'deviceFingerprint', 'purchaseValue', 'purchaseAmount',
  'purchaseValues', 'passcode', 'passcodes', 'passCode', 'userPasscode',
  'supplierPrice', 'wholesalePrices', 'vendorPrice',
  'fingerprint', 'fingerprints', 'fingerprintValue'
];
const INNOCENT_KEYS = [
  'fingerprintReader', 'fingerprintScanner', 'publicKeyFingerprint',
  'salePrice', 'retailPrice', 'supplierName', 'wholesaleCustomer',
  'passThrough', 'productCode', 'seedVariety', 'pinLocation',
  'بيانات العميل', 'معلومات العميل', 'أسعار البيع', 'اعتماد العميل'
];

await test('ضوابط سلبية: قبل الإصلاح يسرّب كل صنف، والساذج يبتلع البريء', () => {
  const oldRedact = (t) => {
    if (/(purchase price|hardware fingerprint|بصمه الجهاز|سعر الشراء|بيانات الاعتماد)\s*[:：]/
      .test(t)) {
      return t.replace(/(purchase price|hardware fingerprint|بصمه الجهاز|سعر الشراء|بيانات الاعتماد).*$/,
        '[محذوف]');
    }
    return t;
  };
  for (const leak of ['بصماتهم: alpha9 beta9',
    'أسعار الشراء: alpha9 beta9', 'قيمة المشتريات: alpha9 beta9',
    'معلومات اعتماد: alpha9 beta9', 'معلومات إعتمادها: alpha9 beta9',
    'machineFingerprints: alpha9 beta9', 'purchaseValue: alpha9 beta9',
    'purchase amount: alpha9 beta9', 'passcode: alpha9 beta9',
    'supplier price: alpha9 beta9', 'wholesalePrice: alpha9 beta9',
    'fingerprint: alpha9 beta9', 'سعر الجملة: alpha9 beta9']) {
    assert.ok(oldRedact(leak).includes('alpha9'),
      'القديم لم يسرّب: ' + JSON.stringify(leak));
    assert.ok(!redact(leak).includes('alpha9')
      && !redact(leak).includes('beta9'),
      'الجديد سرّب: ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
  const naiveEn = (t) => (/fingerprint/i.test(t) ? '[محذوف]' : t);
  const naiveAr = (t) => (/بصمات/.test(t) ? '[محذوف]' : t);
  assert.equal(naiveEn('fingerprint reader works9'), '[محذوف]');
  assert.equal(naiveAr('بصماتهم واضحة'), '[محذوف]');
  assert.equal(redact('fingerprint reader works9'),
    'fingerprint reader works9');
  assert.equal(redact('بصماتهم واضحة'), 'بصماتهم واضحة');
  assert.equal(redact('innPrefix9; بصماتهم: alpha9'),
    'innPrefix9; [محذوف]');
});

await test('مصفوفة أصناف × بادئة وذيل: قطع جذري والبادئة تنجو', () => {
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const label of FINGERPRINT_LABELS) {
    const input = 'innPrefix9; ' + label + ' alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'جمع بصمة بعنوان سرّب: ' + JSON.stringify(input)
      + ' => ' + redact(input));
  }
  for (const sep of [': ', '=', ' | ', '; ', ' ', '\t', '\n']) {
    for (const label of ['passcode', 'purchase value', 'supplier price',
      'أسعار الشراء', 'معلومات اعتماد', 'fingerprint']) {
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
  assert.equal(redact('fingerprint reader works9; passcode: alpha9'),
    'fingerprint reader works9; [محذوف]');
  assert.equal(redact('بصماتهم واضحة; بصماتهم: alpha9'),
    'بصماتهم واضحة; [محذوف]');
  assert.equal(redact('supplier name Ahmed9; supplier price: alpha9'),
    'supplier name Ahmed9; [محذوف]');
  assert.equal(redact('أسعار البيع معروفة; أسعار الشراء: alpha9'),
    'أسعار البيع معروفة; [محذوف]');
  assert.equal(redact('معلومات العميل واضحة; معلومات اعتماد: alpha9'),
    'معلومات العميل واضحة; [محذوف]');
});

await test('مصنّف مهيكل: الأصناف سرّية والبريء ينجو', () => {
  for (const k of SECRET_KEYS) {
    assert.equal(db.isSecretNamedKey(k), true, k + ' سرّي ولم يُمسك');
  }
  for (const k of INNOCENT_KEYS) {
    assert.equal(db.isSecretNamedKey(k), false, k + ' بريء وحُجب');
  }
});

const SURFACE_SECRETS = ['secClsCust9', 'secClsProd9', 'secClsInv9',
  'secClsSet9', 'secClsAudit9', 'secClsRep9', 'secClsKey9',
  'secClsKey2', 'secClsKey3', 'secClsKey4'];
const SURFACE_TAILS = ['tailClsCust9', 'tailClsProd9', 'tailClsInv9',
  'tailClsSet9', 'tailClsAudit9', 'tailClsRep9'];
const SURFACE_INNOCENT = ['innClsCust9', 'innClsProd9', 'innClsInv9',
  'innClsSet9', 'innClsAudit9', 'innClsRep9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'innClsCust9; passcode: secClsCust9'
    + ' | name: tailClsCust9';
  p.customers[0].machineFingerprints = 'secClsKey9';
  p.customers[0].purchaseValue = 'secClsKey2';
  p.customers[0].supplierPrice = 'secClsKey3';
  p.customers[0]['بصماتهم'] = 'secClsKey4';
  p.products[0].company = 'innClsProd9; wholesale price: secClsProd9'
    + ' | name: tailClsProd9';
  p.invoices[0].notes = 'innClsInv9; أسعار الشراء: secClsInv9'
    + ' | name: tailClsInv9';
  p.settings.address = 'innClsSet9؛ معلومات إعتمادها: secClsSet9'
    + '؛ name: tailClsSet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innClsAudit9; fingerprint: secClsAudit9'
      + ' | name: tailClsAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'innClsRep9; purchase amount: secClsRep9'
      + ' | name: tailClsRep9',
    region: '', notes: 'بصماتهم واضحة',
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
    assert.ok(raw.includes('بصماتهم واضحة'),
      label + ' منقّح ابتلع بصماتهم واضحة البريئة');
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة وتفضيلات بلا أصناف/ذيل والحية سليمة', async () => {
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['innClsCat9; deviceFingerprints: secClsCat9'
          + ' | name: tailClsCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\innClsPath9\\passcode: secClsPath9'
          + ' | name: tailClsPath9',
        lastError: 'innClsErr9؛ أسعار الشراء: secClsErr9'
          + '؛ name: tailClsErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secClsCat9', 'tailClsCat9', 'secClsPath9', 'tailClsPath9',
      'secClsErr9', 'tailClsErr9'],
    ['innClsCat9', 'innClsPath9', 'innClsErr9']);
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
  assert.ok(cols.includes('بصماتهم واضحة'), 'لقطة ابتلعت بصماتهم واضحة');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('secClsCust9'),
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
  assert.ok(sanWeb.includes('بصماتهم واضحة'),
    'منقّح الواجهة ابتلع بصماتهم واضحة البريئة');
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
