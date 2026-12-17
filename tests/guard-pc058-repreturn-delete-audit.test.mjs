/**
 *
 * **القاعدة:** حذف مرتجع مندوب بيتسجل في سجل التدقيق بقيمته (٢٠٠) وكميته.
 * حارس سلوكي — PC-058: حذف مرتجع مندوب لازم يفضل مقروء في سجل التدقيق بقيمته.
 * بعد الحذف، أحدث سطر تدقيق للمرتجع لازم يسمّي القيمة (200) — مش اسم المندوب بس.
 * لو الإصلاح اتشال (سطر بلا قيمة)، الحارس بيفشل.
 */
import { mount, seedHistory, L } from './super/common.mjs';
const today = L.todayLocalDate();
const m = await mount({ initialData: seedHistory(), tag:'guard-pc058' });
const ctx = m.ctx();
await ctx.addStockReceipt({ representativeId:'r1', representativeName:'مندوب أ', items:[{productId:'p1',productName:'مبيد أ',quantity:4,unitCost:100}], totalValue:400, paidAmount:0, date: today, notes:'' });
await m.settle(300);
await ctx.addRepresentativeReturn({ representativeId:'r1', representativeName:'مندوب أ', items:[{productId:'p1',productName:'مبيد أ',quantity:2,unitPrice:100}], totalValue:200, date: today, notes:'' });
await m.settle(300);
const before = m.saved();
const rr = (before.representativeReturns||[])[0];
ctx.deleteRepresentativeReturn(rr.id);
await m.settle(400);
const after = m.saved();
const fail = [];
{ const __agriCond = ((after.representativeReturns||[]).length !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('المرتجع ماتمسحش'); }
const del = (after.auditLogs||[]).filter(l => String(l.action||'') === 'delete' && String(l.entity||l.entityType||'') === 'representativeReturn');
{ const __agriCond = (!del.length); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش سطر تدقيق للحذف');
else {
  const text = del.map(l => String(l.details || l.description || '')).join(' | ');
  { const __agriCond = (!/200/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('سطر الحذف مافيهوش القيمة (200): «' + text.slice(0, 90) + '»'); }
  { const __agriCond = (!/2/.test(text.replace(/200/g,'')) && !/كمية|قطعة|وحدة/.test(text)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('سطر الحذف مافيهوش الكمية'); }
} }
if (fail.length) { console.error('FAIL: PC-058 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-058 — حذف مرتجع المندوب مسجّل بقيمته');
process.exit(0);
