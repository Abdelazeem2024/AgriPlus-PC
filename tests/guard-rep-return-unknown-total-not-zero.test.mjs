/**
 * عيب مقاس على `4b42638519f4` (وكيل المحاكاة): مرتجع مندوب كل سطوره **مجهولة التكلفة** كان بيعرض
 * «إجمالي القيمة **0.00 ج.م**» — صفر كدليل — بينما سطر الصنف نفسه مكتوب «قيمة غير معروفة».
 *
 * السبب: `priceRepReturnByFifo` بترجّع `total = 0` لما كل السطور مجهولة، والدالة القديمة كانت
 * بترجّع `null` فالشاشة تطبع «غير معروفة». الصفر مش تكلفة معروفة.
 *
 * الحارس بيقيس دالة التسعير اللي الشاشة والحفظ بيقروا منها، وبيتحقق كمان إن التسعير الجزئي
 * (سطر معروف + سطر مجهول) لسه بيرجّع رقم — عشان ما نصلحش حالة بكسر حالة.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();

const { register } = await import('node:module');
register(new URL('./helpers/repro/_ts_hooks.mjs', import.meta.url));
const mod = await import(path.join(ROOT, 'src/lib/repReturnPricing.ts'));
const { priceRepReturnByFifo } = mod;

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const items = [
  { productId: 'p1', productName: 'مانكوزيب', quantity: 1 },
  { productId: 'p2', productName: 'أميدا', quantity: 2 }
];

// ── (١) كل السطور مجهولة (مفيش طبقات خالص)
const allUnknown = priceRepReturnByFifo(items, []);
console.log('  كل السطور مجهولة ⇒ ' + JSON.stringify({ total: allUnknown.total, unknownLines: allUnknown.unknownLines, allUnknown: allUnknown.allUnknown }));
eq('١) الإجمالي «غير معروف» (null) مش صفر', allUnknown.total, null);
eq('٢) والسطور كلها موسومة مجهولة', allUnknown.unknownLines, 2);
eq('٣) ومفيش صفر مدسوس في أي سطر', allUnknown.lines.every((l) => l.unknown === true && l.total === 0), true);

// ── (٢) تسعير جزئي: سطر معروف + سطر مجهول ⇒ رقم صح
const layers = [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'r1', date: '2026-12-01' }];
const partial = priceRepReturnByFifo(items, layers);
console.log('  جزئي ⇒ ' + JSON.stringify({ total: partial.total, unknownLines: partial.unknownLines, allUnknown: partial.allUnknown }));
eq('٤) جزئي بلا تكلفة يدوية لا يُحفظ وإجماليه غير معروف', partial.total, null);
eq('٥) والسطر المعروف وحده ١×١٠٠', partial.lines[0].total, 100);
eq('٦) وسطر واحد بس مجهول', partial.unknownLines, 1);

// ── (٣) كل السطور معروفة ⇒ رقم كامل
const known = priceRepReturnByFifo([{ productId: 'p1', quantity: 2 }], layers);
eq('٧) كله معروف ⇒ ٢٠٠', known.total, 200);

// ── (٤) سطر واحد مجهول من غير طبقات ⇒ «غير معروف» كمان (مش صفر)
const single = priceRepReturnByFifo([{ productId: 'p9', quantity: 1 }], layers);
eq('٨) صنف بلا طبقة ⇒ الإجمالي غير معروف', single.total, null);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
