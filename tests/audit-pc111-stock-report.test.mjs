/**
 * **القاعدة:** الصنف اللي رصيده أقل من صفر حالته «سالب» مش «منخفض»، والصنف اللي عليه كمية
 * وصفر طبقات تكلفة وحداته **مش معدودة** في التقييم ولازم يتسمّى باسمه.
 *
 * حارس سلوكي — PC-111: تقرير المخزون.
 * السيناريو (الأرقام محسوبة من السيناريو نفسه، مش مقروءة من البرنامج):
 *  - «مبيد أ»: رصيد ١٠ بطبقة ١٠×١٠٠ ⇒ تقييم ١٠٠٠.
 *  - «سماد ب»: رصيد ١٠ وصفر طبقات وتكلفة شراء غير مسجّلة ⇒ ١٠ وحدات مجهولة القيمة،
 *    التقييم يفضل ١٠٠٠ والصنف لازم يتسمّى «سماد ب».
 *  - «مبيد ج»: رصيد −٥ والحد الأدنى ٠ ⇒ حالته «سالب» مش «منخفض».
 *  - «مبيد د»: رصيد ٢ والحد الأدنى ٥ ⇒ «منخفض» (حالة تالتة مختلفة).
 *
 * الحارس بيقيس الشاشة المرسومة (Reports) مش نص الكود: سطر الأصناف السالبة بأسمائها،
 * وسطر الأصناف المجهولة التكلفة بأسمائها، وقيمة التقييم، ودالة الحالة نفسها.
 */
import { mount, seedHistory, L, OLD } from './super/common.mjs';
import { renderPage } from './super/page.mjs';

const P = (id, name, stock, min, purchase) => ({
  id, name, tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة',
  purchasePrice: purchase, salePrice: 150, minStock: min, currentStock: stock,
  category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD
});
const products = [
  P('p1', 'مبيد أ', 10, 0, 100),
  P('p2', 'سماد ب', 10, 0, null), // كمية بلا طبقة وبلا تكلفة
  P('p3', 'مبيد ج', -5, 0, 60), // رصيد سالب
  P('p4', 'مبيد د', 2, 5, 70) // تحت الحد الأدنى
];
const inventoryLayers = [
  { id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'r-old', date: '2026-10-01', seq: 1, createdAt: OLD },
  { id: 'l4', productId: 'p4', quantity: 2, unitCost: 70, receiptId: 'r-old', date: '2026-10-01', seq: 2, createdAt: OLD }
];

const m = await mount({ initialData: seedHistory({ products, inventoryLayers }), tag: 'pc111' });
await m.settle(200);
const s = m.saved();

const p = await renderPage('Reports', { ...m.ctx(), data: s }, {}, m.stub);
const txt = p.text || '';

const val = L.getInventoryValuation(s.inventoryLayers || [], s.products || []);
const unknownNames = (val.unknownLayerProductIds || [])
  .map((id) => (s.products || []).find((x) => x.id === id)?.name || id);

