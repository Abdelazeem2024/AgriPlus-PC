/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * بقايا منقّح Agri PC، المرآتان (electron/db.cjs + src/db/storage.ts)
 * وكل الأسطح (نصي/متدفق/أرشيف+لقطة/واجهة/إعادة استيراد):
 *  - ملكية/إضافة التكلفة بالتاء + أرقام عربية: تكلفته/تكلفتها١٢٣/
 *    تكلفتي/تكلفت الصنف/سعر تكلفته، وعبارة ملكية (كلمتها السر/
 *    بصمته الجهاز/عبارته الاسترداد/كلمة سرها) تُقطع من أولها.
 *  - رقم عربي داخل 2fa/enc/scrypt/a.p.i k3y أو مكان رقمه:
 *    ٢fa/f٢a/٢ f a/e١nc1/enc ١/e n c ١/scr١ypt/٥crypt/k٣y.
 *  - leet رمزي في الجزء الثاني المقسّم: pass w@rd/api k@y/
 *    a.p.i k@y/passw@rd/w@@rd/w@r@d — الرمز حرف مجهول أو فاصل،
 *    لا حرف ثابت (w@rd=word لا ward).
 *  - فاصل مقسّم أطول من ٣٢ (مسافات/نقاط/شرطات حتى ١٠٠٠) لا يحمي
 *    العنوان؛ حجب بريء مقسّم بفاصل طويل مقبول أمنيًا، والبريء
 *    غير المقسّم ينجو حرفيًا (low cost/seed variety/public key/
 *    public k@y/author name/secretary name/pass through/
 *    product code/كلمته طيبة/بصمته واضحة).
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح بلا سرّ
 * ولا ذيل والبادئة البريئة باقية، وإعادة الاستيراد بالرصيد نفسه.
 * ضوابط سلبية: منطق ما قبل الإصلاح (جذر تكلفه بلا تاء ملكية،
 * enc1/scrypt نقيان، leet ثابت @=a، فاصل مقسّم ≤٣٢) يسرّب كل
 * صنف، وضمّ برّي ساذج بلا فحص بريء يبتلع public k@y والبادئة.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-possessive-leet-split' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const SECRET_LABELS = [
  'تكلفته', 'تكلفتها', 'تكلفتي', 'تكلفتك', 'تكلفتنا', 'تكلفتهم',
  'تكلفتهن', 'تكلفتكم', 'وتكلفته', 'بتكلفتها', 'لتكلفته',
  'تكلفته١٢٣', 'تكلفتها١٢٣', 'تكلفتي١٢٣', '١٢٣تكلفته', 'تكلفت١ه',
  'تكلفتها۱۲۳', 'تكلفتها１２３', 'تكلفت الصنف', 'تكلفتا الصنف',
  'تكلفتان', 'سعر تكلفته', 'اجمالي تكلفتها', 'كلمت السر',
  'كلمتها السر', 'كلمة سرها', 'بصمته الجهاز', 'عبارته الاسترداد',
  '2fa', '٢fa', 'f٢a', '2f٤', '٢ f a', '2 f a', 'f ٢ a', '٢factor',
  'enc1', 'enc١', 'e١nc1', 'en١c', 'e١nc', '١enc١', 'enc ١',
  'enc-١', 'e n c ١', 'e.n.c.1', 'scrypt', 'scr١ypt', '٥crypt',
  'scrypt١٢٣', '١scrypt', 's c r y p t', 'a.p.i k3y', 'a.p.i k٣y',
  'api k٣y', 'ap١ key',
  'pass w@rd', 'api k@y', 'a.p.i k@y', 'passw@rd', 'p@ssw@rd',
  'license c@de', 'unit c@st', 'access t@ken', 'pass w1rd',
  'api k9y', 'pass w#rd', 'pass w@@rd', 'pass w@r@d',
  'pass' + ' '.repeat(33) + 'word',
  'pass' + '.'.repeat(33) + 'word',
  'pass' + '-'.repeat(40) + 'word',
  'a' + '.'.repeat(33) + 'p.i key',
  'api' + ' '.repeat(100) + 'key',
  'c' + ' '.repeat(33) + 'o s t',
  'pass' + ' '.repeat(1000) + 'word',
  'التكل' + ' '.repeat(33) + 'فة',
  'license' + ' '.repeat(40) + 'code',
  'unit' + ' '.repeat(40) + 'cost',
  'pass' + ' '.repeat(33) + 'w@rd'
];
const INNOCENT = [
  'low cost item9', 'seed variety wheat9', 'pin location gate9',
  'public key shown9', 'public k3y shown9', 'public k@y shown9',
  'author name Ahmed9', 'secretary name Sara9', 'costume party9',
  'profitable season9', 'pass through gate9', 'product code 123',
  'product c0de 123', 'word count 5', 'api documentation page9',
  'key location gate9', 'سرعة١٢٣ عالية', 'الأسرة١٢٣ كبيرة',
  'كلمته طيبة', 'بصمته واضحة', 'عبارته جميلة', 'سعرها معروف',
  'الكمية ٥ عبوات', 'name: Ahmed9; quantity: 5',
  'contact a@b.com', 'fa note9', 'enc note9',
  'وقت التسليم الخميس', 'سلامتك يا بطل'
];

