/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * جذر المنقّح قائمة سماح بالمخطط المعروف فقط، لا قائمة حظر أسماء:
 *  - أي حقل مجهول/مستقبلي أيًّا كان اسمه (سرّي مخترع qqqVault9 أو بريء
 *    futureThing) يسقط من المنقّح نصيًا ومتدفقًا وأرشيفًا وواجهةً،
 *    في الكيان والبند والإعدادات والترخيص والواجهة والقسم العلوي
 *    والعمود والجدول وextra_json والأقسام المحفوظة وmeta.
 *  - السقوط يُسمّى: عدد + أسماء حقول في exportMeta/بيان الأرشيف، بلا قيم.
 *  - البريء المعروف بالمخطط ينجو بأرقامه، والكامل حرفي بكل المجهول.
 *  - نص التدقيق الحر: كل أسماء المحقّق السرية + عنوان مخترع سرّي الاسم
 *    تُحجب قيمها، والعنوان البريء الشبيه ينجو بقيمته.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٠+٣٠٠−١٠٠=٢٠٠، الربح ٣٠٠−٢٠٠=١٠٠.
 * ضوابط سلبية: منقّح قائمة الحظر القديم يسرّب الأسماء المخترعة،
 * وحجب النص القديم يسرّب العناوين الموسّعة — فيثبت أن الحارس يمسك
 * العيب الأصلي لا أنه أخضر بالصدفة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'san-allowlist-root' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };

// أسماء مخترعة: سرّية المعنى وبريئة — كلها خارج المخطط فتسقط منقّحة
const INVENTED = ['qqqVault9', 'zqxCredentialBlob', 'futureThing',
  'innocuousNote9', 'xCustomField', 'brandNewSetting9'];
const val = (where, name) => `V9-${where}-${name}`;
// أسماء المحقّق السرية في النص الحر
const AUDIT_SECRET_LABELS = ['pinHash', 'userPin', 'walletSeed', 'seedData',
  'activationCode', 'pairing_code', 'totpCode', 'mfa_code', 'twoFactorCode',
  'loginCode', 'verification_code', 'resetCode', 'authHeader',
  'authorizationValue', 'jwtValue', 'keystorePath', 'keyStoreAlias',
  'oauthCode', 'authenticationValue', 'auth_value', 'seedVarietyCode',
  'pinLocationCode', 'authorToken', 'qqqVault9Token', 'futureSecretThing'];

function payload() {
  const p = basePayload();
  const cust = { ...p.customers[0] };
  for (const n of INVENTED) cust[n] = val('cust', n);
  p.customers = [cust];
  p.invoices = [{ ...p.invoices[0],
    items: [{ ...p.invoices[0].items[0], qqqLine9: val('line', 'qqqLine9'),
      futureLineThing: val('line', 'futureLineThing') }],
    qqqInvoice9: val('inv', 'qqqInvoice9') }];
  p.settings = { ...p.settings, brandNewSetting9: val('set', 'brandNewSetting9'),
    qqqVault9: val('set', 'qqqVault9') };
  p.license = { activated: false, type: 'trial', machineId: '',
    qqqLicense9: val('lic', 'qqqLicense9') };
  p.uiPreferences = { darkMode: true, qqqUi9: val('ui', 'qqqUi9') };
  p.qqqTopSection9 = { inner: val('top', 'inner'), futureThing: val('top', 'futureThing') };
  p.futureWidgets9 = [{ id: 'w1', qqqWidget9: val('top', 'qqqWidget9') }];
  p.auditLogs = [{ ...p.auditLogs[0],
    // البريء بادئة قبل أول عنوان سرّي فينجو، وكل ذيل بعده يسقط
    details: `seedVariety: ${val('aud', 'seedVariety')}`
      + ` | pinLocation: ${val('aud', 'pinLocation')}`
      + ` | author: ${val('aud', 'author')} | `
      + AUDIT_SECRET_LABELS.map((n) => `${n}: ${val('aud', n)}`).join(' | ')
      + ' | سعر الشراء: 100 | التكلفة: 200' }];
  delete p.exportMeta;
  return p;
}
const ALL_UNKNOWN_VALUES = [
  ...INVENTED.map((n) => val('cust', n)),
  val('line', 'qqqLine9'), val('line', 'futureLineThing'),
  val('inv', 'qqqInvoice9'), val('set', 'brandNewSetting9'),
  val('set', 'qqqVault9'), val('lic', 'qqqLicense9'), val('ui', 'qqqUi9'),
  val('top', 'inner'), val('top', 'futureThing'), val('top', 'qqqWidget9')
];
const AUDIT_SECRET_VALUES = AUDIT_SECRET_LABELS.map((n) => val('aud', n));
function numbers(d) {
  const inv = d.invoices.reduce((s, i) => s + i.total, 0);
  const col = d.collections.reduce((s, c) => s + c.amount, 0);
  const stamped = d.invoices.flatMap((i) => i.items || [])
    .reduce((s, it) => s + it.quantity * (it.costAtSale || 0), 0);
  return { custBal: inv - col, profit: inv - stamped };
}