const fail = [];
// ١) الأرقام
// التقييم = p1 ١٠×١٠٠ + p4 ٢×٧٠ = ١٠٠٠ + ١٤٠ = ١١٤٠ (وحدات «سماد ب» مجهولة ومش داخلة)
{ const __agriCond = (Number(val.value) !== 1140); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`التقييم ${val.value} بدل 1140 (= 1000 + 140)`); }
// ٢) الوحدات بلا طبقة معدودة مجهولة ومسمّاة
{ const __agriCond = (!(val.unknownLayers >= 1)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الكمية بلا طبقة مش محسوبة مجهولة (unknownLayers = ' + val.unknownLayers + ')'); }
{ const __agriCond = (!unknownNames.includes('سماد ب')); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الصنف «سماد ب» (١٠ وحدات بلا طبقة) مش مسمّى في المجهول: ' + JSON.stringify(unknownNames)); }

// ٣) الشاشة: سطر الأصناف السالبة بالاسم والكمية
{ const __agriCond = (!/صنف برصيد سالب/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الشاشة مفيش فيها سطر «صنف برصيد سالب»'); }
{ const __agriCond = (!/مبيد ج/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الشاشة مش بتسمّي الصنف السالب «مبيد ج»'); }
{ const __agriCond = (!/-5|−5/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الشاشة مش بتقول كمية الصنف السالب (-5)'); }
// ٤) الشاشة: الأصناف المجهولة التكلفة بالاسم
{ const __agriCond = (!/غير معروفة خارج التقييم/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الشاشة مفيش فيها سطر التكلفة غير المعروفة خارج التقييم'); }
{ const __agriCond = (!/سماد ب/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الشاشة مش بتسمّي الصنف المجهول «سماد ب»'); }

// ٥) دالة الحالة: السالب حالة تالتة
const cases = [
  [-5, 0, 'سالب'],
  [2, 5, 'منخفض'],
  [50, 5, 'طبيعي']
];
for (const [stock, min, want] of cases) {
  const got = typeof L.stockStateLabel === 'function' ? L.stockStateLabel(stock, min) : '(مفيش دالة حالة)';
  { const __agriCond = (got !== want); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`حالة رصيد ${stock} والحد ${min} = «${got}» بدل «${want}»`); }
}

// ٦) ورقة المخزون: ١٢ عموداً فيها الطبقات وقيمتها والكمية بلا تكلفة معروفة
//    وعمودا الطبقات المستقبلية المستبعدة (R-132) — كانوا ١٠ قبل ما يتضافوا.
const report = L.buildStockReportRows(s.products || [], s.inventoryLayers || []);
{ const __agriCond = (typeof L.buildStockReportRows !== 'function'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش دالة أعمدة ورقة المخزون');
else {
  { const __agriCond = (report.headers.length !== 12); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`أعمدة الورقة ${report.headers.length} بدل 12`); }
  for (const want of ['كمية الطبقات', 'قيمة الطبقات', 'كمية بلا تكلفة معروفة', 'طبقات مستقبلية مستبعدة', 'قيمة المستقبلية المستبعدة']) {
    { const __agriCond = (!report.headers.includes(want)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`عمود «${want}» مش في الورقة`); }
  }
  const rowOf = (name) => report.rows.find((r) => r[0] === name) || [];
  const r1 = rowOf('مبيد أ');
  const r2 = rowOf('سماد ب');
  const r3 = rowOf('مبيد ج');
  { const __agriCond = (Number(r1[7]) !== 10 || Number(r1[8]) !== 1000); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«مبيد أ»: كمية الطبقات ${r1[7]} وقيمتها ${r1[8]} بدل 10 و1000`); }
  { const __agriCond = (Number(r2[9]) !== 10); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«سماد ب» (بلا طبقات): الكمية بلا تكلفة ${r2[9]} بدل 10`); }
  { const __agriCond = (Number(r1[10]) !== 0 || Number(r1[11]) !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«مبيد أ»: مستقبلية مستبعدة ${r1[10]}/${r1[11]} بدل 0/0 (مفيش طبقات مستقبلية في السيناريو)`); }
  { const __agriCond = (String(r3[6]) !== 'سالب'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«مبيد ج» حالته «${r3[6]}» بدل «سالب»`); }
  { const __agriCond = (Number(r3[2]) !== -5); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`«مبيد ج» رصيده في الورقة ${r3[2]} بدل -5`); }
} }

// ٧) لوحة تنبيهات المخزون: السالب أولاً ومتوسّم «رصيد سالب — محتاج جرد»
const dash = await renderPage('Dashboard', { ...m.ctx(), data: s }, {}, m.stub);
const dashText = dash.text || '';
{ const __agriCond = (!/رصيد سالب — محتاج جرد/.test(dashText)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('لوحة التنبيهات مفيش فيها وسم «رصيد سالب — محتاج جرد»'); }
{
  const iNeg = dashText.indexOf('مبيد ج');
  const iLow = dashText.indexOf('مبيد د');
  { const __agriCond = (iNeg < 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الصنف السالب مش في لوحة التنبيهات'); }
  { const __agriCond = (iLow > 0 && iNeg > iLow); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الصنف السالب مش الأول في لوحة التنبيهات (الترتيب غلط)'); }
}

if (fail.length) { console.error('FAIL: PC-111 — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: PC-111 — التقييم ${val.value} · مجهول مسمّى (${unknownNames.join('، ')}) · ورقة ١٢ عموداً (طبقات/قيمة/بلا تكلفة/مستقبلية مستبعدة) · السالب أولاً ومتوسّم «رصيد سالب — محتاج جرد»`);
process.exit(0);
