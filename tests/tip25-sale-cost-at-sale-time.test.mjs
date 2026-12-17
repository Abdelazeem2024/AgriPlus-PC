/**
 * tip25 — p2-01: سعر الشراء المقروء **وقت البيع** شرعي، وقراءة سعر اليوم لتقييم بيع قديم ممنوعة.
 *
 * حكم المالك: addInvoice شغال في يوم البيع، فسعر الصنف في اللحظة دي هو تكلفة الشراء المقروءة وقت
 * البيع، لا سعر اليوم بعد سنوات. الممنوع هو القراءة المتأخرة (E) — ودي بتفضل مجهولة.
 *
 * الفكس اللي اتعمل قبل كده شال الـfallback كله، فبقى «بيع بلا طبقة = مجهول» حتى وقت البيع.
 * هنا: الشورت فال في مسار البيع يتقيّم بسعر الشراء ويبقى معلوماً؛ بره مسار البيع يبقى مجهولاً؛
 * وطبقة مجهولة في النص تفضل مجهولة في الحالتين.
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

const bundlePath = path.join(ROOT, `.salecost-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath, logLevel: 'silent',
  external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' }
});
const acc = await import(bundlePath + `?t=${Date.now()}`);
process.on('exit', () => { try { fs.unlinkSync(bundlePath); } catch { /* ignore */ } });

const DAY = '2026-12-09';
const layer = (id, quantity, unitCost, extra = {}) => ({ id, productId: 'p1', quantity, unitCost, date: DAY, receiptId: 's1', createdAt: DAY, ...extra });

test('بيع بلا أي طبقة: الشورت فال يُقيَّم بسعر الشراء المقروء وقت البيع ويبقى معلوماً', () => {
  const r = acc.consumeFifoLayers([], 'p1', 2, 100, { atSaleTime: true });
  console.log('      atSaleTime: averageCost =', r.averageCost, '| costUnknown =', r.costUnknown, '| shortfall =', r.shortfall);
  assert.equal(r.averageCost, 100, 'المتوسط مش سعر الشراء المقروء وقت البيع');
  assert.equal(r.costUnknown, false, 'تكلفة البيع اتعلّمت مجهولة وهي مقروءة وقت البيع');
  assert.equal(r.shortfall, 2);
});

test('ضابط عكسي: نفس النداء بره مسار البيع (قراءة متأخرة) يبقى مجهولاً — E كما هو', () => {
  const r = acc.consumeFifoLayers([], 'p1', 2, 100);
  console.log('      بلا atSaleTime: averageCost =', r.averageCost, '| costUnknown =', r.costUnknown);
  assert.equal(r.costUnknown, true, 'القراءة المتأخرة بقت معلومة — ده اللي حكم المالك بيمنعه');
  assert.equal(r.averageCost, 0);
});

test('وقت البيع بلا سعر شراء مقروء (0): يبقى مجهولاً — مفيش رقم يُقرأ', () => {
  const r = acc.consumeFifoLayers([], 'p1', 2, 0, { atSaleTime: true });
  assert.equal(r.costUnknown, true);
  assert.equal(r.averageCost, 0);
});

test('طبقة معروفة + شورت فال: وقت البيع المتوسط = تكلفة الطبقة المقروءة', () => {
  const r = acc.consumeFifoLayers([layer('l1', 1, 100)], 'p1', 3, 100, { atSaleTime: true });
  console.log('      1 معروفة + 2 شورت فال: averageCost =', r.averageCost, '| costUnknown =', r.costUnknown);
  assert.equal(r.costUnknown, false);
  assert.equal(r.averageCost, 100);
});

test('طبقة مجهولة في النص تفضل مجهولة حتى وقت البيع — المتوسط تخمين', () => {
  const r = acc.consumeFifoLayers([layer('l1', 1, 0, { costUnknown: true })], 'p1', 3, 100, { atSaleTime: true });
  console.log('      طبقة مجهولة: averageCost =', r.averageCost, '| costUnknown =', r.costUnknown);
  assert.equal(r.costUnknown, true, 'طبقة مجهولة اتمحيت في المتوسط');
  assert.equal(r.averageCost, 0);
});

test('كمية صفر أو أقل: لا استهلاك ولا تكلفة معروفة (الحكم القديم محفوظ)', () => {
  const r = acc.consumeFifoLayers([layer('l1', 5, 100)], 'p1', 0, 100, { atSaleTime: true });
  assert.equal(r.costUnknown, true);
  assert.equal(r.averageCost, 0);
});

// ١٤ ديسمبر: ده كان **عدّ مرات ظهور نص** `consumeFifoLayers(` في الملف المصدري — حارس بيتعدّل
// كل مرة الكود يتغيّر ومابيقيسش سلوك ولا رقم. اتحوّل لقياس فعلي: وقت البيع التكلفة من الطبقة
// (مش من سعر اليوم)، والبيع من صفر بيسجّل عجز وتكلفة مجهولة.
test('وقت البيع: التكلفة من الطبقة نفسها لا من سعر اليوم', () => {
  const layer = { id: 'l1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'R1', date: '2026-12-01' };
  const r = acc.consumeFifoLayers([layer], 'p1', 2, 999, { atSaleTime: true });
  console.log('      تكلفة الوحدة وقت البيع =', r.averageCost, '| العجز =', r.shortfall);
  assert.equal(r.averageCost, 100, 'التكلفة لازم تكون تكلفة الطبقة (100) مش سعر اليوم (999)');
  assert.equal(r.shortfall, 0, 'الطبقة كفت — مفيش عجز');
  assert.equal(r.costUnknown, false, 'التكلفة معروفة');
});

test('البيع من صفر: عجز مسجَّل، وسعر اليوم «تقدير» مش تكلفة مؤكدة', () => {
  const withPrice = acc.consumeFifoLayers([], 'p1', 2, 100, { atSaleTime: true });
  console.log('      العجز =', withPrice.shortfall, '| مقدَّرة =', withPrice.costEstimated, '| مجهولة =', withPrice.costUnknown);
  assert.equal(withPrice.shortfall, 2, 'العجز لازم يتسجّل بالكمية اللي اتباعت بلا رصيد');
  assert.equal(withPrice.costEstimated, true, 'سعر الشراء وقت البيع تقدير — يتوسم مقدَّر');
  assert.equal(withPrice.costUnknown, false, 'التقدير مش مجهول — الرقم موجود وموسوم');
  const noPrice = acc.consumeFifoLayers([], 'p1', 2, 0, { atSaleTime: true });
  assert.equal(noPrice.costUnknown, true, 'بلا سعر ولا طبقة ⇒ مجهولة، ما تتحسبش صفراً');
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
