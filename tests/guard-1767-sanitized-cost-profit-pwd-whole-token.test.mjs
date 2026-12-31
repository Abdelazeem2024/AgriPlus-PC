/**
 * حارس سلوكي (قاعدة اليقين — وكيل اليقين/وكيل التوقف):
 * isSecretLabel في المنقّح: cost/profit/pwd رمزًا كاملًا لا substring،
 * في المرآتين (electron/db.cjs + src/db/storage.ts).
 *  - ينجو حرفيًا: costume/profitable/nonprofit/costar/profiteer/costly
 *    ومركّبا low-cost/cost-effective (بأي موضع/صيغة)، وxpwd/pwdx.
 *  - يُحجب: cost/profit/pwd وtransport cost/net profit، وجمعهما
 *    costs/profits، وcamel مثل unitCost/totalProfit/userPwd،
 *    وذيل سرّي بعد مركّب بريء (low-cost profit).
 *  - مصنّف أسماء الحقول isSecretNamedKey لا يتغيّر (حقل xpwd مسحوب).
 * أرقام يدوية: فاتورة ٣٠٠ (٢×١٥٠) تكلفتها ٢٠٠، تحصيل ١٠٠،
 * رصيد العميل ٢٠٠، الربح ١٠٠. الكامل حرفي، والمنقّح نصي/متدفق/واجهة
 * بلا قيمة سرّية والبريء باقٍ، وإعادة استيراد المنقّح بالرصيد نفسه.
 * ضابط سلبي: المصنّف القديم /cost|profit|pwd/ على الرمز يبتلع البريء
 * الثمانية كلهم، وwhole-token ساذج بلا مركّبين بريئين يبتلع low-cost
 * وcost-effective — فيثبت أن الحارس يمسك العيب لا أنه أخضر بالصدفة.
 * لا إصدار ولا حزمة في هذا الإصلاح.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const { db, work } = loadDbModule({ tag: 'cost-whole-token' });
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
}
const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true,
  noFingerprintConfirmed: true, differencesConfirmed: true };
const redact = db.redactSanitizedAuditDetails;

const SURVIVE = [
  'costume: red9', 'profitable: yes9', 'nonprofit: org9',
  'costar: name9', 'profiteer: name9', 'costly: item9',
  'low-cost: item9', 'cost-effective: item9',
  'very low-cost: item9', 'note low-cost: item9',
  'option: cost-effective item9', 'option: low-cost item9',
  'LOW-COST: item9', 'Cost-Effective: item9',
  'low_cost: item9', 'cost_effective: item9',
  'lowCost: item9', 'costEffective: item9',
  'low cost: item9', 'cost effective: item9',
  'xpwd: abc9', 'pwdx: abc9',
  'cost-effectively: item9', 'cost-effectiveness: high9', 'low-costs: item9',
  'costume 5', 'profitable 5', 'low-cost 5', 'cost-effective 5',
  'seedVariety: wheat9', 'سرعة التسليم: عالية'
];
const SECRET_LABELS = [
  'cost', 'profit', 'transport cost', 'net profit', 'pwd',
  'costs', 'profits', 'unitCost', 'totalProfit', 'userPwd',
  'COST', 'Profit', 'PWD', 'low-cost profit', 'cost-effective cost',
  'profit low-cost', 'transport-cost', 'net-profit'
];

await test('ضابط سلبي: القديم substring يبتلع البريء، والساذج يبتلع المركّبين', () => {
  const tokens = (label) => label
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/).filter(Boolean).map((s) => s.toLowerCase());
  const oldSecret = (label) => tokens(label)
    .some((w) => /cost|profit|pwd/.test(w));
  const eight = ['costume', 'profitable', 'nonprofit', 'costar',
    'profiteer', 'costly', 'low-cost', 'cost-effective'];
  assert.deepEqual(eight.filter((l) => !oldSecret(l)), [],
    'القديم لم يبتلع البريء الثمانية — الضابط لا يثبت العيب');
  const naiveWhole = (label) => tokens(label)
    .some((w) => ['cost', 'profit', 'pwd'].includes(w));
  assert.ok(naiveWhole('low-cost') && naiveWhole('cost-effective'),
    'الساذج لم يبتلع المركّبين — الضابط لا يثبت حاجتهما');
  for (const l of eight) {
    assert.equal(redact(l + ': keep9'), l + ': keep9',
      'الجديد ابتلع بريئًا: ' + l);
  }
});

await test('بريء حرفيًا بكل صيغه ومواضعه', () => {
  for (const s of SURVIVE) assert.equal(redact(s), s, 'تغيّر بريء: ' + s);
});

await test('سرّي يُقطع من عنوانه بكل فواصله وذيله يسقط', () => {
  for (const label of SECRET_LABELS) {
    for (const sep of [': ', ' = ', ' - ', '; ', ', ']) {
      const out = redact(label + sep + 'sec9 tail9 | seedVariety: wheat9');
      assert.ok(!out.includes('sec9') && !out.includes('tail9'),
        label + JSON.stringify(sep) + ' سرّب: ' + out);
      assert.ok(!out.includes('wheat9'),
        label + JSON.stringify(sep) + ' ذيل بعد العنوان نجا: ' + out);
    }
  }
  for (const s of ['cost 500', 'profit 500', 'pwd 123456',
    'transport cost 500', 'net profit 500']) {
    assert.ok(!/\d/.test(redact(s)), 'رقم سرّي بلا فاصل نجا: ' + s
      + ' => ' + redact(s));
  }
  // قيمة سرّية تحمل مركّبًا بريئًا لا تنجو بحمايته
  assert.equal(redact('cost: low-cost 500'), '[محذوف]');
  assert.equal(redact('seedVariety: wheat9 | cost: sec9'),
    'seedVariety: wheat9 | [محذوف]');
  // مصنّف أسماء الحقول لم يتغيّر
  assert.equal(db.isSecretNamedKey('pwd'), true);
  assert.equal(db.isSecretNamedKey('xpwd'), true);
  assert.equal(db.isSecretNamedKey('userPwd'), true);
});

const INNOCENT_VALUES = ['inn-costume9', 'inn-profitable9', 'inn-lowcost9',
  'inn-effective9', 'inn-wheat9'];
const SECRET_VALUES = ['sec-cost9', 'sec-profit9', 'sec-transport9',
  'sec-netprofit9', 'sec-pwd9'];
function payload() {
  const p = basePayload();
  p.customers[0].notes = [
    'costume: inn-costume9', 'profitable: inn-profitable9',
    'low-cost: inn-lowcost9', 'cost-effective: inn-effective9',
    'seedVariety: inn-wheat9',
    'cost: sec-cost9', 'profit: sec-profit9',
    'transport cost: sec-transport9', 'net profit: sec-netprofit9',
    'pwd: sec-pwd9'
  ].join(' | ');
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

await test('منقّح نصي/متدفق: لا سرّ والبريء باقٍ، كامل حرفي، أرقام ٢٠٠/١٠٠', () => {
  const f = path.join(work, 'in.json');
  fs.writeFileSync(f, JSON.stringify(payload()));
  const res = db.importJsonFromFile(f, CONFIRM);
  assert.equal(res.success, true, res.error || '');
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
  const full = db.exportJson({ mode: 'full' });
  for (const v of [...INNOCENT_VALUES, ...SECRET_VALUES]) {
    assert.ok(full.includes(v), 'كامل فقد حرفيًا: ' + v);
  }
  const sanFile = path.join(work, 'san.json');
  assert.equal(db.exportJsonToFile(sanFile, { mode: 'sanitized' }).success, true);
  for (const [label, raw] of [['نصي', db.exportJson({ mode: 'sanitized' })],
    ['متدفق', fs.readFileSync(sanFile, 'utf8')]]) {
    for (const v of SECRET_VALUES) {
      assert.ok(!raw.includes(v), label + ' منقّح سرّب: ' + v);
    }
    for (const v of INNOCENT_VALUES) {
      assert.ok(raw.includes(v), label + ' منقّح أسقط بريئًا: ' + v);
    }
  }
  assert.deepEqual(numbers(db.loadAllData()), { custBal: 200, profit: 100 });
});

await test('واجهة (مرآة storage.ts): كامل حرفي ومنقّح بلا سرّ والبريء باقٍ', async () => {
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
  for (const v of [...INNOCENT_VALUES, ...SECRET_VALUES]) {
    assert.ok(fullWeb.includes(v), 'كامل الواجهة فقد حرفيًا: ' + v);
  }
  const sanWeb = storage.exportToJSON('sanitized');
  for (const v of SECRET_VALUES) {
    assert.ok(!sanWeb.includes(v), 'منقّح الواجهة سرّب: ' + v);
  }
  for (const v of INNOCENT_VALUES) {
    assert.ok(sanWeb.includes(v), 'منقّح الواجهة أسقط بريئًا: ' + v);
  }
});

await test('إعادة استيراد المنقّح: رصيد ٢٠٠ ولا سرّ يرجع والبريء باقٍ', () => {
  const res = db.importJsonFromFile(path.join(work, 'san.json'), CONFIRM);
  assert.equal(res.success, true, res.error || '');
  const data = db.loadAllData();
  assert.equal(numbers(data).custBal, 200);
  const raw = JSON.stringify(data);
  for (const v of SECRET_VALUES) assert.ok(!raw.includes(v), 'رجع سرّ: ' + v);
  for (const v of INNOCENT_VALUES) assert.ok(raw.includes(v), 'سقط بريء: ' + v);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
