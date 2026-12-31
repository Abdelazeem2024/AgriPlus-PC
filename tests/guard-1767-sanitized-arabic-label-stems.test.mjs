/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * النص الحر في المنقّح: جذور عربية سرّية على مستوى الكلمة
 * (رمز/كود/سر/سري/مفتاح/مرور/دخول/تحقق/استرجاع/ربط + pwd)
 * بصيغها (الرمز/رمزي/أكواد/أسرار/مفاتيح/للدخول/السرّي)،
 * بفواصل : = هو/هي/سطر جديد/; ؛ , ، — سياسة جذرية: أول عنوان
 * سرّي يقطع الحقل من عنده لنهايته، والبادئة البريئة وحدها تنجو،
 * في كل سطح:
 * منقّح نصي ومتدفق، أرشيف منقّح (لقطة + تفضيلات + بيان)،
 * منقّح الواجهة، واستيراد المنقّح ثم إعادة قراءته.
 * البريء الشبيه ينجو حرفيًا: seedVariety/author/pinLocation/
 * secretary/authority/variety وملاحظات عربية عادية بلا جذر
 * سرّي (ومنها سرعة/أسرة/كسر/مسرح — substring ساذج كان يبتلعها).
 * الكامل حرفي بكل قيمة. أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠)
 * تكلفتها ٢٠٠، تحصيل ١٠٠، رصيد العميل ٢٠٠، الربح ١٠٠.
 * ضوابط سلبية: الحجب القديم (عبارات محددة + : فقط) يسرّب
 * الجذور والفواصل وpwd وذيل ما بعد ؛، والحجب الساذج
 * بالاحتواء الجزئي يبتلع البريء — فيثبت أن الحارس يمسك العيبين.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'ar-stems' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const STEM_LABELS = ['رمز', 'الرمز', 'رمز الدخول', 'رمزي', 'كود', 'الكود',
  'كودك', 'أكواد', 'سر', 'السري', 'سرية', 'السرّي', 'أسرار', 'مفتاح',
  'المفتاح', 'مفاتيح', 'مرور', 'المرور', 'دخول', 'بيانات الدخول',
  'للدخول', 'تحقق', 'رقم التحقق', 'استرجاع', 'رمز الاسترجاع', 'ربط',
  'بيانات الربط', 'pwd', 'PWD', 'userPwd'];
const SEPARATORS = [': ', ' = ', ' هو ', '\n', '؛ ', '; ', ', ', '، ', ' - '];
const INNOCENT = [
  'seedVariety: قمح بلدي',
  'author: أحمد محمد',
  'pinLocation: عند البوابة الشمالية',
  'secretary: منى سامي',
  'authority: إدارة المحل',
  'variety: قمح بلدي',
  'seed variety: قمح بلدي',
  'pin location: عند البوابة',
  'ملاحظة: التسليم يوم الخميس بعد الظهر عند المخزن',
  'العميل طلب تأجيل التسليم إلى الأسبوع القادم',
  'التسليم يوم الخميس، بعد الظهر عند المخزن',
  'التسليم: يوم الخميس؛ الكمية: ٥ عبوات، الصنف: سماد يوريا',
  'سرعة التسليم: عالية جدا',
  'الأسرة: خمسة أفراد',
  'كسر: في العبوة الخارجية',
  'المسرح: قاعة كبيرة',
  'ارتباط الفاتورة: بالعميل أحمد',
  'فاتورة مربوطة: بالتحصيل السابق',
  'الكمية 5',
  'quantity 5'
];

await test('ضوابط سلبية: القديم يسرّب الجذر/الفاصل/pwd/الذيل، والساذج يبتلع البريء', () => {
  const oldRedact = (t) => t.replace(
    /(password|api key|كلمة المرور|كود التفعيل)\s*[:：]\s*([^\s|،؛]+)/gi,
    '$1: [محذوف]');
  for (const leak of ['رمز: alpha9 beta9', 'كلمة المرور؛ alpha9 beta9',
    'password, alpha9 beta9', 'pwd: alpha9 beta9',
    'password: alpha9; beta9 gamma9']) {
    assert.ok(oldRedact(leak).includes('alpha9') || oldRedact(leak).includes('beta9'),
      'القديم لم يسرّب: ' + leak);
    assert.ok(!redact(leak).includes('alpha9') && !redact(leak).includes('beta9'),
      'الجديد سرّب: ' + leak + ' => ' + redact(leak));
  }
  const naive = (t) => t.replace(
    /(seed|pin|auth|secret|سر)[^:]*:[^|]*/gi, '[محذوف]');
  for (const innocent of ['seedVariety: قمح بلدي', 'secretary: منى سامي',
    'authority: إدارة المحل', 'سرعة التسليم: عالية جدا']) {
    assert.notEqual(naive(innocent), innocent,
      'الساذج لم يبتلع البريء: ' + innocent);
    assert.equal(redact(innocent), innocent, 'الجديد ابتلع بريئًا: ' + innocent);
  }
});

