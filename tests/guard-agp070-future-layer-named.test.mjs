/**
 * AGP-070 (C-NEW-7 · R-132) — «استبعاد الطبقة المستقبلية من التقييم بلا تسمية وبلا اتساق».
 *
 * الطبقة اللي تاريخها بعد تاريخ المستند «لسه ما وصلتش» وقت المستند. القاعدة (PC-063): الوحدة
 * بتتخصم من الرف (المخزون يفضل صح)، وتكلفتها **مجهولة** للفترة دي — مش صفر معلوم ولا سعر من
 * المستقبل. العيب المقاس: الاستبعاد كان بيحصل بصامت — الرقم بيطلع مجهول من غير ما حد يعرف ليه،
 * وسعر المستقبل كان بيتقرا كأنه تكلفة مقروءة.
 *
 * الحارس بيقيس على `consumeFifoLayers` الحقيقي:
 *  ١) طبقة مستقبلية وحدها ⇒ `futureStockQty` بتسمّي الكمية، والتكلفة مجهولة (مش سعر المستقبل).
 *  ٢) طبقة قديمة + طبقة مستقبلية ⇒ التقييم من القديمة بس، والباقي موسوم `futureStock`.
 *  ٣) السطر الموسوم `futureStock` بيحمل `costUnknown` (الحكم) وتكلفة طبقته الحقيقية (عشان الرف).
 *  ٤) الطبقة اللي قبل التاريخ بتتقيّم عادي (تحكّم إيجابي).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `agp070-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { consumeFifoLayers } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const layer = (id, date, quantity, unitCost) => ({ id, productId: 'p1', quantity, unitCost, date, seq: 1 });

test('طبقة مستقبلية وحدها ⇒ الكمية المستقبلية مسمّاة والتكلفة مجهولة', () => {
  const layers = [layer('l-future', '2026-12-20', 10, 500)];
  const r = consumeFifoLayers(layers, 'p1', 4, 0, { notAfterDate: '2026-12-10' });
  assert.equal(r.futureStockQty, 4, 'الكمية المستقبلية مش مسمّاة: ' + r.futureStockQty);
  assert.equal(r.costUnknown, true, 'التكلفة مش موسومة مجهولة');
  assert.notEqual(r.averageCost, 500, 'سعر الطبقة المستقبلية اتقرا كتكلفة معلومة: ' + r.averageCost);
});

test('طبقة قديمة + مستقبلية ⇒ التقييم من القديمة، والباقي موسوم futureStock', () => {
  const layers = [layer('l-old', '2026-12-01', 2, 100), layer('l-future', '2026-12-20', 10, 500)];
  const r = consumeFifoLayers(layers, 'p1', 5, 0, { notAfterDate: '2026-12-10' });
  // تكلفة الفترة كلها **مجهولة** لأن جزء منها من طبقة ما وصلتش (averageCost = 0 مع costUnknown)،
  // والمهم إن الرقم مش سعر المستقبل، وإن الجزء القديم حامل تكلفته الحقيقية في `consumed`.
  assert.equal(r.costUnknown, true, 'الفترة اللي فيها جزء مستقبلي مش موسومة مجهولة');
  assert.equal(r.averageCost, 0, 'التقييم طلع رقم معلوم: ' + r.averageCost);
  const oldPart = (r.consumed || []).find((p) => p.futureStock !== true);
  assert.equal(Number(oldPart && oldPart.unitCost), 100, 'الجزء القديم مش حامل تكلفة ١٠٠: ' + JSON.stringify(oldPart));
  const futureParts = (r.consumed || []).filter((p) => p.futureStock === true);
  assert.ok(futureParts.length > 0, 'مفيش جزء موسوم futureStock');
  assert.equal(futureParts.reduce((s, p) => s + Number(p.quantity || 0), 0), 3, 'كمية الجزء المستقبلي غلط');
  for (const part of futureParts) {
    assert.equal(Number(part.unitCost), 500, 'الجزء المستقبلي مش حاملًا تكلفة طبقته (الرف هيتصفّر)');
  }
  assert.equal(r.futureStockQty, 3, 'الكمية المستقبلية الكلية غلط: ' + r.futureStockQty);
});

test('كل الطبقات قبل التاريخ ⇒ تقييم عادي بلا وسم مستقبلي', () => {
  const layers = [layer('l1', '2026-12-01', 5, 100)];
  const r = consumeFifoLayers(layers, 'p1', 3, 0, { notAfterDate: '2026-12-10' });
  assert.equal(r.futureStockQty, 0, 'فيه كمية مستقبلية في مستند تاريخه بعد الطبقة');
  assert.equal(r.averageCost, 100, 'التقييم غلط: ' + r.averageCost);
  assert.equal((r.consumed || []).some((p) => p.futureStock === true), false, 'فيه وسم futureStock غلط');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
