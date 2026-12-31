/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * صنف أسماء الأسرار في المنقّح جذرًا واحدًا لكل الأسطح:
 *  - pin/seed رمزًا في أي موضع (pinHash/userPin/walletSeed/seedData…)
 *    إلا قائمة سماح بريئة صريحة (author/seedVariety/pinLocation/
 *    secretary/publicKey وأخواتها تنجو).
 *  - code مع activation/pairing/totp/mfa/twoFactor/login/verification/
 *    reset وأخواتها، وauth/authorization/jwt/keystore ومتغيراتها قائمة
 *    بذاتها في أي موضع.
 *  - يُطبَّق على JSON النصي والمتدفق ولقطة .agpbackup المنقّحة، شاملاً
 *    إضافات الترخيص/الواجهة والأقسام العلوية المحفوظة، وأعمدة/جداول
 *    مستقبلية سرية الاسم في اللقطة، ونص التدقيق الحر.
 *  - جذر قائمة السماح: البريء المجهول (author/seedVariety…) خارج المخطط
 *    المعروف فيسقط من المنقّح وحده مسمّى في تقرير السقوط بلا قيم،
 *    والبريء المعروف بالمخطط ينجو، والكامل حرفي بالكل.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٠+٣٠٠−١٠٠=٢٠٠، الربح ٣٠٠−٢٠٠=١٠٠.
 * ضابط سلبي: المصنّف القديم ونمط أعمدة اللقطة القديم يسرّبان الصنف
 * الجديد — فيثبت أن الحارس يمسك العيب لا أنه أخضر بالصدفة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'san-secret-class' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };

// أسماء سرية: كلها يجب أن تسقط منقّحة أينما ظهرت
const SECRET_NAMES = [
  'pinHash', 'userPin', 'pin_data', 'walletSeed', 'seedData', 'seed_value',
  'activationCode', 'pairing_code', 'totpCode', 'mfa_code', 'twoFactorCode',
  'two_factor_code', 'loginCode', 'verification_code', 'resetCode',
  'authHeader', 'authorizationValue', 'authorization_header', 'jwtValue',
  'keystorePath', 'keyStoreAlias', 'oauthCode', 'authenticationValue',
  'auth_value', 'userpin', 'walletseed', 'activationcode', 'jwtstore',
  'keystorepath', 'twofactorcode', 'code2fa', 'twoFactorEnabled',
  'activation_key', 'seedVarietyCode', 'pinLocationCode', 'authorToken'
];
// أسماء بريئة شبيهة: كلها يجب أن تنجو منقّحة
const INNOCENT_NAMES = [
  'author', 'authorName', 'authority', 'authenticity', 'secretary',
  'secretarial', 'seedVariety', 'seed_type', 'pinLocation', 'pin_location',
  'mapPin', 'publicKey', 'public_key', 'peerPublicKey', 'barcode',
  'productCode', 'shipping', 'seedling', 'pinnedNote', 'linseed', 'cottonseed',
  'seedQuantity', 'pinLatitude', 'authorId', 'secretaryName', 'publicKeyId',
  'activationStatus', 'verificationStatus', 'lastLoginAt'
];
const secretVal = (where, name) => `S9-${where}-${name}`;
const innocentVal = (where, name) => `INN-${where}-${name}`;

