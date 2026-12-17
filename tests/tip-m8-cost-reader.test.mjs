/**
 * م8 · «قراءة الحقول» — تكلفة الوحدة تُقرأ بأربع خانات، ورسالتها بأربع خانات، ووسمها ظاهر.
 *
 * المقيس قبل:
 *  - `readMoney('1.0055')` = 1.01 و`readMoney('0.0005')` = 0 (معدَّل بيتقرا بقانون المبلغ).
 *  - رسالة الغموض في خانة المعدّل كانت بتطبع قراءتين بقرشين: «1.005» تظهر «1.01 أو 1,005».
 *  - `readRate('1,250')` بيرجّع `ok:true` **مع** `ambiguous:[1.25,1250]`، فأي مستدعي بيفحص `ok`
 *    بس بياخد 1.25 في صمت (ده اللي كان في `OpeningInventoryModal.tsx:668`).
 *  - `openingInventoryDocs` و`openingInventoryAdjustments` ما كانوش في `FIELD_SPECS` بندودهم،
 *    فتكلفة سطر غامضة فيهم ما كانتش بتتوسم خالص، بينما نفس التكلفة في إذن استلام بتتوسم.
 *
 * المقاس هنا: الدوال المصدَّرة من `amounts` و`lineCost` و`moneyMarks` (بنفس مُجمِّع التيستات)،
 * وثلاث حراسات نصية على المصدر تمنع رجوع النمط القديم.
 * **مش مقاس:** الشاشة نفسها (رسم/ضغطة) ولا التشغيل الكامل — محتاجة شاشة.
 *
 * المقيس في ١ و٢ كمان: `parseAmount` قارئ **القيمة المخزَّنة** مش قارئ الإدخال، فقانون المال
 * عنده: فاصلة الآلاف صريحة («1,500» = 1500) والنقطة الواحدة العشرية عشرية («1,5» = 1.5)،
 * والغموض الوحيد اللي بيتوقف عنده هو نقطة + تلات أرقام («1.500») — بند 4.11، مستني حكم المالك.
 * و`readMoney('1.500,50')` = 1500.5، والإشارة ما بتضيعش في القراءة الغامضة، ووسم واحد لكل حقل.
 *
 * الحالة: **مقيس ٣٤/٣٤** — 2026-12-11، على شجرة نظيفة من نفس الأساس.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function bundleOf(entry, tag) {
  const out = path.join(os.tmpdir(), `${tag}-${process.pid}.mjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }
  });
  return import(out);
}

const A = await bundleOf('src/lib/amounts.ts', 'm8-amounts');
const LC = await bundleOf('src/lib/lineCost.ts', 'm8-linecost');
const MM = await bundleOf('src/lib/moneyMarks.ts', 'm8-marks');

console.log('\n=== م8: قارئ المعدّل ===\n');

test('تكلفة 1.0055 تفضل 1.0055 (كانت 1.01 بقانون المبلغ)', () => {
  assert.equal(A.readUnitRate('1.0055').value, 1.0055);
});

test('تكلفة 0.0005 تفضل 0.0005 (كانت صفراً بقانون المبلغ)', () => {
  assert.equal(A.readUnitRate('0.0005').value, 0.0005);
});

test('«1.500» تفضل غامضة بقراءتيها ولا تُخمَّن', () => {
  const r = A.readUnitRate('1.500');
  assert.equal(r.ok, false);
  assert.deepEqual(r.ambiguous, [1.5, 1500]);
});

test('«1.250» في خانة تكلفة تتسأل عنها: القراءتان 1.25 و1,250', () => {
  const r = A.readRate('1,250');
  assert.equal(r.ok, true, 'readRate بترجّع ok مع الغموض — عشان كده أي مستدعي لازم يفحص ambiguous');
  assert.deepEqual(r.ambiguous, [1.25, 1250]);
});

console.log('\n=== م8: رسالة المعدّل بأربع خانات ===\n');

test('رسالة «1.005» بتقول 1.005 مش 1.01', () => {
  const msg = A.ambiguousRateMessage('1.005', [1.005, 1005]);
  assert.ok(msg.includes('1.005'), msg);
  assert.ok(!msg.includes('1.01'), msg);
});

test('رسالة «1,250» بتعرض القراءتين 1.25 و1,250', () => {
  const msg = A.ambiguousRateMessage('1,250', [1.25, 1250]);
  assert.ok(msg.includes('1.25'), msg);
  assert.ok(msg.includes('1,250'), msg);
});

test('رسالة المبلغ ما اتغيرتش (قرشان)', () => {
  const msg = A.ambiguousMoneyMessage('1.500', [1.5, 1500]);
  assert.ok(msg.includes('1.5'), msg);
});

console.log('\n=== م8: رسالة المعدّل غير المقروء ===\n');

test('نص معدّل غير مقروء: الرسالة تسمّي السبب ولا تقول «اكتب 0»', () => {
  const r = A.readUnitRate('150 200');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'spaced');
  const msg = A.unreadableRateMessage('السطر 2 (مبيد)', '150 200', r.reason);
  assert.ok(msg.includes('مسافة'), msg);
  assert.ok(!msg.includes('اكتب 0'), msg);
  assert.ok(!msg.includes('كمبلغ'), msg);
});

test('رسالة المبلغ ما اتغيرتش: لسه بتقول «اكتب 0 بنفسك»', () => {
  assert.ok(A.unreadableMoneyMessage('المدفوع', 'غير محدد').includes('اكتب 0'));
});

console.log('\n=== §18: الوسم في بضاعة أول المدة والتسويات ===\n');

test('تكلفة سطر غامضة في مستند أول المدة ليها وسم بالقراءتين', () => {
  const marks = MM.deriveMoneyMarks({ openingInventoryDocs: [{ id: 'D1', items: [{ productName: 'س', quantity: 1, unitCost: '1.500' }] }] });
  assert.equal(marks.length, 1);
  assert.equal(marks[0].table, 'openingInventoryDocs');
  assert.equal(marks[0].fields[0].field, 'items[0].unitCost');
  assert.deepEqual(marks[0].fields[0].readings, [1.5, 1500]);
});

test('تكلفة سطر غامضة في تسوية أول المدة ليها وسم (كانت خارج الجدول خالص)', () => {
  const marks = MM.deriveMoneyMarks({ openingInventoryAdjustments: [{ id: 'A1', items: [{ productName: 'س', deltaQuantity: 1, unitCost: '1,250' }] }] });
  assert.equal(marks.length, 1);
  assert.equal(marks[0].table, 'openingInventoryAdjustments');
  assert.deepEqual(marks[0].fields[0].readings, [1.25, 1250]);
});

test('قراءة تكلفة السطر واحدة: نفس القارئ اللي الشاشة والتحقق بيستخدموه', () => {
  const c = LC.readOpeningLineCost({ unitCost: '1,250' });
  assert.equal(c.kind, 'ambiguous');
  assert.deepEqual(c.options, [1.25, 1250]);
});

console.log('\n=== نوع الحقل: معدَّل ولا مبلغ ===\n');

test('isRateField بتفرّق المعدَّل عن المبلغ', () => {
  assert.equal(MM.isRateField('products', 'purchasePrice'), true);
  assert.equal(MM.isRateField('customers', 'openingBalance'), false);
  assert.equal(MM.isRateField('openingInventoryDocs', 'items[0].unitCost'), true);
  assert.equal(MM.isRateField('openingInventoryDocs', 'totalValuedAmount'), false);
  assert.equal(MM.isRateField('openingInventoryAdjustments', 'items[3].unitCost'), true);
});

console.log('\n=== حراسات على المصدر: النمط القديم ما يرجعش ===\n');

const appSrc = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/OpeningInventoryModal.tsx'), 'utf8');

test('باب الاعتماد ما بيقراش تكلفة الوحدة بقارئ المبلغ', () => {
  assert.ok(!appSrc.includes('readMoney(it.unitCost)'), 'لسه بياخد readMoney على unitCost');
});

test('باب الاعتماد بيمرّ على حارس المعدّلات المشترك', () => {
  const at = appSrc.indexOf('const approveOpeningInventory');
  assert.ok(at > 0);
  assert.ok(appSrc.slice(at, at + 3000).includes('guardUnitRates'), 'لسه بيبني حارس خاص بيه');
});

test('حارس المعدّلات بيرسل رسالة المعدّل (أربع خانات) مش رسالة المبلغ', () => {
  const at = appSrc.indexOf('const guardUnitRates');
  assert.ok(at > 0);
  assert.ok(appSrc.slice(at, at + 300).includes('ambiguousRateMessage'));
});

test('خانة تكلفة التسوية ما بتاخدش readRate(...).value في تعبير', () => {
  assert.ok(!modalSrc.includes('readRate(String(adjUnitCost)).value'), 'لسه بياخد .value بلا فحص غموض');
});

test('حارس المعدّلات بيرسل رسالة المعدّل غير المقروء (مش رسالة المبلغ)', () => {
  const at = appSrc.indexOf('const guardUnitRates');
  assert.ok(appSrc.slice(at, at + 300).includes('unreadableRateMessage'));
});

test('باب الاعتماد بيجمّع كل الأسطر الغامضة في تنبيه واحد', () => {
  const at = appSrc.indexOf('const approveOpeningInventory');
  const slice = appSrc.slice(at, at + 3000);
  assert.match(slice, /guardUnitRates\([\s\S]{0,500}true\s*\)/, 'مش بيمرّر aggregate');
});

test('تسوية بالنقصان ما بتمرّش بلا سؤال: الفحص مش مربوط بإشارة الفرق', () => {
  const at = modalSrc.indexOf('const adjCostText');
  assert.ok(at > 0, 'ما فيش قراءة واحدة متحقَّق منها');
  assert.ok(modalSrc.slice(at, at + 1600).includes('costRead.ambiguous'));
});

console.log('\n=== قارئ القيمة المخزَّنة (parseAmount): قانون المال مش قانون المعدَّل ===\n');

test('«1,500» في قيمة مخزَّنة = 1500 — فاصلة الآلاف صريحة في المال', () => {
  assert.equal(A.parseAmount('1,500').value, 1500);
  assert.equal(A.toAmount('1,500'), 1500);
});

test('«1.500.000» = مليون وخمسمية ألف (تجميع بنقطتين)', () => {
  assert.equal(A.parseAmount('1.500.000').value, 1500000);
});

test('« 900 ج.م » = 900 — النص بالعملة ما بقاش صفراً', () => {
  assert.equal(A.parseAmount(' 900 ج.م ').value, 900);
});

test('«1,5» = 1.5 — فاصلة برقم واحد عشرية مش آلاف', () => {
  assert.equal(A.parseAmount('1,5').value, 1.5);
});

test('«(1500)» = سالب 1500 — قوس المحاسبة', () => {
  assert.equal(A.parseAmount('(1500)').value, -1500);
});

test('«2×800» لسه مرفوض — حارس الاختراع شغال', () => {
  assert.equal(A.parseAmount('2×800').value, null);
});

test('«1.500» في القيمة المخزَّنة لسه غامضة (بند 4.11 مستني حكم المالك)', () => {
  assert.equal(A.parseAmount('1.500').value, null);
});

console.log('\n=== قارئ المبلغ: شكلين اتصلحوا في ١ و٢ ===\n');

test('«1.500,50» = 1500.5 — الفاصلة آلاف والنقطة عشرية في نفس النص', () => {
  assert.equal(A.readMoney('1.500,50').value, 1500.5);
  assert.equal(A.readUnitRate('1.500,50').value, 1500.5);
});

test('«1,500» في المال = 1500 بلا سؤال — الفاصلة آلاف صريحة، زي قبل ١ و٢', () => {
  const r = A.readMoney('1,500');
  assert.equal(r.ok, true);
  assert.equal(r.value, 1500);
  assert.equal(r.ambiguous, undefined);
  assert.equal(A.readMoney('-1,500').value, -1500);
  assert.equal(A.readMoney('1,250').value, 1250);
});

test('«1,5» = 1.5 — كانت 15 (فاصلة اتشالت كآلاف)', () => {
  assert.equal(A.readMoney('1,5').value, 1.5);
});

test('المال بيرفض أكتر من قرشين بسبب مسمّى: decimals', () => {
  assert.equal(A.readMoney('1.0055').reason, 'decimals');
  assert.equal(A.readMoney('0.0005').reason, 'decimals');
});

test('الإشارة ما بتضيعش في القراءة الغامضة: «-1.500» = [-1.5, -1500]', () => {
  assert.deepEqual(A.readRate('-1.500').ambiguous, [-1.5, -1500]);
});

console.log('\n=== وسم واحد لكل حقل، والغموض بيكسب ===\n');

test('حقل غامض في مستند افتتاحي بيتوسم مرة واحدة بالقراءتين (كان مرتين)', () => {
  const marks = MM.deriveMoneyMarks({ openingInventoryDocs: [{ id: 'D1', items: [{ productName: 'س', quantity: 1, unitCost: '1.500' }] }] });
  const fields = marks[0].fields.filter((f) => f.field === 'items[0].unitCost');
  assert.equal(fields.length, 1, JSON.stringify(marks[0].fields));
  assert.deepEqual(fields[0].readings, [1.5, 1500]);
  assert.ok(!fields[0].unreadable);
});

test('حقل غير مقروء فعلاً بيتوسم مرة واحدة كـ«غير مقروء»', () => {
  const marks = MM.deriveMoneyMarks({ customers: [{ id: 'c1', name: 'س', openingBalance: 'غير محدد' }] });
  const fields = marks[0].fields.filter((f) => f.field === 'openingBalance');
  assert.equal(fields.length, 1, JSON.stringify(marks[0].fields));
  assert.equal(fields[0].unreadable, true);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
if (failed > 0) process.exit(1);
