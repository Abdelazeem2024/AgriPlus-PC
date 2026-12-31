/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * فواصل منقّح Agri PC في المرآتين (electron/db.cjs + src/db/storage.ts):
 *  - سياسة جذرية: أول عنوان سرّي يقطع الحقل من عنده لنهايته، ولا
 *    ينجو إلا البادئة البريئة قبله (name: Ahmed; cost=alpha; quantity
 *    تبقى بادئتها ويسقط كل ما بعد cost). لا حفظ ذيل بعد العنوان بأي
 *    فاصل (= أو | أو ; أو فاصلة أو سطر أو NBSP أو قوس).
 *  - مسافة غير فاصلة NBSP وقوس مزدوج [[name]] ومركّب low-cost123
 *    بريئة حرفيًا ما لم يسبقها عنوان سرّي في الحقل نفسه، وذيل سرّي
 *    بعد المركّب (low-cost123 profit:) يُقطع من العنوان.
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي نصيًا ومتدفقًا وواجهةً،
 * والمنقّح نصي/متدفق/أرشيف .agpbackup/واجهة بلا سرّ والبريء باقٍ،
 * وإعادة استيراد المنقّح بالرصيد نفسه وبلا سرّ راجع.
 * ضوابط سلبية: وصف قديم يعبر =، وفاصل قديم بلا |، ومسافة قديمة
 * [space/tab] تفوّت NBSP، وقوس قديم مفرد يفسد [[name]]، ومركّب
 * قديم بلا لاحقة أرقام يفوّت low-cost123 — فيثبت أن الحارس يمسك العيب.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, backupArchive, userData, work } =
  loadArchiveModule({ tag: 'san-equals-pipe' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;
const NB = '\u00A0';

await test('ضوابط سلبية: القديم يسرّب =/; و| ويفسد NBSP/القوس/low-cost123', () => {
  // وصف العنوان القديم لا يستثني = فيبتلع القيمة حتى ;
  const oldHead = /^cost(?:[^:|،؛,;\n]{0,40}?);/;
  const oldMatch = oldHead.exec('cost=alpha9; name: Ahmed9');
  assert.ok(oldMatch && oldMatch[0].includes('alpha9'),
    'القديم لم يبتلع alpha في العنوان — الضابط لا يثبت العيب');
  assert.equal(redact('cost=alpha9; name: Ahmed9'), '[محذوف]');
  assert.equal(redact('name: Ahmed9; cost=alpha9; quantity: 5'),
    'name: Ahmed9; [محذوف]');
  // فاصل العنوان القديم بلا شرطة عمودية
  const oldSep = /^cost\s*[:：=;؛,،]\s*(\S+)/;
  assert.ok(!oldSep.test('cost|alpha9|name: Ahmed9'),
    'القديم أمسك فاصل | — الضابط لا يثبت العيب');
  assert.equal(redact('cost|alpha9|name: Ahmed9'), '[محذوف]');
  assert.equal(redact('cost | alpha9 | name: Ahmed9'), '[محذوف]');
  // مسافة الحقل التالي القديمة space/tab فقط تفوّت NBSP
  assert.ok(!/[ \t]name:/.test('alpha9' + NB + 'name: Ahmed9'),
    'القديم أمسك NBSP — الضابط لا يثبت العيب');
  assert.equal(redact('cost: alpha9' + NB + 'name: Ahmed9'), '[محذوف]');
  // قوس قديم مفرد: أول ] يغلق فيبقى عنوانه [name غير صالح
  const oldLabel = '[[name]]'.slice(1, '[[name]]'.indexOf(']'));
  assert.equal(oldLabel, '[name');
  assert.equal(redact('cost: alpha9 [[name]]: Ahmed9'), '[محذوف]');
  // مركّب بريء قديم بلا لاحقة أرقام
  const oldCompound =
    /\b(?:low[\s_-]+costs?|cost[\s_-]+effective(?:ly|ness)?)\b/i;
  assert.ok(!oldCompound.test('low-cost123'),
    'القديم حمى low-cost123 — الضابط لا يثبت العيب');
  assert.equal(redact('low-cost123: item9'), 'low-cost123: item9');
});

await test('يساوي ثم ;/،/سطر: قطع من العنوان والذيل يسقط', () => {
  const cases = [
    ['cost=alpha9; name: Ahmed9', 'name: Ahmed9'],
    ['cost=alpha9, name: Ahmed9', 'name: Ahmed9'],
    ['cost=alpha9\nname: Ahmed9', 'name: Ahmed9'],
    ['cost=alpha9; quantity: 5', 'quantity: 5'],
    ['cost=alpha9; seedVariety: wheat9', 'seedVariety: wheat9'],
    ['cost=alpha9; العميل: أحمد9', 'العميل: أحمد9'],
    ['cost = alpha9 ; name: Ahmed9', 'name: Ahmed9'],
    ['cost= alpha9; name: Ahmed9', 'name: Ahmed9'],
    ['pwd=alpha9؛ name: Ahmed9', 'name: Ahmed9'],
    ['profit=alpha9، name: Ahmed9', 'name: Ahmed9'],
    ['cost=alpha9 beta9; name: Ahmed9', 'name: Ahmed9'],
    ['cost=alpha9;name: Ahmed9', 'name: Ahmed9'],
    ['unitCost=alpha9; name: Ahmed9', 'name: Ahmed9'],
    ['cost123=alpha9; name: Ahmed9', 'name: Ahmed9'],
    ['الربح=alpha9; العميل: أحمد9', 'العميل: أحمد9'],
    ['cost=alpha9; unknownfield: keep9', 'unknownfield: keep9'],
    ['cost=alpha9; profit: beta9; name: Ahmed9', 'name: Ahmed9'],
    ['cost total = 500', null],
    ['profit after expenses = 500', null]
  ];
  for (const [input, innocent] of cases) {
    const out = redact(input);
    assert.ok(!out.includes('alpha9') && !out.includes('beta9')
      && !out.includes('500'),
      'سرّب: ' + JSON.stringify(input) + ' => ' + out);
    if (innocent) assert.ok(!out.includes(innocent),
      'ذيل بعد العنوان نجا: ' + JSON.stringify(input) + ' => ' + out);
  }
  for (const s of ['name=Ahmed9; quantity: 5',
    'seedVariety=wheat9; name: Ahmed9']) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + s + ' => ' + redact(s));
  }
});