await test('ضابط سلبي: حظر الأسماء القديم يسرّب المخترع، وحجب النص القديم يسرّب الموسّع', () => {
  // منقّح ما قبل الجذر بمنطقه: قائمة حظر + مصنّف أسماء سرية
  const oldStrip = (v) => {
    if (Array.isArray(v)) return v.map(oldStrip);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (db.isSecretNamedKey(k) || /cost/i.test(k)) continue;
        out[k] = oldStrip(x);
      }
      return out;
    }
    return v;
  };
  const leaked = JSON.stringify(oldStrip(payload()));
  const leakedNames = ['qqqVault9', 'futureThing', 'innocuousNote9',
    'xCustomField', 'brandNewSetting9', 'qqqLine9', 'qqqTopSection9']
    .filter((n) => leaked.includes(val('cust', n)) || leaked.includes(n));
  assert.ok(leakedNames.length >= 5,
    'القديم لم يسرّب المخترع — الضابط لا يثبت العيب: ' + leakedNames.join(','));
  // حجب النص قبل التوسيع: قائمة عناوين ثابتة بلا مصنّف
  const oldLabel = 'purchasePrice|unitCost|costAtSale|totalCost|profitPassword|licenseCode|recoveryCode|pinCode|seedPhrase|apiKey|accessToken|secret|token';
  const oldRedact = (t) => t.replace(
    new RegExp('(' + oldLabel + '\\s*[:：]\\s*)([^\\s|،؛]+)', 'g'), '$1[محذوف]');
  const auditText = payload().auditLogs[0].details;
  const oldOut = oldRedact(auditText);
  const oldLeaked = AUDIT_SECRET_VALUES.filter((v) => oldOut.includes(v));
  assert.ok(oldLeaked.length >= 15,
    'حجب النص القديم سرّب ' + oldLeaked.length + ' فقط — راجع الضابط');
});

