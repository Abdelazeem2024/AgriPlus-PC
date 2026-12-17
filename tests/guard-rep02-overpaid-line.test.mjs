/**
 *
 * **القاعدة:** المدفوع أكتر من المستلم ⇒ سطر «دفعة زيادة» بالمبلغ (٢٠) والتاريخ، وهو نفسه الفرق اللي بيطلّع الرصيد سالب — مش رقم تالت.
 * حارس — REP-02: «دفعة زيادة» في كشف المندوب.
 * **القاعدة المكتوبة:** لما المدفوع يزيد عن المستلم، الكشف لازم يعرض سطر «دفعة زيادة» بالمبلغ والتاريخ
 * (٢٠ في السيناريو ده)، ويبقى المبلغ ده هو نفسه الفرق اللي بيطلّع الرصيد سالب — مش رقم تالت.
 * الحارس ده **أحمر على الزيب الحالي**: مفيش سطر ولا مبلغ ولا تاريخ.
 */
import { mount, seedHistory, L } from './super/common.mjs';
import { renderPage } from './super/page.mjs';
const today = L.todayLocalDate();
const m = await mount({ initialData: seedHistory(), tag: 'grep02' });
const ctx = m.ctx();
await ctx.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 5, unitCost: 20 }], totalValue: 100, paidAmount: 80, date: '2026-12-01', notes: '' });
await m.settle(300);
const rec = (m.saved().stockReceipts || [])[0];
await ctx.updateStockReceipt(rec.id, { representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 3, unitCost: 20 }], paidAmount: 80, date: '2026-12-01', notes: '' }, 0);
await m.settle(400);
const s = m.saved();
const p = await renderPage('RepresentativeStatement', { ...m.ctx(), data: s }, { id: 'r1' }, m.stub);
const txt = p.text || '';
const fail = [];
{ const __agriCond = (!/دفعة زيادة/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش سطر «دفعة زيادة» في كشف المندوب');
else {
  { const __agriCond = (!/20(\.00)?/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('سطر دفعة الزيادة بلا مبلغ ٢٠'); }
  { const __agriCond = (!/ديسمبر|2026-12-01|1 ديسمبر/.test(txt)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('سطر دفعة الزيادة بلا تاريخ'); }
} }
if (fail.length) { console.error('FAIL: REP-02 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: REP-02 — الكشف بيعرض دفعة زيادة ٢٠ بتاريخها');
process.exit(0);