await test('شرطة عمودية فاصل سرّي وبريء بكل مسافاتها', () => {
  const cases = [
    ['cost|alpha9', null],
    ['cost|alpha9|name: Ahmed9', 'name: Ahmed9'],
    ['cost | alpha9 | name: Ahmed9', 'name: Ahmed9'],
    ['cost| alpha9 name: Ahmed9', 'name: Ahmed9'],
    ['pwd|alpha9; name: Ahmed9', 'name: Ahmed9'],
    ['profit|alpha9, name: Ahmed9', 'name: Ahmed9'],
    ['cost123|alpha9|quantity: 5', 'quantity: 5'],
    ['unitCost|alpha9|name: Ahmed9', 'name: Ahmed9'],
    ['الربح|alpha9|العميل: أحمد9', 'العميل: أحمد9'],
    ['cost||alpha9||name: Ahmed9', 'name: Ahmed9'],
    ['cost| alpha9 | profit | beta9 | name: Ahmed9', 'name: Ahmed9'],
    ['note|cost|alpha9|name: Ahmed9', 'name: Ahmed9'],
    ['cost total | 500', null],
    ['profit after expenses | 500', null],
    ['cost: alpha9 name|Ahmed9', 'name|Ahmed9'],
    ['cost=alpha9; name|Ahmed9', 'name|Ahmed9']
  ];
  for (const [input, innocent] of cases) {
    const out = redact(input);
    assert.ok(!out.includes('alpha9') && !out.includes('beta9')
      && !out.includes('500'),
      'سرّب: ' + JSON.stringify(input) + ' => ' + out);
    if (innocent) assert.ok(!out.includes(innocent),
      'ذيل بعد العنوان نجا: ' + JSON.stringify(input) + ' => ' + out);
  }
  for (const s of ['name|Ahmed9', 'seedVariety|wheat9',
    'seed variety|wheat9', 'customer name|Ahmed9']) {
    assert.equal(redact(s), s, 'تغيّر بريء: ' + s + ' => ' + redact(s));
  }
});

