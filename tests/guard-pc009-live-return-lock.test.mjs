/**
 *
 * **القاعدة:** فاتورة عليها مرتجع ساري: الأصناف/العميل/الخصم مقفولين، الملاحظة والتاريخ مفتوحين، وقيمة المرتجع ١٥٠ ما تتغيّرش.
 * حارس سلوكي — PC-009: فاتورة عليها مرتجع سارٍ.
 * المطلوب: الأصناف/العميل/الخصم مقفولين برسالة تسمّي السبب (تعديلهم بيكسر أرباح الفاتورة)،
 * والملاحظة والتاريخ يتعدّلوا عادي، والمرتجع يفضل ساري وقيمته ثابتة.
 * لو الإصلاح اتشال (الفاتورة بقت مقفولة بالكامل، أو بقت مفتوحة بالكامل)، الحارس بيفشل.
 */
import { mount, seedHistory, L } from './super/common.mjs';
const m = await mount({ initialData: seedHistory(), tag:'guard-pc009' });
const ctx = m.ctx();
await ctx.addInvoice({ customerId:'c1', customerName:'مزارع أ', items:[{productId:'p1',productName:'مبيد أ',quantity:2,unitPrice:150,total:300}], subtotal:300, discount:0, total:300, notes:'', date:'2026-12-05' }, 0);
await m.settle(250);
let s = m.saved();
const inv = s.invoices[0];
await ctx.addReturn({ invoiceId: inv.id, customerId:'c1', customerName:'مزارع أ', items:[{productId:'p1',productName:'مبيد أ',quantity:1,unitPrice:150,total:150}], total:150, refundAmount:0, date:'2026-12-06', notes:'' });
await m.settle(300);
s = m.saved();
const live = (s.returns||[]).length;
const fail = [];
// (١) تعديل الأصناف لازم يترفض برسالة تسمّي السبب
m.alerts.length = 0; m.confirms.length = 0;
const rItems = await ctx.updateInvoice(inv.id, { ...inv, items:[{productId:'p1',productName:'مبيد أ',quantity:3,unitPrice:150,total:450}], subtotal:450, total:450 });
await m.settle(250);
const alertText = (m.alerts||[]).join(' | ');
{ const __agriCond = (rItems === true); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('تعديل الأصناف اتقبل مع وجود مرتجع ساري'); }
{ const __agriCond = (!/مرتجع/.test(alertText)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش رسالة بتسمّي المرتجع كسبب للقفل: ' + alertText.slice(0,80)); }
// (٢) الملاحظة لازم تتقبل
m.alerts.length = 0; m.confirms.length = 0;
const rNote = await ctx.updateInvoice(inv.id, { ...(m.saved().invoices[0]), notes:'ملاحظة بعد المرتجع' });
await m.settle(250);
const noteNow = (m.saved().invoices[0]||{}).notes;
{ const __agriCond = (rNote !== true || noteNow !== 'ملاحظة بعد المرتجع'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`تعديل الملاحظة مرفوض (accepted=${rNote}, note=${JSON.stringify(noteNow)})`); }
// (٣) المرتجع لسه ساري وقيمته ما اتغيرتش
const s2 = m.saved();
const retValue = (s2.returns||[]).reduce((t,r)=>t+Number(r.total||0),0);
{ const __agriCond = ((s2.returns||[]).length !== live); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`عدد المرتجعات اتغير من ${live} لـ${(s2.returns||[]).length}`); }
{ const __agriCond = (Math.abs(retValue - 150) > 0.004); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`قيمة المرتجع بقت ${retValue} بدل 150`); }
if (fail.length) { console.error('FAIL: PC-009 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-009 — الأصناف مقفولة برسالة «' + alertText.split('\n')[0].slice(0,60) + '» والملاحظة اتعدّلت والمرتجع ساري بقيمة ' + retValue);
process.exit(0);
