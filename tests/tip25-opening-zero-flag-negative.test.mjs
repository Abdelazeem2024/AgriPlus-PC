/**
 * tip25 — {0، وسم} للقراءة مجهول وللتحقق مرفوض، والسالب بيتقال إنه سالب.
 *
 * حكم المالك (10 ديسمبر): الصفر مش تكلفة، والوسم بيقول مجهول — فالشاشة والكشف ما يعرضوش
 * «0.00 معروف» لسطر متوسّم. وعند الاعتماد الصفر المكتوب يفضل مرفوض، بس الرسالة تقول «امسح الصفر»
 * بدل ما تقترح تعليم وسم معلَّم أصلاً. والسالب رسالته تقول سالب، مش «مش رقم».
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

const tmp = path.join(ROOT, `.tip25zf-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve(ROOT, 'src/lib/openingInventory.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const oi = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const NOW = '2026-01-01T00:00:00.000Z';
const product = { id: 'p1', name: 'سكر', tradeName: '', unit: 'كيس', company: 'عام', purchasePrice: 0, salePrice: 10, minStock: 0, currentStock: 0, category: 'عام', notes: '', createdAt: NOW, updatedAt: NOW };
const line = (over) => ({ id: 'x', productId: 'p1', productName: 'سكر', unit: 'كيس', quantity: 10, supplierCompany: 'غير محدد', representativeName: 'غير محدد', ...over });
const doc = (items) => ({ id: 'd1', docNumber: 'OPN-1', status: 'draft', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat', items, groups: [], notes: '' });
const validate = (items) => oi.validateOpeningDocument(doc(items), [product], { existingDocs: [] });

test('للقراءة: {0، وسم} = مجهول — مش صفر معروف', () => {
  assert.deepEqual(oi.openingLineValue(line({ unitCost: 0, costUnknown: true })), { value: null, kind: 'unknown' });
});

test('للقراءة: {0} بلا وسم يفضل صفراً (وهو مرفوض عند الاعتماد)', () => {
  assert.deepEqual(oi.openingLineValue(line({ unitCost: 0 })), { value: 0, kind: 'zero' });
});

test('إجمالي المستند: {0، وسم} بيتعدّ مجهولاً ويُستبعد (القيمة المعروفة ٠٫٠٠ وبند مجهول ١)', () => {
  const t = oi.recalcOpeningDocTotals([line({ unitCost: 0, costUnknown: true }), line({ unitCost: 200 })]);
  assert.equal(t.unknownCostCount, 1);
  assert.equal(t.totalValuedAmount, 2000);
});

test('عند الاعتماد: {0، وسم} مرفوض برسالة «امسح الصفر» — مش «علّم التكلفة غير معروفة»', () => {
  const v = validate([line({ unitCost: 0, costUnknown: true })]);
  const err = v.errors.find(e => e.code === 'ZERO_COST');
  assert.ok(err, JSON.stringify(v.errors));
  assert.match(err.message, /امسح الصفر/);
  assert.doesNotMatch(err.message, /علّم «التكلفة غير معروفة»/);
});

test('السالب: رمز NEGATIVE_COST ورسالته تقول سالب', () => {
  const v = validate([line({ unitCost: '-50' })]);
  const err = v.errors.find(e => e.code === 'NEGATIVE_COST');
  assert.ok(err, JSON.stringify(v.errors));
  assert.match(err.message, /سالب/);
});

test('الاستيراد: خلية «-50» صف مرفوض برسالة سالب، مش «مش رقم»', () => {
  const csv = 'اسم الصنف,الوحدة,الكمية,سعر التكلفة,الشركة\n"سكر",كيس,10,"-50",عام\n';
  const rep = oi.parseCsvOrTsvText(csv, [product], []);
  assert.equal(rep.invalidRows.length, 1, JSON.stringify(rep.invalidRows));
  assert.match(rep.invalidRows[0].reason, /سالب/, rep.invalidRows[0].reason);
});


test('سلّم واحد: الاستيراد والتحقق بيدّوا نفس الحكم على الستة أشكال (مقبول/مرفوض)', () => {
  const shapes = ['150', '', 0, '150-200', '-50', '150,5'];
  const importVerdict = (cell) => {
    const csv = 'اسم الصنف,الوحدة,الكمية,سعر التكلفة,الشركة\n"سكر",كيس,10,"' + String(cell) + '",عام\n';
    const rep = oi.parseCsvOrTsvText(csv, [product], []);
    return { ok: rep.invalidRows.length === 0, reason: rep.invalidRows[0]?.reason || '' };
  };
  const validateVerdict = (cell) => {
    // الخلية المكتوب فيها 0 صريحة = هدية معروفة (متوسط ١٤)؛ مقابلها في التحقق وسم «معروفة» صريح،
    // أما الصفر العاري بلا وسم فمرفوض/مجهول (مقاس فوق) — الشكلان مش نفس الشكل.
    const item = cell === '' ? line({ unitCost: null }) : (cell === 0 ? line({ unitCost: 0, costUnknown: false }) : line({ unitCost: cell }));
    const v = validate([item]);
    return { ok: v.errors.length === 0, reason: v.errors[0]?.message || '' };
  };
  for (const shape of shapes) {
    const a = importVerdict(shape), b = validateVerdict(shape);
    assert.equal(a.ok, b.ok, `شكل ${JSON.stringify(shape)}: استيراد ${a.ok} / تحقق ${b.ok} — ${a.reason} | ${b.reason}`);
  }
  // واتنين منهم رسالتهم بتسمّي نفس المشكلة، مش وصف مختلف لنفس السطر.
  assert.match(importVerdict('-50').reason, /سالب/);
  assert.match(validateVerdict('-50').reason, /سالب/);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