await test('ضوابط سلبية: قبل الإصلاح يسرّب كل صنف، والساذج يبتلع البريء', () => {
  // منطق ما قبل الإصلاح بأصنافه: جذر عربي بلا تاء ملكية، علامة
  // نقية فقط، leet ثابت @=a فيعطي ward/kay، فاصل مقسّم ≤٣٢.
  const oldRedact = (t) => {
    if (/(تكلفه|التكلفه|enc1|scrypt|password|api key|2fa)\s*[:：]/.test(t)) {
      return t.replace(/(تكلفه|التكلفه|enc1|scrypt|password|api key|2fa).*$/,
        '[محذوف]');
    }
    if (/[^a-z]{33,}/i.test(t)) return t;
    const joined = t.toLowerCase().replace(/@/g, 'a')
      .replace(/[^a-z]/g, '');
    return /password|apikey/.test(joined) ? '[محذوف]' : t;
  };
  for (const leak of ['تكلفتها١٢٣: alpha9 beta9',
    'e١nc1: alpha9 beta9', 'scr١ypt: alpha9 beta9',
    'f٢a: alpha9 beta9', 'pass w@rd: alpha9 beta9',
    'api k@y: alpha9 beta9',
    'pass' + ' '.repeat(33) + 'word: alpha9 beta9']) {
    assert.ok(oldRedact(leak).includes('alpha9')
      || oldRedact(leak).includes('beta9'),
      'القديم لم يسرّب: ' + JSON.stringify(leak));
    assert.ok(!redact(leak).includes('alpha9')
      && !redact(leak).includes('beta9'),
      'الجديد سرّب: ' + JSON.stringify(leak) + ' => ' + redact(leak));
  }
  // ضمّ برّي ساذج: أي رمز = حرف وأي key سرّية، فيبتلع البريء
  // والبادئة؛ الجديد يفحص البريء أولًا ويقطع من العنوان وحده.
  const naiveWild = (t) => (/k.y|password|apikey/.test(
    t.toLowerCase().replace(/[^a-z@]/g, '')) ? '[محذوف]' : t);
  assert.equal(naiveWild('public k@y shown9'), '[محذوف]',
    'الساذج لم يبتلع البريء — الضابط لا يثبت العيب');
  assert.equal(redact('public k@y shown9'), 'public k@y shown9');
  assert.equal(redact('innPrefix9; pass w@rd: alpha9'),
    'innPrefix9; [محذوف]');
  assert.equal(redact('innPrefix9; api k@y: alpha9'),
    'innPrefix9; [محذوف]');
});

await test('مصفوفة بقايا × بادئة وذيل: قطع جذري والبادئة تنجو', () => {
  let n = 0;
  for (const label of SECRET_LABELS) {
    const input = 'innPrefix9; ' + label + ': alpha9 beta9 | name: tail9';
    assert.equal(redact(input), 'innPrefix9; [محذوف]',
      'تسريب/قطع غير جذري: ' + JSON.stringify(input)
      + ' => ' + redact(input));
    n++;
  }
  assert.equal(n, SECRET_LABELS.length);
  for (const sep of [': ', '=', ' | ', '; ', ' ', '\t', '\n']) {
    for (const label of ['تكلفتها١٢٣', 'pass w@rd', 'api k@y',
      'pass' + ' '.repeat(33) + 'word']) {
      const out = redact('innPrefix9; ' + label + sep
        + 'alpha9 beta9; name: tail9');
      assert.equal(out, 'innPrefix9; [محذوف]',
        'فاصل سرّب: ' + JSON.stringify(label + sep) + ' => ' + out);
    }
  }
  // حجب بريء مقسّم بفاصل طويل مقبول أمنيًا (لا يُشترط نجاته)
  assert.ok(!redact('low' + ' '.repeat(40) + 'cost item9')
    .includes('item9'), 'مقسّم طويل لم يُحجب');
});

