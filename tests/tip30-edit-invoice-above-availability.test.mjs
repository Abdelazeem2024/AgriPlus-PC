/**
 * tip30-mأ (حكم المالك، 11 ديسمبر): تعديل فاتورة قديمة فوق المتاح ما يقيّمش بيع قديم بسعر النهاردة.
 *
 * العيب: updateInvoice كان بيمرّر `product.purchasePrice` (سعر شراء **النهاردة**) كتكلفة احتياطية
 * مع `atSaleTime: true`، فلو الكمية الجديدة أكبر من الطبقات المتاحة، الجزء الزيادة بيتقيّم بسعر
 * شراء النهاردة — رقم مالوش علاقة بتكلفة وقت البيع.
 *
 * القاعدة: تكلفة وقت البيع من سطر الفاتورة الأصلي. مجهولة ⇒ السطر مجهول، مش سعر يوم تاني.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }
async function runAll() {
  for (const [name, fn] of queue) {
    try { await fn(); console.log('  ✓', name); passed++; }
    catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
  }
}

const tmp = path.join(ROOT, `.tip30m-a-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { consumeFifoLayers } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const layer = (q, cost) => ({ id: 'L' + q, productId: 'p1', quantity: q, unitCost: cost, receiptId: 'R1', date: '2026-11-01' });

test('زيادة عن المتاح بتاخد تكلفة سطر البيع الأصلي مش سعر النهاردة', () => {
  // طبقة واحدة 5 وحدات بتكلفة 100، والفاتورة القديمة 5 وحدات بتكلفة 100، والتعديل 8 وحدات
  const out = A.consumeFifoLayers([layer(5, 100)], 'p1', 8, 100, { atSaleTime: true });
  assert.equal(out.shortfall, 3, 'الزيادة المفروضة 3 وحدات: ' + out.shortfall);
  assert.equal(out.costUnknown, false, 'السطر اتوسم مجهول مع إن التكلفة الأصلية معروفة');
  assert.equal(out.averageCost, 100, 'المتوسط: ' + out.averageCost);
});

test('ضابط: العيب القديم موثّق — سعر النهاردة بيدخل في تقييم بيع قديم', () => {
  // المسار القديم: النداء بيمرّر سعر شراء النهاردة (250) كتكلفة احتياطية
  const old = A.consumeFifoLayers([layer(5, 100)], 'p1', 8, 250, { atSaleTime: true });
  assert.equal(old.averageCost, 156.25, 'العيب القديم مش ظاهر: ' + old.averageCost);
  // المسار الجديد: النداء بيمرّر تكلفة سطر البيع الأصلي (100) ويثق فيها
  const now = A.consumeFifoLayers([layer(5, 100)], 'p1', 8, 100, { atSaleTime: true });
  assert.equal(now.averageCost, 100, 'اتقيّم بسعر غلط: ' + now.averageCost);
  assert.equal(now.costUnknown, false);
});

test('تكلفة أصلية مجهولة: السطر مجهول، ومفيش رقم بيتخلق', () => {
  const out = A.consumeFifoLayers([layer(5, 100)], 'p1', 8, 0, { atSaleTime: false });
  assert.equal(out.costUnknown, true, 'السطر ما اتوسمش مجهول');
});

await runAll();
console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
