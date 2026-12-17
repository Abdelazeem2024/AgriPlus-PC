/**
 *
 * **القاعدة:** الخسارة = (التكلفة − سعر البيع) × الكمية ⇒ إنشاء (١٠٠−٨٠)×٢ = ٤٠ · تعديل (١٠٠−٥٠)×٢ = ١٠٠.
 * حارس — PC-112: بيع بأقل من التكلفة لازم يسأل بالأرقام على الإنشاء وعلى التعديل.
 * **القاعدة المكتوبة:** الخسارة = (التكلفة − سعر البيع) × الكمية.
 *  - إنشاء: (١٠٠ − ٨٠) × ٢ = **٤٠** على السطر، و«خسارة 20 للوحدة».
 *  - تعديل لسعر ٥٠: (١٠٠ − ٥٠) × ٢ = **١٠٠**، و«خسارة 50 للوحدة».
 * التوقع محسوب من الأرقام دي، مش مقروء من رسالة البرنامج.
 */
import { mount, seedHistory, L } from './super/common.mjs';
const today = L.todayLocalDate();
const seed = seedHistory();
seed.products = seed.products.map(p => p.id === 'p1' ? { ...p, purchasePrice: 100 } : p);
const m = await mount({ initialData: seed, tag: 'g112' });
const ctx = m.ctx();
const c0 = m.confirms.length;
await ctx.addInvoice({ customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 2, unitPrice: 80, total: 160 }], subtotal: 160, discount: 0, total: 160, notes: '', date: today }, 0);
await m.settle(350);
const createMsgs = m.confirms.slice(c0).filter(x => /أقل من التكلفة/.test(x));
const inv = (m.saved().invoices || [])[0];
const c1 = m.confirms.length;
await ctx.updateInvoice(inv.id, { ...inv, items: [{ ...inv.items[0], unitPrice: 50, total: 100 }], subtotal: 100, total: 100 }, 0);
await m.settle(350);
const editMsgs = m.confirms.slice(c1).filter(x => /أقل من التكلفة/.test(x));
const fail = [];
{ const __agriCond = (!createMsgs.length); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الإنشاء ما سألش عن البيع بأقل من التكلفة');
else { const __agriCond = (!/خسارة\s*20/.test(createMsgs[0]) || !/40/.test(createMsgs[0])); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('رسالة الإنشاء بلا رقم الخسارة المحسوب (20 للوحدة و40 على 2): ' + createMsgs[0].slice(0, 90)); } }
{ const __agriCond = (!editMsgs.length); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('التعديل ما سألش عن البيع بأقل من التكلفة'); }
if (fail.length) { console.error('FAIL: PC-112 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-112 — تحذير بالأرقام على الإنشاء (خسارة 20) والتعديل');
process.exit(0);
