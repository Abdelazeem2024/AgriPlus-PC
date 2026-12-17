/**
 *
 * **القاعدة:** تقييم المخزون = Σ(كمية الطبقة × تكلفتها) ⇒ ٢×١٠٠ = ٢٠٠ · الربح المؤكد = الإيراد − التكلفة ⇒ ٣٠٠ − ٢٠٠ = ١٠٠.
 * حارس سلوكي — PC-063: تعديل تاريخ فاتورة سطرها مجهول التكلفة.
 * (١) تكلفة الطبقة ما تتصفّرش والتقييم يفضل سليم.
 * (٢) لما تاريخ السطر يبقى بعد الطبقة، تكلفته بقت معروفة ⇒ الوسم `costUnknown` لازم يروح
 *     والربح المؤكد يحسبها. لو الإصلاح اتشال، الحارس بيفشل.
 *
 * **القاعدة المكتوبة اللي التوقع مبني عليها (مش سلوك البرنامج):**
 * - استلام ٤ وحدات @١٠٠ · بيع وحدتين ⇒ المتبقي طبقة ٢ وحدة @١٠٠ ⇒ **التقييم = ٢ × ١٠٠ = ٢٠٠**.
 * - الفاتورة: إيراد ٢ × ١٥٠ = ٣٠٠ · تكلفة ٢ × ١٠٠ = ٢٠٠ ⇒ **الربح المؤكد = ٣٠٠ − ٢٠٠ = ١٠٠**.
 * - رصيد الصنف = ٤ − ٢ = ٢. تكلفة السطر = ١٠٠ (تكلفة الطبقة اللي اتخصمت منه).
 * الأرقام دي محسوبة من الكميات والأسعار في السيناريو، مش مقروءة من مخرَج البرنامج.
 */
import { mount, seedHistory, L, OLD } from './super/common.mjs';
const P2 = { id:'p2', name:'سماد ب', tradeName:'', activeIngredient:'', concentration:'', company:'شركة', unit:'كيس',
  purchasePrice:40, salePrice:150, minStock:0, currentStock:0, category:'fertilizer', notes:'', createdAt:OLD, updatedAt:OLD };
const m = await mount({ initialData: seedHistory({ products:[P2], inventoryLayers:[], stockReceipts:[] }), tag:'guard-pc063' });
const ctx = m.ctx();
await ctx.addStockReceipt({ representativeId:'r1', representativeName:'مندوب أ', items:[{productId:'p2',productName:'سماد ب',quantity:4,unitCost:100}], totalValue:400, paidAmount:0, date:'2026-12-10', notes:'' });
await m.settle(200);
await ctx.addInvoice({ customerId:'c1', customerName:'مزارع أ', items:[{productId:'p2',productName:'سماد ب',quantity:2,unitPrice:150,total:300}], subtotal:300, discount:0, total:300, notes:'', date:'2026-12-05' }, 0);
await m.settle(300);
const invFull = m.saved().invoices[0];
const invId = invFull.id;
const before = L.getInventoryValuation(m.saved().inventoryLayers || []);
// الشاشة بتبعت الفاتورة كاملة — الكائن الكامل هو المسار الحقيقي
await ctx.updateInvoice(invId, { ...invFull, date:'2026-12-12' });
await m.settle(450);
const s = m.saved();
const layers = (s.inventoryLayers||[]).filter(l => l.productId === 'p2');
const after = L.getInventoryValuation(s.inventoryLayers || []);
const stock = (s.products.find(p=>p.id==='p2')||{}).currentStock;
const edited = (s.invoices.find(i=>i.id===invId)||{}).items?.[0] || {};
const pf = L.getProfitSummary(s.invoices, L.liveReturns(s.returns), s.products);
const fail = [];
{ const __agriCond = (Number(after.value) !== 200); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`تقييم المخزون بعد التعديل = ${after.value} بدل 200 (= ٢ وحدة × ١٠٠)`); }
{ const __agriCond = (layers.some(l => !(Number(l.unitCost) > 0))); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('طبقة بتكلفة صفر: ' + JSON.stringify(layers.map(l=>[l.quantity,l.unitCost]))); }
{ const __agriCond = (Number(stock) !== 2); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`رصيد الصنف = ${stock} بدل 2`); }
{ const __agriCond = (Number(edited.costAtSale) !== 100); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`السطر المعدَّل تكلفته ${edited.costAtSale} بدل 100`); }
{ const __agriCond = (edited.costUnknown === true); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('السطر المعدَّل فضل موسوم «تكلفة غير معروفة» بعد ما تاريخه بقى بعد الطبقة'); }
{ const __agriCond = (Number(pf.knownNetProfit) !== 100); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`الربح المؤكد ${pf.knownNetProfit} بدل 100 (= ٣٠٠ إيراد − ٢٠٠ تكلفة) — ربح الفاتورة المعدَّلة مش محسوب`); }
if (fail.length) { console.error('FAIL: PC-063 — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: PC-063 — التقييم ${before.value}←${after.value} · السطر تكلفته ${edited.costAtSale} بلا وسم مجهول · الربح المؤكد ${pf.knownNetProfit}`);
process.exit(0);