await test('مصفوفة جذور × فواصل × ذيل: قطع من العنوان', () => {
  let n = 0;
  for (const label of STEM_LABELS) {
    for (const sep of SEPARATORS) {
      const value = 'alpha9 beta9 gamma9';
      const out = redact(label + sep + value + ' | seedVariety: قمح بلدي');
      assert.ok(!out.includes('alpha9') && !out.includes('beta9')
        && !out.includes('gamma9'),
        label + JSON.stringify(sep) + ' سرّب الذيل: ' + out);
      assert.ok(!out.includes('قمح بلدي'),
        label + JSON.stringify(sep) + ' ذيل بعد العنوان نجا: ' + out);
      n++;
    }
  }
  assert.equal(n, STEM_LABELS.length * SEPARATORS.length);
  // ذيل يعبر فاصلًا داخليًا حتى حقل مسمّى، بكل أنواع الفواصل
  for (const inner of ['; ', '؛ ', ', ', '، ', '\n']) {
    const out = redact('رمز: alpha9' + inner + 'beta9 gamma9'
      + (inner === '\n' ? '\n' : inner) + 'العميل: أحمد محمد');
    assert.ok(!out.includes('alpha9') && !out.includes('beta9'),
      'ذيل عبر ' + JSON.stringify(inner) + ' سرّب: ' + out);
    assert.ok(!out.includes('أحمد محمد'),
      'ذيل بعد ' + JSON.stringify(inner) + ' نجا: ' + out);
  }
  // مقتبس + ذيل، وJSON عربي، ورقم بلا فاصل
  assert.ok(!redact('password: "quoted9 phrase" extra9 tail | author: أحمد')
    .includes('extra9'));
  assert.equal(redact('{"رمز الدخول": "AB12 CD34", "العميل": "أحمد"}'),
    '[محذوف]');
  assert.equal(redact('{"العميل": "أحمد", "رمز الدخول": "AB12 CD34"}'),
    '{"العميل": "أحمد", [محذوف]');
  assert.equal(redact('رمز 123456'), '[محذوف]');
  assert.equal(redact('pwd 123456'), '[محذوف]');
  // عنوان سرّي ولو قيمته فارغة يقطع من عنده
  assert.equal(redact('رمز:\nالعميل: أحمد'), '[محذوف]');
  assert.equal(redact('رمز؛ العميل: أحمد'), '[محذوف]');
  assert.equal(redact('العميل: أحمد | رمز: alpha9'),
    'العميل: أحمد | [محذوف]');
});

await test('بريء حرفيًا: شبيه إنجليزي وملاحظات عربية بلا جذر سرّي', () => {
  for (const innocent of INNOCENT) {
    assert.equal(redact(innocent), innocent, 'تغيّر بريء: ' + innocent);
  }
  assert.equal(db.isSecretNamedKey('pwd'), true);
  assert.equal(db.isSecretNamedKey('userPwd'), true);
  for (const benign of ['seedVariety', 'author', 'pinLocation', 'secretary',
    'authority', 'variety']) {
    assert.equal(db.isSecretNamedKey(benign), false, benign + ' صار سرّيًا');
  }
});

const SECRET_VALUES = ['ramz9 alpha tail', 'code9 beta tail', 'serr9 gamma tail',
  'key9 delta tail', 'pwd9 epsilon tail', 'path9 zeta tail',
  'error9 eta tail', 'cat9 theta tail', 'audit9 iota tail'];
function payload() {
  const p = basePayload();
  p.settings.name = 'محل النور | seedVariety: قمح بلدي | رمز: ramz9 alpha tail';
  p.customers[0].notes = 'seedVariety: قمح بلدي | كود؛ code9 beta tail';
  p.products[0].company = 'شركة النور | author: أحمد محمد | سر, serr9 gamma tail';
  p.products[0].notes = 'ملاحظة: التسليم يوم الخميس بعد الظهر';
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'pinLocation: عند البوابة الشمالية\nمفتاح\nkey9 delta tail',
    region: '', notes: 'secretary: منى سامي | authority: إدارة المحل',
    createdAt: p.customers[0].createdAt,
    updatedAt: p.customers[0].createdAt, openingBalance: 0 }];
  p.invoices[0].notes = 'variety: قمح بلدي | pwd: pwd9 epsilon tail';
  p.auditLogs = [{ ...p.auditLogs[0], action: 'استرجاع: audit9 iota tail',
    details: 'العميل: أحمد محمد | بيانات الربط، audit9 iota tail' }];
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

