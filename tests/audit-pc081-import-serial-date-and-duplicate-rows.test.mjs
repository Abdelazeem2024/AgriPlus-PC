/**
 * **القاعدة:** تاريخ الصلاحية الجاي من Excel كرقم تسلسلي بيتحوّل لتاريخ ميلادي حقيقي
 * (45292 ⇒ 2024-01-01)، وصفّين لنفس الصنف غير المسجّل بيفضلوا **سطرين** بكمياتهم — مفيش صف بيضيع.
 *
 * حارس سلوكي — PC-081: استيراد أول المدة (لصق من Excel).
 * بيقيس نفس الدوال اللي المودال بينادي عليها في مسار اللصق:
 *   `parseCsvOrTsvText` (النص الملزوق ⇒ صفوف) ⇒ `planUnmatchedRowImport` (خطة الإنشاء) ⇒
 *   `buildOpeningItemsFromUnmatchedRows` (سطور المستند). مفيش قياس على نص الكود.
 *
 * السيناريو (الأرقام محسوبة من السيناريو، مش مقروءة من البرنامج):
 *  - صفّين لصنف غير مسجّل «سماد جديد»: ١٠ وحدات بدفعة A وصلاحية 45292، و٥ وحدات بدفعة B وصلاحية 14/12/2026.
 *  - النتيجة المطلوبة: صنف واحد يتعمل، **سطرين** في المستند، مجموع الكمية ١٥،
 *    والصلاحيات 2024-01-01 و 2026-12-14.
 */
import { mount, seedHistory, L } from './super/common.mjs';

const m = await mount({ initialData: seedHistory(), tag: 'pc081' });
const s = m.saved();

const fail = [];
for (const fn of ['parseCsvOrTsvText', 'planUnmatchedRowImport', 'buildOpeningItemsFromUnmatchedRows', 'normalizeExpiryDateCell']) {
  { const __agriCond = (typeof L[fn] !== 'function'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`مفيش دالة ${fn} في الشجرة`); }
}
if (fail.length) { console.error('FAIL: PC-081 — ' + fail.join(' · ')); process.exit(1); }

const paste = [
  'اسم الصنف\tالوحدة\tالكمية\tسعر التكلفة\tالشركة\tالمندوب\tرقم الدفعة\tتاريخ الصلاحية',
  'سماد جديد\tكيس\t10\t120\tشركة أ\tمندوب أ\tA\t45292',
  'سماد جديد\tكيس\t5\t120\tشركة أ\tمندوب أ\tB\t14/12/2026'
].join('\n');

const report = L.parseCsvOrTsvText(paste, s.products, s.representatives);

{ const __agriCond = (report.unmatchedRows.length !== 2); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الصفوف غير المسجلة = ${report.unmatchedRows.length} بدل 2`); }
const exp = report.unmatchedRows.map(r => r.expiryDate);
{ const __agriCond = (!exp.includes('2024-01-01')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الصلاحية التسلسلية 45292 اتخزنت «${exp[0]}» بدل 2024-01-01`); }
{ const __agriCond = (!exp.includes('2026-12-14')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الصلاحية 14/12/2026 اتخزنت «${exp[1]}» بدل 2026-12-14`); }

// خطة الإنشاء: اسم واحد للإنشاء، صفّين للسطور
const plan = L.planUnmatchedRowImport(report.unmatchedRows);
{ const __agriCond = (plan.toCreate.length !== 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`أصناف هتتعمل = ${plan.toCreate.length} بدل 1 (الاسم يتكرر مرة واحدة)`); }
{ const __agriCond = (plan.priced.length !== 2); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`صفوف مسعّرة داخلة المستند = ${plan.priced.length} بدل 2`); }

// سطور المستند: صنف واحد اتعمل، وسطر لكل صف
const created = [{ id: 'new-1', name: 'سماد جديد', unit: 'كيس', company: 'شركة أ', purchasePrice: 120 }];
const items = L.buildOpeningItemsFromUnmatchedRows(plan.priced, created, s.representatives);
const totalQty = items.reduce((a, it) => a + Number(it.quantity || 0), 0);
{ const __agriCond = (items.length !== 2); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سطور المستند = ${items.length} بدل 2 — صف ضاع`); }
{ const __agriCond = (Number(totalQty) !== 15); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`مجموع الكمية في المستند = ${totalQty} بدل 15 (١٠ + ٥)`); }
const itemExp = items.map(it => it.expiryDate);
if (!itemExp.includes('2024-01-01') || !itemExp.includes('2026-12-14')) {
  globalThis.__agriCheck?.(0, 1); fail.push(`صلاحيات سطور المستند = ${JSON.stringify(itemExp)} — المفروض 2024-01-01 و 2026-12-14`);
}
{ const __agriCond = (items.some(it => it.productId !== 'new-1')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('سطر في المستند مش مربوط بالصنف اللي اتعمل'); }

// تطبيع الخلية نفسها: الصيغ والحالات المستحيلة
const cases = [
  [45292, '2024-01-01'],
  ['45658', '2025-01-01'],
  ['14/12/2026', '2026-12-14'],
  ['2026-12-01T00:00:00.000Z', '2026-12-01'],
  ['2026-12-01', '2026-12-01'],
  ['2026-13-45', '2026-13-45'],
  ['', undefined]
];
for (const [raw, want] of cases) {
  const got = L.normalizeExpiryDateCell(raw);
  { const __agriCond = (got !== want); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`تطبيع «${raw}» = «${got}» بدل «${want}»`); }
}

if (fail.length) { console.error('FAIL: PC-081 — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: PC-081 — صلاحية 45292 ⇒ 2024-01-01 · صفّين لصنف واحد ⇒ سطرين بمجموع ١٥ كيس · الحالات المستحيلة بتفضل زي ما هي`);
process.exit(0);