function payload() {
  const p = basePayload();
  const cust = { ...p.customers[0] };
  for (const n of SECRET_NAMES) cust[n] = secretVal('cust', n);
  for (const n of INNOCENT_NAMES) cust[n] = innocentVal('cust', n);
  p.customers = [cust];
  p.settings = { ...p.settings,
    activationCode: secretVal('set', 'activationCode'),
    keystorePath: secretVal('set', 'keystorePath'),
    author: innocentVal('set', 'author') };
  p.license = { activated: false, type: 'trial', machineId: '',
    activationCode: secretVal('lic', 'activationCode'),
    jwtValue: secretVal('lic', 'jwtValue'),
    pinHash: secretVal('lic', 'pinHash'),
    futureLicense: innocentVal('lic', 'futureLicense') };
  p.uiPreferences = { darkMode: true,
    authHeader: secretVal('ui', 'authHeader'),
    seedData: secretVal('ui', 'seedData'),
    futureUi: innocentVal('ui', 'futureUi') };
  p.futureTopLevel = {
    activationCode: secretVal('top', 'activationCode'),
    nested: { keystorePath: secretVal('top', 'keystorePath'),
      publicKey: innocentVal('top', 'publicKey') },
    author: innocentVal('top', 'author'),
    seedVariety: innocentVal('top', 'seedVariety')
  };
  // أقسام علوية سرية الاسم نفسها، وقسم بريء الاسم
  p.activationCode = secretVal('topsec', 'activationCode');
  p.jwtStore = { v: secretVal('topsec', 'jwtStore') };
  p.pinData = { v: secretVal('topsec', 'pinData') };
  p.seedVariety = innocentVal('topsec', 'seedVariety');
  p.auditLogs = [{ ...p.auditLogs[0],
    details: `seedVariety: ${innocentVal('aud', 'seedVariety')} | `
      + `activationCode: ${secretVal('aud', 'activationCode')} | `
      + `jwtValue: ${secretVal('aud', 'jwtValue')} | `
      + `pinHash: ${secretVal('aud', 'pinHash')}` }];
  delete p.exportMeta;
  return p;
}
const ALL_SECRETS = [
  ...SECRET_NAMES.map((n) => secretVal('cust', n)),
  secretVal('set', 'activationCode'), secretVal('set', 'keystorePath'),
  secretVal('lic', 'activationCode'), secretVal('lic', 'jwtValue'),
  secretVal('lic', 'pinHash'),
  secretVal('ui', 'authHeader'), secretVal('ui', 'seedData'),
  secretVal('top', 'activationCode'), secretVal('top', 'keystorePath'),
  secretVal('topsec', 'activationCode'), secretVal('topsec', 'jwtStore'),
  secretVal('topsec', 'pinData'),
  secretVal('aud', 'activationCode'), secretVal('aud', 'jwtValue'),
  secretVal('aud', 'pinHash')
];
const JSON_INNOCENT = [
  ...INNOCENT_NAMES.map((n) => innocentVal('cust', n)),
  innocentVal('top', 'publicKey'), innocentVal('top', 'author'),
  innocentVal('top', 'seedVariety'), innocentVal('topsec', 'seedVariety'),
  innocentVal('aud', 'seedVariety')
];
function numbers(d) {
  const inv = d.invoices.reduce((s, i) => s + i.total, 0);
  const col = d.collections.reduce((s, c) => s + c.amount, 0);
  const stamped = d.invoices.flatMap((i) => i.items || [])
    .reduce((s, it) => s + it.quantity * (it.costAtSale || 0), 0);
  return { custBal: inv - col, profit: inv - stamped };
}

await test('مصنّف: الصنف السري كله يُمسك والبريء كله ينجو', () => {
  for (const n of SECRET_NAMES) {
    assert.equal(db.isSecretNamedKey(n), true, n + ' سرّي ولم يُمسك');
  }
  for (const n of INNOCENT_NAMES) {
    assert.equal(db.isSecretNamedKey(n), false, n + ' بريء وحُجب');
  }
});