await test('تجهيز + كامل حرفي + منقّح نصي/متدفق بلا تسريب والأرقام ٢٠٠/١٠٠', () => {
  const f = path.join(work, 'in.json');
  fs.writeFileSync(f, JSON.stringify(payload()));
  const res = db.importJsonFromFile(f, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });

  const full = db.exportJson({ mode: 'full' });
  for (const v of ['ramz9 alpha tail', 'code9 beta tail', 'serr9 gamma tail',
    'key9 delta tail', 'pwd9 epsilon tail', 'audit9 iota tail']) {
    assert.ok(full.includes(v), 'كامل فقد حرفيًا: ' + v);
  }
  const sanText = db.exportJson({ mode: 'sanitized' });
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success, true);
  const sanStream = fs.readFileSync(sanFile, 'utf8');
  for (const [label, raw] of [['نصي', sanText], ['متدفق', sanStream]]) {
    for (const v of SECRET_VALUES) {
      assert.ok(!raw.includes(v), label + ' منقّح سرّب: ' + v);
    }
    for (const innocent of ['قمح بلدي', 'أحمد محمد', 'عند البوابة الشمالية',
      'منى سامي', 'إدارة المحل', 'التسليم يوم الخميس']) {
      assert.ok(raw.includes(innocent), label + ' منقّح أسقط بريئًا: ' + innocent);
    }
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('أرشيف منقّح: لقطة وتفضيلات وبيان بلا جذور مسرّبة، والحية لم تُمسّ', async () => {
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['تحقق؛ cat9 theta tail'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\رمز: path9 zeta tail',
        lastError: 'pwd, error9 eta tail',
        lastBackupFile: 'دخول: path9 zeta tail',
        lastBackupStatus: 'ربط؛ error9 eta tail' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  for (const v of SECRET_VALUES) {
    assert.ok(!textEntries.includes(v), 'أرشيف سرّب في نص/بيان: ' + v);
  }
  const snapPath = path.join(work, 'snap.db');
  const dbEntry = [...entries.entries()].find(([n]) => n.endsWith('.db'));
  assert.ok(dbEntry, 'أرشيف بلا قاعدة');
  fs.writeFileSync(snapPath, dbEntry[1]);
  const { DatabaseSync } = await import('node:sqlite');
  const snap = new DatabaseSync(snapPath, { readOnly: true });
  const dump = ['customers', 'products', 'representatives', 'invoices',
    'audit_logs', 'settings'].map((t) => {
    try {
      return JSON.stringify(snap.prepare('SELECT * FROM ' + t).all());
    } catch { return ''; }
  }).join('\n');
  for (const v of SECRET_VALUES) {
    assert.ok(!dump.includes(v), 'لقطة أرشيف سرّبت: ' + v);
  }
  for (const innocent of ['قمح بلدي', 'أحمد محمد', 'منى سامي']) {
    assert.ok(dump.includes(innocent), 'لقطة أسقطت بريئًا: ' + innocent);
  }
  snap.close();
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  assert.ok(JSON.stringify(db.loadAllData()).includes('ramz9 alpha tail'),
    'القاعدة الحية مُسّت بالتنقيح');
});

await test('واجهة: كامل حرفي ومنقّح بلا جذور/فواصل مسرّبة والبريء ينجو', async () => {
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
  const fullWeb = storage.exportToJSON('full', { darkMode: true });
  assert.ok(fullWeb.includes('ramz9 alpha tail')
    && fullWeb.includes('pwd9 epsilon tail'), 'كامل الواجهة فقد حرفيًا');
  const sanWeb = storage.exportToJSON('sanitized', { darkMode: true });
  for (const v of SECRET_VALUES) {
    assert.ok(!sanWeb.includes(v), 'منقّح الواجهة سرّب: ' + v);
  }
  for (const innocent of ['قمح بلدي', 'أحمد محمد', 'عند البوابة الشمالية',
    'منى سامي', 'إدارة المحل']) {
    assert.ok(sanWeb.includes(innocent), 'منقّح الواجهة أسقط بريئًا: ' + innocent);
  }
});

await test('استيراد المنقّح وإعادة قراءته: لا سرّ يرجع، رصيد العميل ٢٠٠، البريء باقٍ', () => {
  const sanFile = path.join(work, 'san.json');
  const res = db.importJsonFromFile(sanFile, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const data = db.loadAllData();
  const raw = JSON.stringify(data);
  for (const v of SECRET_VALUES) {
    assert.ok(!raw.includes(v), 'بعد استيراد المنقّح رجع سرّ: ' + v);
  }
  assert.ok(raw.includes('قمح بلدي') && raw.includes('أحمد محمد'),
    'بعد الاستيراد سقط بريء');
  assert.equal(numbers(data).custBal, 200);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
