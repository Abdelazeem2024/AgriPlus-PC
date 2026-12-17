/**
 * **القاعدة (قرار ١٤ ديسمبر):** كل تاريخ مستورد بيتحوّل لصيغة واحدة `YYYY-MM-DD` محلي؛
 * المستقبلي بيتحفظ بتأكيد صريح بس؛ المستحيل **ما بيتحفظش** ويتسمّى؛ والقديم جدًا بيتحفظ بتحذير.
 *
 * حارس سلوكي — تطبيع تواريخ الاستيراد.
 * الأشكال الستة المطلوبة: 1900-01-01 (قديم جدًا) · 2100-12-31 (مستقبلي) · ISO بـZ · 14/12/2026 ·
 * 2026-12-14 · 2026-13-45 (مستحيل) — والشكل النهائي واحد، والمستحيل مرفوض، والمستقبلي بتأكيد.
 * الأرقام دي من السيناريو، مش من مخرَج البرنامج.
 */
import { mount, seedHistory, L, OLD } from './super/common.mjs';

const TODAY = '2026-12-14';
const fail = [];

for (const fn of ['readImportDate', 'prepareImportedData', 'parseCsvOrTsvText']) {
  { const __agriCond = (typeof L[fn] !== 'function'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`مفيش دالة ${fn} في الشجرة`); }
}
if (fail.length) { console.error('FAIL: تواريخ الاستيراد — ' + fail.join(' · ')); process.exit(1); }

// (١) الأشكال الستة على القارئ نفسه
const isoZ = '2026-12-01T22:30:00.000Z';
const isoZLocal = (() => {
  const d = new Date(isoZ);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const cases = [
  ['1900-01-01', '1900-01-01', { ancient: true }],
  ['2100-12-31', '2100-12-31', { future: true }],
  [isoZ, isoZLocal, {}],
  ['14/12/2026', '2026-12-14', {}],
  ['2026-12-14', '2026-12-14', {}],
  [45292, '2024-01-01', {}]
];
for (const [raw, want, flags] of cases) {
  const r = L.readImportDate(raw, TODAY);
  if (!r.ok) { globalThis.__agriCheck?.(0, 1); fail.push(`«${raw}» اترفض بدل ما يتطبّع لـ${want}`); continue; }
  { const __agriCond = (r.value !== want); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«${raw}» ⇒ ${r.value} بدل ${want}`); }
  { const __agriCond = (flags.future && !r.future); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«${raw}» مش متوسّم مستقبلي`); }
  { const __agriCond = (flags.ancient && !r.ancient); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«${raw}» مش متوسّم قديم جدًا`); }
}
const impossible = L.readImportDate('2026-13-45', TODAY);
{ const __agriCond = (impossible.ok); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('2026-13-45 اتقبل — المستحيل لازم يترفض');
else { const __agriCond = (impossible.reason !== 'impossible'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سبب رفض 2026-13-45 = ${impossible.reason} بدل impossible`); } }
const impossible2 = L.readImportDate('31/13/2026', TODAY);
{ const __agriCond = (impossible2.ok); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('31/13/2026 اتقبل — المستحيل لازم يترفض'); }

// (٢) بيانات مستوردة فيها الأشكال الستة كتواريخ فواتير
const mkInv = (id, date, total = 100) => ({ id, customerId: 'c1', customerName: 'مزارع أ', items: [], subtotal: total, discount: 0, total, paid: 0, notes: '', date, createdAt: OLD, updatedAt: OLD });
const raw = seedHistory({
  invoices: [
    mkInv('inv-ancient', '1900-01-01'),
    mkInv('inv-future', '2100-12-31'),
    mkInv('inv-iso', isoZ),
    mkInv('inv-dmy', '14/12/2026'),
    mkInv('inv-ok', '2026-12-14'),
    mkInv('inv-bad', '2026-13-45')
  ]
});

