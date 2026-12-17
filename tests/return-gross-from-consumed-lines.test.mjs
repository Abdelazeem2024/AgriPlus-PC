/**
 * الإجمالي المعروض في مرتجع بيتحسب من سطور الفاتورة اللي اتستهلكت، مش من سعر بند المرتجع.
 *
 * المقيس على 1.7.26/1.7.27 (`src/lib/discount.ts:196-197`): `grossPi` كان
 * `reduce(كمية المرتجع × سعر بند المرتجع)`، والخصم `max(0, gross − net)`. لما سعر المرتجع يختلف
 * عن سعر السطر، المعاينة في `src/pages/CustomerReturns.tsx` بتعرض «خصم ٠» وصافي أكبر من الإجمالي.
 * المثال المرجعي: إجمالي ٧٥٠، خصم ٠، صافي ٨٧٠ — والصافي هو الرقم الصح واللي بيتحفظ.
 *
 * الإصلاح: كل وحدة بتتاخد بسعر **سطرها** في الفاتورة (نفس `consumeLines`)، فالإجمالي المعروض
 * ≥ الصافي دايماً، والخصم المعروض = الإجمالي − الصافي. الصافي ما اتغيّرش.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-ret-gross-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/discount.ts'))};`,
    resolveDir: path.resolve('.'),
    loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const mod = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch {}

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// الحالة المرجعية من المراجع: سطر بسعر ٨٧، والمرتجع اتسجّل بسعر ٧٥ ⇒ الإجمالي المعروض ٧٥٠
// والصافي ٨٧٠. المطلوب: الإجمالي = ٨٧٠، الخصم = ٠، والصافي يفضل ٨٧٠.
const invoice = [{ id: 'L1', productId: 'p1', quantity: 10, unitPrice: 87, total: 870 }];

await test('١) سعر المرتجع أقل من سعر السطر: الإجمالي المعروض ≥ الصافي (مش ٧٥٠ مقابل ٨٧٠)', () => {
  const r = mod.netReturnTotalForInvoice(invoice, 0, [{ productId: 'p1', unitPrice: 75, quantity: 10 }]);
  assert.equal(r.netPi, 87000, 'الصافي اتغيّر: ' + r.netPi);
  assert.ok(r.grossPi >= r.netPi, `الإجمالي المعروض (${r.grossPi}) أصغر من الصافي (${r.netPi})`);
  assert.equal(r.grossPi, 87000, 'الإجمالي المعروض لسه من سعر بند المرتجع: ' + r.grossPi);
});

await test('٢) الخصم المعروض = الإجمالي − الصافي (صفر هنا، مش سالب ولا مصنوع)', () => {
  const r = mod.netReturnTotalForInvoice(invoice, 0, [{ productId: 'p1', unitPrice: 75, quantity: 10 }]);
  assert.equal(r.discountPi, r.grossPi - r.netPi, 'الخصم المعروض مش الفرق بين الإجمالي والصافي');
  assert.equal(r.discountPi, 0, 'الخصم المعروض اتغيّر: ' + r.discountPi);
});

await test('٣) ضابط: سعر المرتجع = سعر السطر ⇒ نفس الأرقام زي قبل الإصلاح', () => {
  const r = mod.netReturnTotalForInvoice(invoice, 0, [{ productId: 'p1', unitPrice: 87, quantity: 10 }]);
  assert.deepEqual({ net: r.netPi, gross: r.grossPi, disc: r.discountPi }, { net: 87000, gross: 87000, disc: 0 });
});

// فاتورة عليها خصم حقيقي + مرتجع بسعر مختلف: الصافي ما يتغيّرش، والإجمالي من السطور.
const discounted = [
  { id: 'L1', productId: 'p1', quantity: 5, unitPrice: 184.72, total: 923.6 },
  { id: 'L2', productId: 'p2', quantity: 32.75, unitPrice: 155.99, total: 5108.67 }
];

await test('٤) فاتورة بخصم + سعر مرتجع مختلف: الصافي زي ما هو، والإجمالي من سطور الفاتورة', () => {
  const withLinePrice = mod.netReturnTotalForInvoice(discounted, 153.76, [{ productId: 'p2', unitPrice: 155.99, quantity: 37.75 }]);
  const withOtherPrice = mod.netReturnTotalForInvoice(discounted, 153.76, [{ productId: 'p2', unitPrice: 140, quantity: 37.75 }]);
  assert.equal(withOtherPrice.netPi, withLinePrice.netPi, 'سعر بند المرتجع غيّر الصافي');
  assert.equal(withOtherPrice.grossPi, withLinePrice.grossPi, 'سعر بند المرتجع غيّر الإجمالي المعروض');
  assert.ok(withOtherPrice.grossPi >= withOtherPrice.netPi, 'الإجمالي المعروض أصغر من الصافي');
  assert.equal(withOtherPrice.discountPi, withOtherPrice.grossPi - withOtherPrice.netPi, 'الخصم المعروض مش الفرق');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