await test('استيراد + كامل حرفي: كل المجهول محفوظ والأرقام ٢٠٠/١٠٠', () => {
  const f = path.join(work, 'legacy.json');
  fs.writeFileSync(f, JSON.stringify(payload()));
  const res = db.importJsonFromFile(f, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  const full = db.exportJson({ mode: 'full' });
  for (const v of [...ALL_UNKNOWN_VALUES, ...AUDIT_SECRET_VALUES]) {
    assert.ok(full.includes(v), 'الكامل النصي فقد ' + v);
  }
  const fullFile = path.join(work, 'full.json');
  assert.equal(db.exportJsonToFile(fullFile, { mode: 'full' }).success, true);
  const fullRaw = fs.readFileSync(fullFile, 'utf8');
  for (const v of ALL_UNKNOWN_VALUES) {
    assert.ok(fullRaw.includes(v), 'الكامل المتدفق فقد ' + v);
  }
});

await test('منقّح نصي ومتدفق: لا مجهول ولا سرّ نصي، معروف ينجو، سقوط مسمّى بلا قيم', () => {
  for (const [label, raw] of [
    ['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', (() => {
      const file = path.join(work, 'sanitized.json');
      const r = db.exportJsonToFile(file, { mode: 'sanitized' });
      assert.equal(r.success, true, r.error || '');
      assert.ok(r.sanitizedDropped && r.sanitizedDropped.unknownCount > 0,
        'نتيجة المتدفق بلا تقرير سقوط');
      return fs.readFileSync(file, 'utf8');
    })()]
  ]) {
    for (const v of [...ALL_UNKNOWN_VALUES, ...AUDIT_SECRET_VALUES]) {
      assert.ok(!raw.includes(v), label + ' سرّب ' + v);
    }
    assert.ok(!raw.includes('costAtSale') && !raw.includes('purchasePrice'),
      label + ' سرّب تكلفة');
    // معروف بريء ينجو بأرقامه، وعنوان بريء في النص الحر ينجو بقيمته
    assert.ok(raw.includes('مزارع تجريبي') && raw.includes('INV-261102-0001'),
      label + ' أسقط معروفًا');
    assert.ok(raw.includes(val('aud', 'seedVariety'))
      && raw.includes(val('aud', 'pinLocation'))
      && raw.includes(val('aud', 'author')),
      label + ' حجب عنوانًا بريئًا في النص الحر');
    const dropped = JSON.parse(raw).exportMeta.sanitizedDropped;
    assert.ok(dropped && dropped.unknownCount >= INVENTED.length,
      label + ' تقرير السقوط ناقص العدد');
    for (const n of ['customers.qqqVault9', 'customers.futureThing',
      'invoices.qqqInvoice9', 'invoices.items.qqqLine9',
      'settings.brandNewSetting9', 'qqqTopSection9', 'futureWidgets9']) {
      assert.ok(dropped.unknownNames.includes(n),
        label + ' سقوط غير مسمّى: ' + n + ' في ' + dropped.unknownNames.join(','));
    }
    assert.ok(!JSON.stringify(dropped).includes('V9-'),
      label + ' تقرير السقوط حمل قيمًا');
  }
});

await test('أرشيف منقّح: عمود/جدول/extra/meta/محفوظ مجهول يسقط مسمّى، الحية سليمة', async () => {
  const live = db.liveDatabase();
  live.exec('ALTER TABLE customers ADD COLUMN qqq_vault9 TEXT');
  live.exec('ALTER TABLE products ADD COLUMN future_thing TEXT');
  live.exec(`UPDATE customers SET qqq_vault9 = '${val('col', 'qqq_vault9')}'`);
  live.exec(`UPDATE products SET future_thing = '${val('col', 'future_thing')}'`);
  live.exec('CREATE TABLE qqq_future_table9 (id TEXT, v TEXT)');
  live.exec(`INSERT INTO qqq_future_table9 VALUES ('x', '${val('tbl', 'qqq')}')`);
  live.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('qqq_meta9', '${val('meta', 'qqq_meta9')}')`);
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
  const archSecrets = [...ALL_UNKNOWN_VALUES, ...AUDIT_SECRET_VALUES,
    val('col', 'qqq_vault9'), val('col', 'future_thing'),
    val('tbl', 'qqq'), val('meta', 'qqq_meta9')];
  assert.deepEqual(archSecrets.filter((v) => allText.includes(v)), [],
    'تسريب في أرشيف منقّح');
  assert.ok(allText.includes(val('aud', 'seedVariety')),
    'أرشيف: عنوان بريء في التدقيق سقط');
  const dropped = arch.manifest.sanitizedDropped;
  assert.ok(dropped && dropped.unknownCount > 0, 'بيان الأرشيف بلا تقرير سقوط');
  for (const n of ['customers.qqq_vault9', 'products.future_thing',
    'table.qqq_future_table9', 'meta.qqq_meta9', 'preserved.qqqTopSection9',
    'customers.qqqVault9']) {
    assert.ok(dropped.unknownNames.includes(n),
      'سقوط أرشيف غير مسمّى: ' + n + ' في ' + dropped.unknownNames.join(','));
  }
  assert.ok((arch.warnings || []).some((w) => w.includes('مجهولًا')),
    'تحذير سقوط الأرشيف لا يصل للمحل');
  // الحية لم تُمسّ والأرقام ثابتة، والكامل بعدها حرفي
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  const fullAfter = db.exportJson({ mode: 'full' });
  for (const v of ALL_UNKNOWN_VALUES) {
    assert.ok(fullAfter.includes(v), 'الأرشيف مسّ الحية: ' + v);
  }
});

await test('واجهة احتياطية exportToJSON: نفس قائمة السماح، والكامل حرفي', async () => {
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
  storage.setRestoredDataInMemory(basePayload());
  const mem = storage.loadData();
  for (const n of INVENTED) mem.customers[0][n] = val('web', n);
  mem.qqqTopSection9 = { inner: val('web', 'inner') };
  mem.license = { ...mem.license, qqqLicense9: val('web', 'qqqLicense9') };
  mem.auditLogs[0].details = `seedVariety: ${val('webaud', 'seedVariety')} | `
    + AUDIT_SECRET_LABELS
      .map((n) => `${n}: ${val('webaud', n)}`).join(' | ');
  const fullWeb = storage.exportToJSON('full');
  for (const n of INVENTED) assert.ok(fullWeb.includes(val('web', n)), 'كامل الواجهة فقد ' + n);
  const sanWeb = storage.exportToJSON('sanitized');
  for (const n of INVENTED) {
    assert.ok(!sanWeb.includes(val('web', n)), 'منقّح الواجهة سرّب ' + n);
  }
  assert.ok(!sanWeb.includes(val('web', 'inner'))
    && !sanWeb.includes(val('web', 'qqqLicense9')), 'منقّح الواجهة سرّب علويًا/ترخيصًا');
  for (const n of AUDIT_SECRET_LABELS) {
    assert.ok(!sanWeb.includes(val('webaud', n)), 'منقّح الواجهة سرّب نصيًا ' + n);
  }
  assert.ok(sanWeb.includes(val('webaud', 'seedVariety')),
    'واجهة: عنوان بريء في النص الحر سقط');
  assert.ok(sanWeb.includes('مزارع تجريبي'), 'واجهة: معروف سقط');
  const dropped = JSON.parse(sanWeb).exportMeta.sanitizedDropped;
  assert.ok(dropped.unknownNames.includes('customers.qqqVault9')
    && dropped.unknownNames.includes('qqqTopSection9'),
    'تقرير سقوط الواجهة ناقص الأسماء');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
