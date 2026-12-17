/**
 * حارس — REP-01: اتجاه رصيد المندوب في كشف الحساب.
 *
 * **القاعدة (قرار المالك، ١٤ ديسمبر — تصحيح):** المندوب مندوب شركة المبيدات، والمحل بيشتري منه.
 * رصيد المندوب = مستلم − مرتجع − مدفوع.
 *   موجب ⇒ **المستحق للمندوب على المحل** (المحل استلم بضاعة ودفع أقل).
 *   سالب ⇒ **المستحق للمحل على المندوب** (المحل دفع أكتر من اللي استلمه).
 * السيناريو المزدوج: (١) استلم ١٠٠٠ ودفع ٥٠٠ ⇒ +٥٠٠ ⇒ الكشف لازم يقول «المستحق للمندوب على المحل».
 *                   (٢) استلم ١٠٠٠ ودفع ١٢٠٠ ⇒ −٢٠٠ ⇒ الكشف لازم يقول «المستحق للمحل على المندوب».
 */
import { mount, seedHistory, L } from './super/common.mjs';
import { renderPage } from './super/page.mjs';

async function run(received, paid, tag) {
  const m = await mount({ initialData: seedHistory(), tag });
  const ctx = m.ctx();
  await ctx.addStockReceipt({
    representativeId: 'r1', representativeName: 'مندوب أ',
    items: [{ productId: 'p1', productName: 'مبيد أ', quantity: received / 20, unitCost: 20 }],
    totalValue: received, paidAmount: paid, date: '2026-12-01', notes: ''
  });
  await m.settle(400);
  const s = m.saved();
  const bal = L.getRepresentativeBalance('r1', s);
  const p = await renderPage('RepresentativeStatement', { ...m.ctx(), data: s }, { id: 'r1' }, m.stub);
  const txt = p.text || '';
  return {
    balance: Number(bal.balance),
    saysRepOwed: /المستحق للمندوب على المحل/.test(txt),
    saysShopOwed: /المستحق للمحل على المندوب/.test(txt)
  };
}

// (٣) صفحة قائمة المندوبين: نفس الرصيد الموجب لازم تقول «له عند المحل»
async function listLabel() {
  const m = await mount({ initialData: seedHistory(), tag: 'grep01c' });
  const ctx = m.ctx();
  await ctx.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 50, unitCost: 20 }], totalValue: 1000, paidAmount: 500, date: '2026-12-01', notes: '' });
  await m.settle(400);
  const s = m.saved();
  const p = await renderPage('Representatives', { ...m.ctx(), data: s }, {}, m.stub);
  const t = p.text || '';
  return { balance: Number(L.getRepresentativeBalance('r1', s).balance), saysRepOwed: /له عند المحل/.test(t), saysShopOwed: /عليه للمحل/.test(t) };
}
const c = await listLabel();
const a = await run(1000, 500, 'grep01a');
const b = await run(1000, 1200, 'grep01b');
const fail = [];
{ const __agriCond = (a.balance !== 500); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`(١) الرصيد ${a.balance} بدل +٥٠٠ (= ١٠٠٠ مستلم − ٥٠٠ مدفوع)`); }
{ const __agriCond = (!a.saysRepOwed); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(١) الكشف مش بيقول «المستحق للمندوب على المحل» والرصيد موجب +٥٠٠'); }
{ const __agriCond = (a.saysShopOwed); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(١) الكشف بيقول «المستحق للمحل على المندوب» والرصيد موجب — الاتجاه مقلوب'); }
{ const __agriCond = (b.balance !== -200); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`(٢) الرصيد ${b.balance} بدل −٢٠٠ (= ١٠٠٠ مستلم − ١٢٠٠ مدفوع)`); }
{ const __agriCond = (!b.saysShopOwed); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(٢) الكشف مش بيقول «المستحق للمحل على المندوب» والرصيد سالب −٢٠٠'); }
{ const __agriCond = (b.saysRepOwed); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(٢) الكشف بيقول «المستحق للمندوب على المحل» والرصيد سالب — الاتجاه مقلوب'); }
{ const __agriCond = (c.balance !== 500); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`(٣) رصيد القائمة ${c.balance} بدل +٥٠٠`); }
{ const __agriCond = (!c.saysRepOwed); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('(٣) قائمة المندوبين مش بتقول «له عند المحل» والرصيد موجب — السطحين متخالفين'); }
if (fail.length) { console.error('FAIL: REP-01 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: REP-01 — +٥٠٠ ⇒ المستحق للمندوب على المحل (والقائمة: له عند المحل) · −٢٠٠ ⇒ المستحق للمحل على المندوب');
process.exit(0);