await test('ضابط سلبي: المصنّف القديم يسرّب أغلب الصنف الجديد', () => {
  // نسخة المصنّف قبل الإصلاح حرفيًا بمنطقها
  const allow = new Set(['author', 'authorName', 'authority', 'authenticity',
    'secretary', 'secretarial', 'seedVariety', 'seedType', 'pinLocation', 'mapPin']);
  const tokens = (key) => String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/).filter(Boolean).map((s) => s.toLowerCase());
  const oldIsSecret = (key) => {
    const raw = String(key || '');
    if (allow.has(raw)) return false;
    const t = tokens(raw);
    if (!t.length) return false;
    if (t.length === 1 && allow.has(t[0])) return false;
    const has = (...w) => w.some((x) => t.includes(x));
    if (has('password', 'passwd', 'passphrase', 'secret', 'secrets', 'token',
      'tokens', 'credential', 'credentials', 'bearer', 'otp', 'mnemonic',
      'recovery', 'encryption', 'decryption', 'cipher', 'private', 'session',
      'cookie', 'salt')) return true;
    if (has('pin') && (t.length === 1 || has('code', 'value', 'number', 'key'))) return true;
    if (has('seed') && has('phrase', 'code', 'key', 'value', 'words')) return true;
    if (has('key') && has('api', 'access', 'signing', 'auth', 'client', 'master',
      'encryption', 'private', 'secret', 'recovery', 'session')) return true;
    if (has('code') && has('api', 'auth', 'license', 'pair', 'invite',
      'verification', 'reset', 'recovery', 'pin', 'otp')) return true;
    if (has('hash') && has('password', 'secret', 'token', 'recovery')) return true;
    if (has('fingerprint') && has('hw', 'hardware')) return true;
    if (has('machine') && has('id')) return true;
    return /(recoverycode|encryptionkey|decryptionkey|pincode|otpcode|seedphrase|bearervalue|apikey|privatekey|accesstoken|authtoken|clientsecret|passphrase|credential|mnemonic)/.test(t.join(''));
  };
  const leaked = SECRET_NAMES.filter((n) => !oldIsSecret(n));
  assert.ok(leaked.length >= 20,
    'القديم كان يسرّب ' + leaked.length + ' فقط — الضابط لا يثبت العيب: ' + leaked.join(','));
  assert.equal(SECRET_NAMES.filter((n) => db.isSecretNamedKey(n)).length,
    SECRET_NAMES.length, 'الجديد لا يمسك الصنف كله');
  // ونمط أعمدة اللقطة القديم يسرّب الأعمدة الجديدة
  const oldCol = /(cost|purchase_price|total_value|total_valued|profit_password|password|passwd|passphrase|token|secret|credential|bearer|otp|mnemonic|recovery|encryption|decryption|cipher|seed_phrase|pin_code|api_key|private_key|access_key|signing_key|session|cookie|license_code|machine|hw_fingerprint|legacy_paid)/i;
  const cols = ['activation_code', 'pairing_code', 'totp_code', 'login_code',
    'auth_header', 'jwt_value', 'keystore_path', 'user_pin', 'wallet_seed'];
  // القديم يمسك totp_code صدفةً لاحتوائه otp، ويسرّب الثمانية الباقية
  assert.deepEqual(cols.filter((c) => oldCol.test(c)), ['totp_code'],
    'نمط الأعمدة القديم تغيّر عن المقاس — راجع الضابط');
  assert.equal(cols.filter((c) => db.isSecretNamedKey(c)).length, cols.length,
    'المصنّف الجديد لا يمسك أعمدة اللقطة كلها');
});