await test('NBSP بريء حرفيًا وذيل بعد العنوان يسقط', () => {
  for (const s of ['name:' + NB + 'Ahmed9', 'name' + NB + 'Ahmed9',
    'customer' + NB + 'name: Ahmed9', 'seed' + NB + 'variety: wheat9',
    'seed' + NB + 'variety' + NB + 'wheat9',
    'author' + NB + 'name' + NB + 'Ahmed9',
    'seedVariety:' + NB + 'wheat9', 'low' + NB + 'cost: item9',
    'quantity' + NB + '5', 'العميل:' + NB + 'أحمد9']) {
    assert.equal(redact(s), s,
      'تغيّر بريء NBSP: ' + JSON.stringify(s) + ' => ' + redact(s));
  }
  const cases = [
    'cost: alpha9' + NB + 'name: Ahmed9',
    'cost alpha9' + NB + 'name: Ahmed9',
    'cost:' + NB + 'alpha9' + NB + 'name:' + NB + 'Ahmed9',
    'cost' + NB + 'alpha9' + NB + 'name: Ahmed9',
    'cost=alpha9;' + NB + 'name: Ahmed9',
    'cost|alpha9|' + NB + 'name: Ahmed9',
    'cost' + NB + '|' + NB + 'alpha9' + NB + 'name: Ahmed9',
    'cost: alpha9;' + NB + 'name: Ahmed9',
    'cost: alpha9,' + NB + 'name: Ahmed9',
    'cost: alpha9' + NB + 'customer' + NB + 'name: Ahmed9',
    'cost: alpha9' + NB + 'seed' + NB + 'variety: wheat9',
    'cost: alpha9' + NB + 'العميل: أحمد9'
  ];
  for (const input of cases) {
    const out = redact(input);
    assert.ok(!out.includes('alpha9'),
      'سرّب NBSP: ' + JSON.stringify(input) + ' => ' + out);
    assert.ok(!out.includes('Ahmed9') && !out.includes('wheat9')
      && !out.includes('أحمد9'),
      'ذيل NBSP بعد العنوان نجا: ' + JSON.stringify(input) + ' => ' + out);
  }
  assert.ok(!redact('cost' + NB + 'total: 500').includes('500'));
  assert.ok(!redact('profit' + NB + 'after' + NB + 'expenses: 500')
    .includes('500'));
});

