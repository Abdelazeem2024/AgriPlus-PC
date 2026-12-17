/**
 *
 * **القاعدة:** العجز = المبيع − المتاح (٣) · السطر اللي اتكلف من غير طبقة موسوم مجهول/تقديري · والربح المؤكد ٠ لأن مفيش تكلفة معروفة.
 * حارس سلوكي — PC-018/021: بيع بلا مخزون ثم استلام بيغطي جزء من العجز.
 * لو الإصلاح اتشال (سطر البيع بيتكلّف بصمت من استلام لاحق كأنه تكلفة مؤكدة، أو العجز مش مسجّل)،
 * الحارس ده بيفشل. بيمسك الباب من الشاشة/المتجر الحقيقي: بيع، استلام، ثم قراءة المستند المحفوظ.
 */
import { mount, seedHistory, L, OLD } from './super/common.mjs';
const P2 = { id:'p2', name:'سماد ب', tradeName:'', activeIngredient:'', concentration:'', company:'شركة', unit:'كيس',
  purchasePrice:40, salePrice:100, minStock:0, currentStock:0, category:'fertilizer', notes:'', createdAt:OLD, updatedAt:OLD };
const today = L.todayLocalDate();
const m = await mount({ initialData: seedHistory({ products:[P2], inventoryLayers:[], stockReceipts:[] }), tag:'guard-pc018' });
const ctx = m.ctx();
await ctx.addInvoice({ customerId:'c1', customerName:'مزارع أ', items:[{productId:'p2',productName:'سماد ب',quantity:5,unitPrice:100,total:500}], subtotal:500, discount:0, total:500, notes:'', date:'2026-12-01' }, 0);
await m.settle(250);
await ctx.addStockReceipt({ representativeId:'r1', representativeName:'مندوب أ', items:[{productId:'p2',productName:'سماد ب',quantity:2,unitCost:100}], totalValue:200, paidAmount:0, date:'2026-12-12', notes:'' });
await m.settle(300);
const s = m.saved();
const line = (s.invoices[0].items||[])[0] || {};
const prod = (s.products||[]).find(p => p.id === 'p2') || {};
const fail = [];
// ١) السطر لازم يكون معلَّم: تكلفة تقديرية أو غير معروفة — مش تكلفة مؤكدة صامتة.
{ const __agriCond = (!(line.costEstimated === true || line.costUnknown === true)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('سطر البيع اتكلّف بصمت كتكلفة مؤكدة (costEstimated/costUnknown مش متسجلين)'); }
// ٢) العجز لازم يكون مسجّل بالرقم (٥ مطلوبة - ٢ مستلمة = ٣).
{ const __agriCond = (Number(line.stockShortfall) !== 3); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`العجز المسجّل على السطر = ${line.stockShortfall} بدل 3`); }
// ٣) المخزون ما يتقصّش بصمت: ٢ مستلمة - ٥ مبيعة = -3.
{ const __agriCond = (Number(prod.currentStock) !== -3); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`رصيد الصنف = ${prod.currentStock} بدل -3`); }
// ٤) الربح المؤكد ما يعتبرش السطر ده ربح معروف.
const p = L.getProfitSummary(s.invoices, L.liveReturns(s.returns), s.products);
{ const __agriCond = (Number(p.unknownCostLines) < 1); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`عدّاد السطور مجهولة التكلفة = ${p.unknownCostLines} بدل 1 على الأقل`); }
{ const __agriCond = (Number(p.knownNetProfit) !== 0); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الربح المؤكد = ${p.knownNetProfit} بدل 0 (سطر مجهول التكلفة دخل الربح)`); }
if (fail.length) { console.error('FAIL: PC-018/021 — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: PC-018/021 — السطر معلَّم (تقديري/مجهول)، العجز ${line.stockShortfall}، الرصيد ${prod.currentStock}، والربح المؤكد ${p.knownNetProfit} مع ${p.unknownCostLines} سطر مجهول`);
process.exit(0);