await test('استيراد: أرقام ٢٠٠/١٠٠ والأسرار والبريء محفوظون حرفيًا', () => {
  const f = path.join(work, 'legacy.json');
  fs.writeFileSync(f, JSON.stringify(payload()));
  const res = db.importJsonFromFile(f, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  const full = db.exportJson({ mode: 'full' });
  for (const s of ALL_SECRETS) assert.ok(full.includes(s), 'الكامل النصي فقد ' + s);
  for (const s of JSON_INNOCENT) assert.ok(full.includes(s), 'الكامل النصي فقد بريئًا ' + s);
  assert.ok(full.includes(innocentVal('lic', 'futureLicense')), 'الكامل فقد إضافة ترخيص بريئة');
  assert.ok(full.includes(innocentVal('ui', 'futureUi')), 'الكامل فقد إضافة واجهة بريئة');
});

await test('منقّح نصي ومتدفق: لا سرّ، مجهول بريء يسقط مسمّى، معروف ينجو', () => {
  const text = db.exportJson({ mode: 'sanitized' });
  assert.deepEqual(ALL_SECRETS.filter((s) => text.includes(s)), [],
    'تسريب منقّح نصي');
  // البريء المجهول خارج المخطط: يسقط من المنقّح وحده (قائمة سماح) —
  // إلا قيمة عنوان بريء داخل نص التدقيق الحر فتنجو بالحجب الموسّع
  for (const s of JSON_INNOCENT.filter((x) => !x.startsWith('INN-aud-'))) {
    assert.ok(!text.includes(s), 'منقّح نصي أبقى مجهولًا ' + s);
  }
  assert.ok(text.includes(innocentVal('aud', 'seedVariety')),
    'حجب النص الحر ابتلع عنوانًا بريئًا');
  assert.ok(text.includes('مزارع تجريبي') && text.includes('"salePrice": 150'),
    'معروف بريء سقط من المنقّح النصي');
  const droppedText = JSON.parse(text).exportMeta.sanitizedDropped;
  assert.ok(droppedText && droppedText.unknownCount > 0, 'تقرير سقوط غائب نصيًا');
  for (const n of ['customers.author', 'customers.seedVariety', 'futureTopLevel',
    'settings.author']) {
    assert.ok(droppedText.unknownNames.includes(n), 'سقوط غير مسمّى: ' + n
      + ' في ' + droppedText.unknownNames.join(','));
  }
  assert.ok(!JSON.stringify(droppedText).includes('INN-'),
    'تقرير السقوط حمل قيمًا لا أسماء فقط');
  assert.ok(!text.includes(innocentVal('lic', 'futureLicense'))
    && !text.includes(innocentVal('ui', 'futureUi')),
    'إضافات ترخيص/واجهة خرجت في JSON المنقّح');
  const file = path.join(work, 'sanitized.json');
  assert.equal(db.exportJsonToFile(file, { mode: 'sanitized' }).success, true);
  const raw = fs.readFileSync(file, 'utf8');
  assert.deepEqual(ALL_SECRETS.filter((s) => raw.includes(s)), [],
    'تسريب منقّح متدفق');
  for (const s of JSON_INNOCENT.filter((x) => !x.startsWith('INN-aud-'))) {
    assert.ok(!raw.includes(s), 'منقّح متدفق أبقى مجهولًا ' + s);
  }
  assert.ok(raw.includes(innocentVal('aud', 'seedVariety')), 'متدفق: عنوان بريء سقط');
  const droppedStream = JSON.parse(raw).exportMeta.sanitizedDropped;
  assert.ok(droppedStream.unknownNames.includes('customers.author')
    && droppedStream.unknownNames.includes('futureTopLevel'),
    'تقرير سقوط المتدفق ناقص الأسماء');
  assert.ok(!raw.includes(innocentVal('lic', 'futureLicense'))
    && !raw.includes(innocentVal('ui', 'futureUi')),
    'إضافات ترخيص/واجهة خرجت في المتدفق المنقّح');
  // متدفق كامل حرفي
  const fullFile = path.join(work, 'full.json');
  assert.equal(db.exportJsonToFile(fullFile, { mode: 'full' }).success, true);
  const fullRaw = fs.readFileSync(fullFile, 'utf8');
  for (const s of ALL_SECRETS) assert.ok(fullRaw.includes(s), 'الكامل المتدفق فقد ' + s);
});

await test('لقطة .agpbackup منقّحة: أعمدة/جداول مستقبلية وإضافات ترخيص/واجهة/علوية', async () => {
  const live = db.liveDatabase();
  // أعمدة مستقبلية سرية الاسم خارج *_json، وعمود بريء، وجداول مستقبلية
  live.exec(`ALTER TABLE customers ADD COLUMN activation_code TEXT`);
  live.exec(`ALTER TABLE customers ADD COLUMN author_name TEXT`);
  live.exec(`ALTER TABLE license ADD COLUMN jwt_value TEXT`);
  live.exec(`ALTER TABLE settings ADD COLUMN keystore_path TEXT`);
  live.exec(`UPDATE customers SET activation_code = '${secretVal('col', 'activation_code')}', author_name = '${innocentVal('col', 'author_name')}'`);
  live.exec(`UPDATE license SET jwt_value = '${secretVal('col', 'jwt_value')}'`);
  live.exec(`UPDATE settings SET keystore_path = '${secretVal('col', 'keystore_path')}'`);
  live.exec(`CREATE TABLE pin_codes (id TEXT, value TEXT)`);
  live.exec(`INSERT INTO pin_codes VALUES ('x', '${secretVal('tbl', 'pin_codes')}')`);
  live.exec(`CREATE TABLE seed_varieties (id TEXT, value TEXT)`);
  live.exec(`INSERT INTO seed_varieties VALUES ('x', '${innocentVal('tbl', 'seed_varieties')}')`);
  db.resignDbSeal(live, { force: true });

  const archivePath = path.join(work, 'sanitized.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archivePath, mode: 'sanitized', reason: 'guard' });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف المنقّح: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archivePath));
  const allText = [...entries.values()].map((d) => d.toString('latin1')).join('\n');
  const colSecrets = [secretVal('col', 'activation_code'),
    secretVal('col', 'jwt_value'), secretVal('col', 'keystore_path'),
    secretVal('tbl', 'pin_codes')];
  assert.deepEqual([...ALL_SECRETS, ...colSecrets].filter((s) => allText.includes(s)), [],
    'تسريب في لقطة .agpbackup المنقّحة');
  // المجهول البريء يسقط من اللقطة مسمّى في بيانها، والمعروف ينجو
  for (const s of [...JSON_INNOCENT.filter((x) => !x.startsWith('INN-aud-')),
    innocentVal('lic', 'futureLicense'), innocentVal('ui', 'futureUi'),
    innocentVal('col', 'author_name'), innocentVal('tbl', 'seed_varieties')]) {
    assert.ok(!allText.includes(s), 'لقطة منقّحة أبقت مجهولًا ' + s);
  }
  assert.ok(allText.includes(innocentVal('aud', 'seedVariety')),
    'لقطة: عنوان بريء في التدقيق سقط');
  const droppedArch = arch.manifest.sanitizedDropped;
  assert.ok(droppedArch && droppedArch.unknownCount > 0, 'بيان الأرشيف بلا تقرير سقوط');
  for (const n of ['customers.author_name', 'table.seed_varieties',
    'preserved.futureTopLevel', 'customers.author']) {
    assert.ok(droppedArch.unknownNames.includes(n), 'سقوط أرشيف غير مسمّى: ' + n
      + ' في ' + droppedArch.unknownNames.join(','));
  }
  // القاعدة الحية لم تُمسّ: الأسرار ما زالت فيها بعد اللقطة
  const liveAfter = db.exportJson({ mode: 'full' });
  for (const s of ALL_SECRETS) assert.ok(liveAfter.includes(s), 'اللقطة مسّت الحية: ' + s);
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('إعادة استيراد المنقّح: رصيد ٢٠٠ والتكلفة مجهولة لا صفر ربح', () => {
  const file = path.join(work, 'sanitized.json');
  const res = db.importJsonFromFile(file, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const d = db.loadAllData();
  assert.equal(numbers(d).custBal, 200);
  const item = d.invoices[0].items[0];
  assert.ok(item.costAtSale == null || item.costUnknown === true,
    'تكلفة منقّحة رجعت صفرًا معروفًا: ' + JSON.stringify(item));
});

await test('سطح الواجهة الاحتياطي exportToJSON منقّح: نفس الصنف، والكامل حرفي', async () => {
  const { build } = await import('esbuild');
  const out = path.join(work, 'storage-bundle.cjs');
  await build({ entryPoints: [path.join(process.cwd(), 'src/db/storage.ts')],
    bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent' });
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k), clear: () => store.clear()
  };
  globalThis.window = {};
  delete require.cache[out];
  const storage = require(out);
  const seed = basePayload();
  storage.setRestoredDataInMemory(seed);
  // إضافات كما تصل ذاكرة الشاشة من تحميل القاعدة (مجهول محفوظ حرفيًا)
  const mem = storage.loadData();
  for (const n of SECRET_NAMES) mem.customers[0][n] = secretVal('web', n);
  for (const n of INNOCENT_NAMES) mem.customers[0][n] = innocentVal('web', n);
  mem.license = { ...mem.license, activationCode: secretVal('web', 'lic-activationCode'),
    futureLicense: innocentVal('web', 'futureLicense') };
  mem.uiPreferences = { authHeader: secretVal('web', 'ui-authHeader'),
    futureUi: innocentVal('web', 'futureUi') };
  mem.futureTopLevel = { jwtValue: secretVal('web', 'top-jwtValue'),
    author: innocentVal('web', 'top-author') };
  mem.activationCode = secretVal('web', 'topsec-activationCode');
  const webSecrets = [...SECRET_NAMES.map((n) => secretVal('web', n)),
    secretVal('web', 'lic-activationCode'), secretVal('web', 'ui-authHeader'),
    secretVal('web', 'top-jwtValue'), secretVal('web', 'topsec-activationCode')];
  const fullWeb = storage.exportToJSON('full');
  for (const s of webSecrets) assert.ok(fullWeb.includes(s), 'كامل الواجهة فقد ' + s);
  const sanWeb = storage.exportToJSON('sanitized');
  assert.deepEqual(webSecrets.filter((s) => sanWeb.includes(s)), [],
    'تسريب منقّح الواجهة الاحتياطي');
  for (const n of INNOCENT_NAMES) {
    assert.ok(!sanWeb.includes(innocentVal('web', n)),
      'منقّح الواجهة أبقى مجهولًا ' + n);
  }
  assert.ok(!sanWeb.includes(innocentVal('web', 'top-author')),
    'منقّح الواجهة أبقى مجهولًا علويًا');
  const droppedWeb = JSON.parse(sanWeb).exportMeta.sanitizedDropped;
  assert.ok(droppedWeb.unknownNames.includes('customers.author')
    && droppedWeb.unknownNames.includes('futureTopLevel'),
    'تقرير سقوط الواجهة ناقص الأسماء');
  assert.ok(!sanWeb.includes(innocentVal('web', 'futureLicense'))
    && !sanWeb.includes(innocentVal('web', 'futureUi')),
    'إضافات ترخيص/واجهة خرجت في منقّح الواجهة');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
