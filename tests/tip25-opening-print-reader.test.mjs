/**
 * tip25 — كشف الطباعة: الصفوف اللي بتوصل للمُطبِّع، مش الدالة اللي بتقرا السطر.
 *
 * قبل الإصلاح (22e9ca4e): السطر {150، وسم} كان يُطبع «غير معروفة» في خانتين، والإجمالي تحته
 * بيضمّه — ورقة واحدة بقانونين. القيم المتوقعة هنا مكتوبة بالرقم في التست، والصفوف بتيجي من
 * buildOpeningPrintRows نفسها اللي زر «طباعة» بيمرّرها لـprintRtlReport.
 *
 * القانون اتغيّر (حكم المالك 11 ديسمبر): «الوسم غلاب في كل قارئ». السطر {150، وسم} بقى
 * **مجهول** في الكشف والإجمالي، زي الشاشة بالظبط — الرقم المخزَّن على السطر مش تكلفة.
 *
 * حدّ الدليل: التست بيقيس الصفوف اللي بتتسلّم للمُطبِّع، مش PDF مطبوع فعلاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = path.join(ROOT, `.tip25print-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve(ROOT, 'src/lib/openingInventory.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const oi = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const line = (over) => ({ id: 'x', productId: 'p1', productName: 'سكر', unit: 'كيس', quantity: 10, supplierCompany: 'غير محدد', representativeName: 'غير محدد', ...over });
const doc = (items) => ({ id: 'd1', docNumber: 'OPN-1', status: 'approved', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat', items, groups: [], notes: '' });

const rows = oi.buildOpeningPrintRows(doc([line({ unitCost: 150, costUnknown: true }), line({ unitCost: null, costUnknown: true }), line({ unitCost: 200, costUnknown: false })]), false, 'ج.م');
const allKnown = oi.buildOpeningPrintRows(doc([line({ unitCost: 150, costUnknown: false })]), false, 'ج.م');

// كان: [.., 150, 1500, ..] — بيتطلب إن الرقم المخزَّن جنب الوسم يتطبع كتكلفة. بقى مجهولاً،
// والقانون الجديد واحد على الشاشة والورق.
test('سطر {150، وسم}: الكشف بيطبع «غير معروفة» في خانتين — الوسم غلاب', () => {
  assert.deepEqual(rows[0], [1, 'سكر', 'كيس', 10, 'غير معروفة', 'غير معروفة', 'غير محدد', 'غير محدد']);
});

test('السطر المجهول ({null، وسم}) هو اللي بيطبع «غير معروفة» في خانتين', () => {
  assert.equal(rows[1][4], 'غير معروفة');
  assert.equal(rows[1][5], 'غير معروفة');
});

// كان 3,500.00 = 1500 (الموسوم) + 2000. بقى 2,000.00: الموسوم مستبعد من الإجمالي المعروف.
// ١١ ديسمبر — **التوقّع ده اتغيّر عن قصد** (tip35، كسر المدقق): خانة الكمية في صف الإجمالي
// بقت «30 (كل الكمية)» بدل الرقم المجرّد. السبب إن الإجمالي بقى «المعروف» والكمية كمية كل
// السطور، فقارئ الورقة كان بيقسم 2,000 على 30 ويطلع سعر وحدة غلط. الرقم نفسه ما اتغيّرش.
test('سطر الإجمالي: «الإجمالي المعروف» والرقم 2,000.00 — الموسوم مش محسوب', () => {
  const totals = rows[rows.length - 1];
  assert.equal(totals[1], 'الإجمالي المعروف');
  assert.match(String(totals[3]), /^30 \(كل الكمية\)$/, 'الكمية: ' + totals[3]);
  assert.match(String(totals[5]), /2,000\.00/);
  assert.ok(!/3,500\.00/.test(String(totals[5])), 'الموسوم اتحسب في الإجمالي: ' + totals[5]);
});

test('مفيش بند مجهول: العنوان يفضل «الإجمالي»', () => {
  const totals = allKnown[allKnown.length - 1];
  assert.equal(totals[1], 'الإجمالي');
  assert.match(String(totals[5]), /1,500\.00/);
});

test('الكشف المحمي بكلمة مرور ما بيطبعش أرقام — «محمي» في خانتين', () => {
  const hidden = oi.buildOpeningPrintRows(doc([line({ unitCost: 150, costUnknown: true })]), true, 'ج.م');
  assert.equal(hidden[0][4], 'محمي');
  assert.equal(hidden[0][5], 'محمي');
});

test('ربط: زر الطبع في الشاشة بيبني الصفوف بنفس الدالة (مصدر، مش سطح مرسوم)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'components', 'OpeningInventoryModal.tsx'), 'utf8');
  assert.match(src, /const rows = buildOpeningPrintRows\(docToPrint, hideCosts, data\.settings\.currency\);/);
  assert.doesNotMatch(src, /item\.costUnknown \? 'غير معروفة'/);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
