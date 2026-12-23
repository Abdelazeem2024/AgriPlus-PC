/**
 * ١١ ديسمبر — الخانة اللي المحل واقف فيها هي اللي تسمّي نفسها.
 *
 * كان `rateProblemMessage` بيفترض «التكلفة» في كل خانة، و`ambiguousRateMessage` بيفترض «المعدّل» —
 * فكتابة «غير محدد» في خانة **الحد الأدنى من المخزون** كانت تقرا: «التكلفة لازم رقم واحد». المحل
 * يدوّر على غلط في خانة تانية، والرسالة مش بتقول هو فين أصلاً.
 *
 * الحكم هنا: الرسالة بتبدأ باسم الخانة، والاسم **مقروء من موضع النداء في الشاشة** — يعني لو شاشة
 * بطلت تمرّره، التيست يفشل. مش فرع جوّه القارئ. ومن غير اسم: «الرقم»، مفيش نوع مخترع.
 *
 * التشغيل: node phase4-field-names-itself.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// القارئ الحقيقي من الشجرة، محزَّم (ملفات المصدر بتستورد بلا امتداد).
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'));
fs.writeFileSync(path.join(work, 'entry.js'), `export * from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'amounts.ts'))};\n`);
const bundle = path.join(work, 'amounts.cjs');
await esbuild.build({
  entryPoints: [path.join(work, 'entry.js')], bundle: true, format: 'cjs', platform: 'node',
  outfile: bundle, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
});
const A = await import(pathToFileURL(bundle).href);

// الاسم اللي الشاشة بتمرّره، مقروء من سطر النداء نفسه.
function labelAt(rel, marker) {
  const src = read(rel);
  const i = src.indexOf(marker);
  assert.notEqual(i, -1, `${rel}: مش لاقي النداء «${marker}»`);
  const rest = src.slice(i + marker.length);
  const m = /^([^']+)'\)/.exec(rest);
  assert.ok(m, `${rel}: النداء «${marker}» مش بيمرّر اسم خانة`);
  return m[1];
}

const UNREADABLE = 'غير محدد';
const AMBIGUOUS = '1.500';

console.log('\nأ) خانة غير مقروءة: الرسالة بتبدأ باسم الخانة اللي فيها النص:');
const FIELDS = [
  ['الحد الأدنى من المخزون', 'src/pages/Products.tsx', 'rateProblemMessage(minRead, \''],
  ['سعر بيع الصنف الجديد', 'src/components/OpeningInventoryModal.tsx', 'rateProblemMessage(saleRead, \''],
  ['عدد العبوات', 'src/pages/StockReceipts.tsx', 'rateProblemMessage(qtyRead, \''],
];
for (const [expected, file, marker] of FIELDS) {
  test(`${expected} (${path.basename(file)}): الرسالة بتقول اسمها`, () => {
    const label = labelAt(file, marker);
    assert.equal(label, expected, `الاسم اللي الشاشة بتمرّره: «${label}»`);
    const r = A.readRate(UNREADABLE);
    assert.equal(r.ok, false, '«غير محدد» اتقري رقم');
    const msg = A.rateProblemMessage(r, label);
    assert.ok(msg.startsWith(`${label}: `), 'الرسالة مش بادئة باسم الخانة: ' + msg);
    assert.ok(!msg.includes('التكلفة'), 'الرسالة بتسمّي التكلفة في خانة مش تكلفة: ' + msg);
    assert.ok(msg.includes(UNREADABLE), 'الرسالة مش عارضة النص اللي المحل كتبه: ' + msg);
  });
}

console.log('\nب) النص الغامض: نفس الحكم، ومفيش «المعدّل» في خانة كمية:');
for (const [expected, file, marker] of FIELDS) {
  test(`${expected}: القراءتين معروضتين والاسم اسم الخانة`, () => {
    const label = labelAt(file, marker);
    const r = A.readRate(AMBIGUOUS);
    assert.ok(r.ambiguous, `«${AMBIGUOUS}» مش غامض في القارئ`);
    const msg = A.ambiguousRateMessage(r.raw, r.ambiguous, label);
    assert.ok(msg.startsWith(`${label}: `), 'الرسالة مش بادئة باسم الخانة: ' + msg);
    assert.ok(!msg.includes('المعدّل'), 'الرسالة بتسمّي المعدّل في خانة مش معدّل: ' + msg);
    assert.ok(msg.includes('يحتمل قراءتين'), 'الرسالة مش عارضة إن فيه قراءتين: ' + msg);
  });
}

console.log('\nج) من غير اسم: «الرقم» — مفيش نوع مخترع في القارئ:');
test('رسالة غير مقروء بلا اسم: «الرقم:» ومفيش «التكلفة»', () => {
  const msg = A.rateProblemMessage(A.readRate(UNREADABLE));
  assert.ok(msg.startsWith('الرقم: '), 'الافتراضي مش «الرقم»: ' + msg);
  assert.ok(!msg.includes('التكلفة'), 'الافتراضي لسه بيفترض التكلفة: ' + msg);
});
test('رسالة غامض بلا اسم: «الرقم:» ومفيش «المعدّل»', () => {
  const r = A.readRate(AMBIGUOUS);
  const msg = A.ambiguousRateMessage(r.raw, r.ambiguous);
  assert.ok(msg.startsWith('الرقم: '), 'الافتراضي مش «الرقم»: ' + msg);
  assert.ok(!msg.includes('المعدّل'), 'الافتراضي لسه بيفترض المعدّل: ' + msg);
});

console.log('\nد) مفيش موضع في src/ بينادي الرسالتين بلا اسم خانة:');
const NAMED = /,\s*(?:'[^']+'|`[^`]+`|badRow\.label|badDraftRow\.label|adjType\b)/;
function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel);
  }
  return out;
}
const SRC = walk('src');
for (const fnName of ['rateProblemMessage', 'ambiguousRateMessage']) {
  test(`${fnName}: كل نداء بيمرّر اسم خانته`, () => {
    const bare = [];
    for (const file of SRC) {
      read(file).split('\n').forEach((line, i) => {
        if (!line.includes(fnName + '(')) return;
        if (line.includes('export function')) return;
        if (!NAMED.test(line)) bare.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    assert.deepEqual(bare, [], 'نداءات بلا اسم خانة:\n' + bare.join('\n'));
  });
}
test('القارئ نفسه مابيفترضش نوع: مفيش «التكلفة» ولا «المعدّل» جوّه نص الرسالتين', () => {
  const src = read('src/lib/amounts.ts').replaceAll('\r\n', '\n');
  for (const name of ['rateProblemMessage', 'ambiguousRateMessage']) {
    const i = src.indexOf('export function ' + name);
    assert.notEqual(i, -1, `مش لاقي ${name}`);
    const body = src.slice(i, src.indexOf('\n}\n', i));
    assert.ok(!/التكلفة|المعدّل/.test(body.replace(/\/\/.*$/gm, '')), `${name} جوّاه نوع مفترض`);
  }
});

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
if (failed) process.exit(1);
