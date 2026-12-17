/**
 * PC-067 (مقاس ١٥ ديسمبر) — ورقة التكلفة بتسمّي **مرتجعات المندوبين** و**تسويات الجرد** كأسباب
 * للفرق، وبتدخلهم في المعادلة الرباعية.
 *
 * قبل الإصلاح: مرتجع مندوب بـ٢٥٠ وتسوية جرد بـ١٠٠ في الفترة كانوا بره المعادلة ⇒ الورقة تطبع
 * «فرق قائم — السبب مش معروف» والمستندين مسمّيين في نفس الشاشة.
 *
 * تحديث ١٥ ديسمبر (قرار AGP-170): **مرتجع المندوب بيخرج من مخزون المحل** (البضاعة بترجع للمندوب)،
 * فإشارته في المعادلة **بالسالب**. الحارس ده كان بيفترض الإشارة القديمة (بالموجب) وده اللي خلّاه
 * أحمر على `fbe8714c0bb6` وأخضر على `79ff64ea25fe` — القياس غلط مش البرنامج. الأرقام اتظبطت
 * على الإشارة المقروءة في AGP-170، والنص المتوقع بقى «خرج من المخزون».
 * الحارس بيقيس الورقة نفسها (buildCostSheet) — نفس الدالة اللي الشاشة والطبع بيقروا منها.
 */
import assert from 'node:assert/strict';
import { importTs } from './helpers/repro/_harness.mjs';

const ROOT = process.cwd();
const L = await importTs(ROOT, 'src/lib/booksSheet.ts');
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const base = {
  fromDate: '2026-12-01', toDate: '2026-12-31',
  // أول المدة ١٠٠٠ · مشتريات ٠ · مرتجع مندوب ٢٥٠ **خارج** المخزون · تسوية جرد ١٠٠ داخلة
  // ⇒ المخزون المتوقع ١٠٠٠ − ٢٥٠ + ١٠٠ = ٨٥٠، فالتقييم ٨٥٠ يقفل المعادلة بفرق صفر
  openingStock: { value: 1000, units: 10, lines: 1, heldByRepsValue: 0, unknownLines: 0 },
  valuation: { value: 850, layers: 2, unknownLayers: 0 },
  costOfSales: 0,
  purchases: { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] },
  returnsToStock: { value: 0, count: 0, unknownCount: 0 },
  repReturnsToStock: { value: 250, count: 1, unknownCount: 0 },
  inventoryAdjustments: { value: 100, count: 1, unknownCount: 0 },
  basis: { rebuilt: false }
};

const sheet = L.buildCostSheet(base);
const allText = [sheet.title, ...(sheet.scope || []), ...(sheet.rows || []).map(r => r.join(' | '))].join('\n');

eq('١) المعادلة بتقفل: أول المدة − مرتجع مندوب + تسوية جرد − آخر المخزون − التكلفة = ٠',
  /المعادلة الرباعية/.test(allText), false); // مفيش سطر فرق لأن الفرق صفر
eq('٢) سطر «مرتجعات مندوبين دخلت المخزون» على الورقة بقيمته',
  (sheet.rows || []).some(r => /مرتجعات مندوبين/.test(String(r[0])) && /250/.test(String(r[1]))), true);
eq('٣) سطر «تسويات الجرد» على الورقة بقيمته',
  (sheet.rows || []).some(r => /تسويات الجرد/.test(String(r[0])) && /100/.test(String(r[1]))), true);
eq('٤) مفيش «السبب مش معروف» على الورقة', /السبب مش معروف/.test(allText), false);

// الحالة اللي فيها فرق فعلي: الورقة بتسمّي السببين بأرقامهم بدل «مش معروف»
// فرق ١٥٠ قائم: التقييم ٧٠٠ والمتوقع ٨٥٠
const gapSheet = L.buildCostSheet({ ...base, valuation: { value: 700, layers: 2, unknownLayers: 0 } });
const gapText = [...(gapSheet.scope || []), ...(gapSheet.rows || []).map(r => r.join(' | '))].join('\n');
eq('٥) فرق ١٥٠ متبقّي ⇒ الورقة بتقول «فرق قائم» وبتسمّي مرتجع المندوب بقيمته',
  /فرق قائم/.test(gapText) && /مرتجع مندوب خرج من المخزون بقيمة/.test(gapText), true);
eq('٦) وبتسمّي تسوية الجرد بقيمتها', /تسوية جرد.*غيّرت المخزون بقيمة/.test(gapText), true);
eq('٧) ومفيش «السبب مش معروف» — السببين مسمّيين', /السبب مش معروف/.test(gapText), false);
eq('٨) والفرق نفسه ١٥٠', /150/.test(gapText), true);

if (fail > 0) { console.log(`PC-067 guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`PC-067 guard: ${pass} passed, ${fail} failed`);
process.exit(0);
