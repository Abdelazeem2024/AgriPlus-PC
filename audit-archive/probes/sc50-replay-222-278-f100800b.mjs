/** س٥٠ — إعادة إنتاج حالة ٢٢٢ مقابل ٢٧٨ (بذرة ١٣٠٠٠، السلسلة ٦، الخطوات ١→٨) بالترتيب الحرفي.
 *  ترتيب التسجيل هو اللي بيفرق: استلام ٢×١٣٩ مسجّل الأول بتاريخ 13/12، وبعده تعديل فاتورة بيرجّع
 *  ٣ وحدات، وبعده استلام ٥×٨٣ مسجّل أخيراً وبتاريخ أقدم 12/12. */
import { mount, seedHistory, makeChecks, L, r2, OLD } from './common.mjs';
import { fifoFromDocs } from './oracle.mjs';
const P2 = { id:'p2', name:'سماد ب', tradeName:'', activeIngredient:'', concentration:'', company:'شركة', unit:'كيس',
  purchasePrice:40, salePrice:60, minStock:0, currentStock:0, category:'fertilizer', notes:'', createdAt:OLD, updatedAt:OLD };
const m = await mount({ initialData: seedHistory({ products:[P2], inventoryLayers:[], stockReceipts:[] }), tag:'sc50' });
const ctx = m.ctx(); const c = makeChecks(); const today = L.todayLocalDate();
const show = (label) => {
  const s = m.saved(); const ls = (s.inventoryLayers || []).filter(l => l.productId === 'p2');
  const layers = L.getInventoryValuation(ls).value, oracle = fifoFromDocs(s, today).value;
  c.note(label, JSON.stringify({ stock: s.products.find(p => p.id === 'p2').currentStock, layers, oracle,
    layersDump: ls.map(l => [l.quantity, l.unitCost, String(l.receiptId || '').slice(0, 10), String(l.date || '')]),
    invs: (s.invoices || []).map(i => [String(i.date).slice(0,10), i.items.map(x => [x.quantity, x.costAtSale, x.stockShortfall || 0])]) }));
  return s;
};
// ١) فاتورة ٤×١٢٢ بتاريخ 13/12 (والرصيد صفر)
await ctx.addInvoice({ customerId:'c1', customerName:'مزارع أ', items:[{productId:'p2',productName:'سماد ب',quantity:4,unitPrice:122,total:488}], subtotal:488, discount:0, total:488, notes:'', date:'2026-12-13' }, 0);
await m.settle();
// ٢) استلام ٢×١٣٩ بتاريخ 13/12
await ctx.addStockReceipt({ representativeId:'r1', representativeName:'مندوب أ', items:[{productId:'p2',productName:'سماد ب',quantity:2,unitCost:139}], totalValue:278, paidAmount:0, date:'2026-12-13', notes:'' });
await m.settle();
// ٤) فاتورة ٤×٧٨ بتاريخ 13/12
await ctx.addInvoice({ customerId:'c1', customerName:'مزارع أ', items:[{productId:'p2',productName:'سماد ب',quantity:4,unitPrice:78,total:312}], subtotal:312, discount:0, total:312, notes:'', date:'2026-12-13' }, 0);
await m.settle();
let s = m.saved();
// ٧) تعديل الفاتورة الأولى من ٤ إلى ١ (بتاريخها 13/12)
await ctx.updateInvoice(s.invoices[0].id, { items:[{productId:'p2',productName:'سماد ب',quantity:1,unitPrice:122,total:122}], subtotal:122, discount:0, total:122, notes:'', date:'2026-12-13' });
await m.settle();
show('بعد التعديل ٤←١');
// ٨) استلام ٥×٨٣ بتاريخ 12/12 (أقدم من كل حاجة)
await ctx.addStockReceipt({ representativeId:'r1', representativeName:'مندوب أ', items:[{productId:'p2',productName:'سماد ب',quantity:5,unitCost:83}], totalValue:415, paidAmount:0, date:'2026-12-12', notes:'' });
await m.settle();
s = show('بعد استلام ٥×٨٣ بتاريخ 12/12');
const ls = (s.inventoryLayers || []).filter(l => l.productId === 'p2');
const layers = L.getInventoryValuation(ls).value, oracle = fifoFromDocs(s, today).value;
c.eq('الطبقات = الأوراكل (المتوقع ٢٧٨)', oracle, layers);
c.note('الفرق', String(r2(layers - oracle)));
const bad = c.dump('s50-replay-222-278', { alerts: m.alerts }); process.exit(bad ? 1 : 0);