// (أ) بلا تأكيد مستقبلي: المستحيل والمستقبلي مش في البيانات
const p1 = L.prepareImportedData(raw, { today: TODAY });
const ids1 = (p1.data.invoices || []).map((i) => i.id);
{ const __agriCond = (ids1.includes('inv-bad')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة بتاريخ مستحيل اتخزنت (لازم تتشال)'); }
{ const __agriCond = (ids1.includes('inv-future')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة المستقبلية اتخزنت بلا تأكيد (لازم تتشال)'); }
{ const __agriCond = (!p1.report.invalid.some((x) => x.id === 'inv-bad' && /2026-13-45/.test(x.raw))); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة المستحيلة مش مسمّاة في التقرير بالقيمة اللي كتبها المستخدم'); }
{ const __agriCond = (!p1.report.future.some((x) => x.id === 'inv-future')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة المستقبلية مش مسمّاة في التقرير'); }
{ const __agriCond = (!p1.report.ancient.some((x) => x.id === 'inv-ancient')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة القديمة جدًا مش متوسّمة بتحذير'); }
const okInv = (p1.data.invoices || []).find((i) => i.id === 'inv-ok');
{ const __agriCond = (!okInv || okInv.date !== '2026-12-14'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة العادية تاريخها مش 2026-12-14'); }
const dmy = (p1.data.invoices || []).find((i) => i.id === 'inv-dmy');
{ const __agriCond = (!dmy || dmy.date !== '2026-12-14'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`14/12/2026 ⇒ ${dmy && dmy.date} بدل 2026-12-14`); }
const iso = (p1.data.invoices || []).find((i) => i.id === 'inv-iso');
{ const __agriCond = (!iso || iso.date !== isoZLocal); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`ISO بـZ ⇒ ${iso && iso.date} بدل ${isoZLocal} (توقيت الجهاز)`); }
const ancient = (p1.data.invoices || []).find((i) => i.id === 'inv-ancient');
{ const __agriCond = (!ancient || ancient.date !== '1900-01-01'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة القديمة جدًا اتغيّر تاريخها بدل ما تتحفظ بصيغة موحّدة'); }
// المستحيل ما دخلش ولا مجموعة تانية
for (const k of ['collections', 'returns', 'stockReceipts']) {
  { const __agriCond = ((p1.data[k] || []).some((r) => r.id === 'inv-bad')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الفاتورة المستحيلة دخلت ${k}`); }
}

// (ب) بتأكيد صريح: المستقبلي بيتحفظ بصيغة موحّدة
const p2 = L.prepareImportedData(raw, { today: TODAY, acceptFuture: true });
const fut = (p2.data.invoices || []).find((i) => i.id === 'inv-future');
{ const __agriCond = (!fut || fut.date !== '2100-12-31'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('المستقبلي ما اتحفظش بعد التأكيد الصريح'); }
{ const __agriCond = ((p2.data.invoices || []).some((i) => i.id === 'inv-bad')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('المستحيل اتخزن مع التأكيد المستقبلي'); }

// (ج) الفاتورة اللي تاريخها اتطبّع بتظهر في مدى ديسمبر
const december = (p2.data.invoices || []).filter((i) => String(i.date || '').slice(0, 7) === '2026-12');
{ const __agriCond = (!december.some((i) => i.id === 'inv-dmy')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الفاتورة 14/12/2026 مش داخلة في مدى ديسمبر بعد التطبيع'); }

// (٣) استيراد ملف أول المدة: تاريخ صلاحية مستحيل يرفض الصف بالاسم، والتسلسلي يتطبّع، والمستقبلي بتحذير
const m = await mount({ initialData: seedHistory(), tag: 'importdates' });
const s = m.saved();
const paste = [
  'اسم الصنف\tالوحدة\tالكمية\tسعر التكلفة\tالشركة\tالمندوب\tرقم الدفعة\tتاريخ الصلاحية',
  'مبيد أ\tعبوة\t10\t120\tشركة أ\tمندوب أ\tA\t45292',
  'سماد ب\tكيس\t5\t100\tشركة أ\tمندوب أ\tB\t31/13/2026',
  'مبيد ج\tعبوة\t7\t90\tشركة أ\tمندوب أ\tC\t2100-12-31'
].join('\n');
const report = L.parseCsvOrTsvText(paste, s.products, s.representatives);
const badRow = (report.invalidRows || []).find((r) => /31\/13\/2026/.test(String(r.reason)));
{ const __agriCond = (!badRow); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('صف تاريخه 31/13/2026 مش مرفوض في الاستيراد'); }
{ const __agriCond = (badRow && badRow.rowNumber !== 3); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الصف المرفوض رقمه ${badRow.rowNumber} بدل 3`); }
const badItem = (report.items || []).find((i) => i.name === 'سماد ب' || i.productName === 'سماد ب');
{ const __agriCond = (badItem); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الصف المستحيل دخل سطور المستند'); }
const good = (report.items || []).find((i) => (i.productName || i.name) === 'مبيد أ');
{ const __agriCond = (!good); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('صف الصلاحية التسلسلية مش في المستند');
else { const __agriCond = (good.expiryDate !== '2024-01-01'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`صلاحية 45292 ⇒ ${good.expiryDate} بدل 2024-01-01`); } }
const warn = (report.dateWarnings || []).find((w) => w.kind === 'future');
{ const __agriCond = (!warn); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('صلاحية مستقبلية (2100-12-31) بلا تحذير «التاريخ في المستقبل»'); }

if (fail.length) { console.error('FAIL: تواريخ الاستيراد — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: تواريخ الاستيراد — الستة أشكال بصيغة واحدة (ISO بـZ ⇒ ${isoZLocal}) · المستحيل مرفوض بالاسم (صف 3) · المستقبلي بتأكيد · القديم بتحذير · وديسمبر بيلاقي فاتورته`);
process.exit(0);