await test('بريء غير مقسّم حرفيًا وذيل سرّي بعده يُقطع من عنده', () => {
  for (const s of INNOCENT) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + JSON.stringify(s)
      + ' => ' + redact(s));
  }
  assert.equal(redact('low cost item9; تكلفتها١٢٣ alpha9'),
    'low cost item9; [محذوف]');
  assert.equal(redact('seed variety wheat9; pass w@rd: alpha9'),
    'seed variety wheat9; [محذوف]');
  assert.equal(redact('public key shown9; api k@y alpha9'),
    'public key shown9; [محذوف]');
});

const SECRET_VALUES = ['secPossCust9', 'secPossProd9', 'secPossInv9',
  'secPossSet9', 'secPossAudit9', 'secPossRep9', 'secPossCat9',
  'secPossPath9', 'secPossErr9'];
const TAIL_VALUES = ['tailPossCust9', 'tailPossProd9', 'tailPossInv9',
  'tailPossSet9', 'tailPossAudit9', 'tailPossRep9', 'tailPossCat9',
  'tailPossPath9', 'tailPossErr9'];
const INNOCENT_VALUES = ['innPossCust9', 'innPossProd9', 'innPossInv9',
  'innPossSet9', 'innPossAudit9', 'innPossRep9', 'innPossCat9',
  'innPossPath9', 'innPossErr9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = 'innPossCust9; تكلفتها١٢٣: secPossCust9'
    + ' | name: tailPossCust9';
  p.products[0].company = 'innPossProd9; pass w@rd: secPossProd9'
    + ' | name: tailPossProd9';
  p.invoices[0].notes = 'innPossInv9; api k@y: secPossInv9'
    + ' | name: tailPossInv9';
  p.settings.address = 'innPossSet9؛ e١nc1: secPossSet9'
    + '؛ name: tailPossSet9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innPossAudit9; pass' + ' '.repeat(40)
      + 'word: secPossAudit9 | name: tailPossAudit9' }];
  p.representatives = [{ id: 'r1', name: 'مندوب تجريبي', phone: '',
    company: 'innPossRep9; scr١ypt: secPossRep9 | name: tailPossRep9',
    region: '', notes: 'low cost item9',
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

await test('أرشيف منقّح: لقطة وتفضيلات بلا بقايا/ذيل والحية سليمة', async () => {
  const archPath = path.join(work, 'san.agpbackup');
  const arch = await backupArchive.createBackupArchive(
    { dbMod: db, licenseMod: { getMachineId: () => 'PROBE_MACHINE' },
      userDataDir: userData, appVersion: '1.7.67' },
    { destFilePath: archPath, mode: 'sanitized', reason: 'guard',
      uiPreferences: { darkMode: true,
        expenseCustomCategories: ['innPossCat9; api k@y: secPossCat9'
          + ' | name: tailPossCat9'] },
      backupConfig: { enabled: true,
        backupPath: 'D:\\innPossPath9\\pass w@rd: secPossPath9'
          + ' | name: tailPossPath9',
        lastError: 'innPossErr9؛ تكلفتها١٢٣: secPossErr9'
          + '؛ name: tailPossErr9' } });
  assert.ok(arch && arch.success !== false,
    'إنشاء الأرشيف: ' + JSON.stringify(arch && arch.error));
  const zipUtil = require(path.join(process.cwd(), 'electron', 'zipUtil.cjs'));
  const entries = zipUtil.readZipArchive(fs.readFileSync(archPath));
  const textEntries = [...entries.entries()]
    .filter(([n]) => !n.endsWith('.db'))
    .map(([, d]) => d.toString('utf8')).join('\n');
  assertSurfaces(textEntries, 'أرشيف نص/بيان',
    ['secPossCat9', 'tailPossCat9', 'secPossPath9', 'tailPossPath9',
      'secPossErr9', 'tailPossErr9'],
    ['innPossCat9', 'innPossPath9', 'innPossErr9']);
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
  assert.ok(JSON.stringify(db.loadAllData()).includes('secPossCust9'),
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