await test('قوس مزدوج بريء ينجو وسرّي يُحجب', () => {
  for (const s of ['[[name]]: Ahmed9', '[[name]] Ahmed9',
    '[[customer name]]: Ahmed9', '[[seed variety]]: wheat9',
    '[[costume]]: keep9', '((name)): Ahmed9', '{{name}}: Ahmed9',
    '[[name]]|Ahmed9']) {
    assert.equal(redact(s), s, 'تغيّر بريء قوس: ' + s + ' => ' + redact(s));
  }
  const cases = [
    ['cost: alpha9 [[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['cost: alpha9 [[name]] Ahmed9', '[[name]] Ahmed9'],
    ['cost alpha9 [[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['[[cost]]: alpha9 name: Ahmed9', 'name: Ahmed9'],
    ['[[cost]] alpha9 name: Ahmed9', 'name: Ahmed9'],
    ['cost: [[alpha9]] name: Ahmed9', 'name: Ahmed9'],
    ['cost: alpha9 ((name)): Ahmed9', '((name)): Ahmed9'],
    ['cost: alpha9 {{name}}: Ahmed9', '{{name}}: Ahmed9'],
    ['cost: alpha9 [[unknown]]: keep9', '[[unknown]]: keep9'],
    ['cost: alpha9[[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['cost: alpha9;[[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['cost: alpha9,[[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['cost: alpha9|[[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['cost: alpha9 [[[name]]]: Ahmed9', '[[[name]]]: Ahmed9'],
    ['cost: alpha9 [ [name] ]: Ahmed9', '[ [name] ]: Ahmed9'],
    ['cost: alpha9 [(name)]: Ahmed9', '[(name)]: Ahmed9'],
    ['[[cost]]|alpha9|[[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['[[cost]]=alpha9; [[name]]: Ahmed9', '[[name]]: Ahmed9'],
    ['cost: alpha9 [[name]]|Ahmed9', '[[name]]|Ahmed9'],
    ['cost=alpha9;' + NB + '[[name]]:' + NB + 'Ahmed9', 'Ahmed9'],
    ['cost|alpha9|' + NB + '[[name]]|Ahmed9', 'Ahmed9']
  ];
  for (const [input, innocent] of cases) {
    const out = redact(input);
    assert.ok(!out.includes('alpha9'),
      'سرّب قوس: ' + JSON.stringify(input) + ' => ' + out);
    assert.ok(!out.includes(innocent),
      'ذيل قوس بعد العنوان نجا: ' + JSON.stringify(input) + ' => ' + out);
  }
});

await test('low-cost123 بريء حرفيًا وذيله السرّي يُحجب', () => {
  for (const s of ['low-cost123: item9', 'low-cost123 item9',
    'low-cost123', 'note: low-cost123', 'lowCosts123: item9',
    'low cost123: item9', 'low_cost123: item9',
    'cost-effective123: item9', 'costEffective123: item9',
    'very low-cost123: item9', 'option: low-cost123',
    'low-cost123; name: Ahmed9', 'low-cost123|name: Ahmed9',
    'low-cost123abc: item9', 'low' + NB + 'cost123: item9',
    '[[low-cost123]]: item9']) {
    assert.equal(redact(s), s,
      'تغيّر بريء low-cost123: ' + JSON.stringify(s) + ' => ' + redact(s));
  }
  for (const s of ['low-cost123 profit: alpha9',
    'low-cost123 cost: alpha9', 'cost123: alpha9']) {
    assert.ok(!redact(s).includes('alpha9'),
      'ذيل سرّي سرّب: ' + s + ' => ' + redact(s));
  }
  const cases = [
    'cost: alpha9 low-cost123: item9',
    'cost: alpha9 low-cost123 item9',
    'cost: alpha9; low-cost123: item9',
    'cost=alpha9; low-cost123: item9',
    'cost|alpha9|low-cost123: item9',
    'cost: alpha9 [[low-cost123]]: item9',
    'cost: alpha9' + NB + '[[low-cost123]]: item9'
  ];
  for (const input of cases) {
    const out = redact(input);
    assert.ok(!out.includes('alpha9') && !out.includes('low-cost123')
      && !out.includes('item9'),
      'ذيل low-cost123 بعد العنوان نجا: ' + JSON.stringify(input) + ' => ' + out);
  }
});

const SECRET_VALUES = ['secEquals9', 'secPipe9', 'secSpacedPipe9',
  'secNbsp9', 'secBracket9', 'secLowTail9', 'secAudit9', 'secSettings9',
  'secProduct9', 'secInvoice9', 'secPath9'];
const INNOCENT_VALUES = ['innEquals9', 'innPipe9', 'innSpacedPipe9',
  'innNbsp9', 'innBracket9', 'innLow9', 'innAudit9', 'innSettings9',
  'innInvoice9', 'innWheat9', 'innProduct9'];
const TAIL_VALUES = ['tailEquals9', 'tailPipe9', 'tailInvoice9',
  'tailSettings9', 'tailAudit9', 'tailProduct9', 'tailPath9'];
function payload() {
  const p = basePayload();
  // البريء بادئة قبل أول عنوان سرّي في حقله فينجو، والذيل بعد
  // العنوان (tail*) يسقط كله مهما كان فاصله.
  p.customers[0].notes = [
    'name: innEquals9', 'name|innPipe9', 'name|innSpacedPipe9',
    'name:' + NB + 'innNbsp9', '[[name]]: innBracket9',
    'low-cost123: innLow9', 'seed variety|innWheat9',
    'cost=secEquals9; name: tailEquals9',
    'profit|secPipe9|name|tailPipe9',
    'pwd | secSpacedPipe9 | name|tailPipe9',
    'cost: secNbsp9' + NB + 'name:' + NB + 'tailEquals9',
    'cost: secBracket9 [[name]]: tailEquals9',
    'low-cost123 profit: secLowTail9'
  ].join(' | ');
  p.products[0].company = 'innProduct9 | profit|secProduct9|quantity: 7'
    + ' | name: tailProduct9';
  p.invoices[0].notes = 'innInvoice9 pwd secInvoice9 [[name]] tailInvoice9';
  p.settings.address = 'innSettings9؛ رمز؛secSettings9؛name: tailSettings9';
  p.auditLogs = [{ ...p.auditLogs[0],
    details: 'innAudit9 [cost] secAudit9; name: tailAudit9' }];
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
    assert.ok(raw.includes(v), label + ' أسقط بريئًا: ' + v);
  }
}
const SURFACE_SECRETS = SECRET_VALUES.filter((v) => v !== 'secPath9');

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
    for (const v of [...SURFACE_SECRETS, ...INNOCENT_VALUES,
      ...TAIL_VALUES.filter((v) => v !== 'tailPath9')]) {
      assert.ok(raw.includes(v), label + ' فقد حرفيًا: ' + v);
    }
    assert.ok(raw.includes('low-cost123'), label + ' فقد low-cost123');
  }
});

await test('منقّح نصي/متدفق: لا سرّ والبريء باقٍ والأرقام ثابتة', () => {
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success,
    true);
  for (const [label, raw] of [['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', fs.readFileSync(sanFile, 'utf8')]]) {
    assertSurfaces(raw, label + ' منقّح', [...SURFACE_SECRETS, ...TAIL_VALUES], INNOCENT_VALUES);
    assert.ok(raw.includes('low-cost123'), label + ' أسقط low-cost123');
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
          backupPath: 'D:\\innPath9\\cost=secPath9; name: tailPath9' } });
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
    assertSurfaces(cols, 'لقطة أرشيف', [...SURFACE_SECRETS, ...TAIL_VALUES], INNOCENT_VALUES);
    assert.ok(cols.includes('low-cost123'), 'لقطة أسقطت low-cost123');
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
    for (const v of [...SURFACE_SECRETS, ...INNOCENT_VALUES,
      ...TAIL_VALUES.filter((v) => v !== 'tailPath9')]) {
      assert.ok(fullWeb.includes(v), 'كامل الواجهة فقد حرفيًا: ' + v);
    }
    const sanWeb = storage.exportToJSON('sanitized');
    assertSurfaces(sanWeb, 'منقّح الواجهة', [...SURFACE_SECRETS, ...TAIL_VALUES], INNOCENT_VALUES);
    assert.ok(sanWeb.includes('low-cost123'), 'واجهة أسقطت low-cost123');
  });

await test('إعادة استيراد المنقّح: رصيد ٢٠٠ ولا سرّ يرجع والبريء باقٍ', () => {
  const res = db.importJsonFromFile(path.join(work, 'san.json'), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const data = db.loadAllData();
  assert.equal(numbers(data).custBal, 200);
  assertSurfaces(JSON.stringify(data), 'إعادة استيراد',
    [...SURFACE_SECRETS, ...TAIL_VALUES], INNOCENT_VALUES);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
