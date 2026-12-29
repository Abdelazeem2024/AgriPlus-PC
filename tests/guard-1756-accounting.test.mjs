/**
 * 1.7.56 محاسبة: عجز مختلط، دفعة افتتاحية، سقف مسترد غير مرتبط،
 * مرتجع مندوب استلم صفراً، حذف مندوب برصيد افتتاحي، خزنة اليوم الموحدة.
 * أرقام حاكمة: 5×100 + 3×120 = 860 تكلفة، إيراد 2400، ربح 1540.
 */
import assert from 'node:assert/strict';
import { mount, seedHistory, L, OLD } from './super/common.mjs';

const today = L.todayLocalDate();
const P = (id, name, stock) => ({ id, name, tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: stock, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD });
const m = await mount({
  tag: 'guard-1756-acct',
  initialData: seedHistory({
    products: [P('p1', 'مبيد أ', 5)],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'r-old', date: '2026-10-01', seq: 1, createdAt: OLD }],
    representatives: [
      { id: 'r1', name: 'مندوب أ', phone: '', company: 'شركة', region: '', notes: '', openingBalance: 0, createdAt: OLD, updatedAt: OLD },
      { id: 'r0', name: 'مندوب صفر', phone: '', company: 'شركة', region: '', notes: '', openingBalance: 0, createdAt: OLD, updatedAt: OLD },
      { id: 'r9', name: 'مندوب رصيد', phone: '', company: 'شركة ب', region: '', notes: '', openingBalance: 5000, openingBalanceDate: '2026-01-01', createdAt: OLD, updatedAt: OLD }
    ],
    stockReceipts: [{ id: 'r-old', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 500, date: '2026-10-01', notes: '', createdAt: OLD }]
  })
});
const ctx = m.ctx();
let checks = 0;
const eq = (got, want, label) => { checks++; assert.equal(got, want, `${label}: متوقع ${want} مقاس ${got}`); };
const ok = (cond, label) => { checks++; assert.ok(cond, label); };

// 1) عجز مختلط: مخزون 5×100، بيع 8×300، استلام 10×120
await ctx.addInvoice({ customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 8, unitPrice: 300, total: 2400 }], subtotal: 2400, discount: 0, total: 2400, notes: '', date: '2026-12-01' }, 0);
await m.settle(250);
await ctx.addStockReceipt({ representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 10, unitCost: 120 }], totalValue: 1200, paidAmount: 0, date: '2026-12-12', notes: '' });
await m.settle(300);
let s = m.saved();
let line = s.invoices[0].items[0];
let profit = L.getProfitSummary(s.invoices, L.liveReturns(s.returns), s.products);
eq(profit.knownNetProfit, 1540, 'ربح العجز المختلط');
eq(profit.unknownCostLines, 0, 'مجهول العجز المختلط');
ok((line.consumedLayers || []).some((x) => Number(x.quantity) === 3 && Number(x.unitCost) === 120), 'consumedLayers تحمل المسدد 3×120: ' + JSON.stringify(line.consumedLayers));
ok(!line.stockShortfall, 'لا عجز متبقٍ');

// 2) دفعة افتتاحية إضافية +10×120 تغطي العجز نفسه
const openingData = {
  customers: [], representatives: [], collections: [], returns: [], stockReceipts: [],
  representativeReturns: [], payments: [], expenses: [], stockMovements: [], auditLogs: [],
  products: [P('p1', 'مبيد أ', -3)],
  inventoryLayers: [],
  invoices: [{ id: 'inv1', number: '1', customerId: 'c1', customerName: 'مزارع أ', date: '2026-12-01', createdAt: OLD, subtotal: 2400, discount: 0, total: 2400,
    items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 8, unitPrice: 300, total: 2400, costAtSale: 500, stockShortfall: 3, costEstimated: true, unknownQty: 3,
      consumedLayers: [{ layerId: 'l1', quantity: 5, unitCost: 100 }] }] }],
  openingInventoryDocs: [{ id: 'doc1', status: 'approved', date: '2026-01-01', items: [], groups: [], totalValuedAmount: 0, createdAt: OLD }],
  openingInventoryAdjustments: [],
  settings: { name: 'محل', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }
};
const adj = L.applyOpeningAdjustmentToData(openingData, {
  docId: 'doc1', adjustedBy: 'المالك', reason: 'دفعة إضافية', date: '2026-12-12',
  lines: [{ productId: 'p1', deltaQuantity: 10, unitCost: 120 }]
});
ok(adj.ok, 'الدفعة الافتتاحية مقبولة: ' + (adj.error || ''));
const adjLine = adj.nextData.invoices[0].items[0];
const adjProfit = L.getProfitSummary(adj.nextData.invoices, [], adj.nextData.products);
eq(adjProfit.knownNetProfit, 1540, 'ربح تسوية الدفعة الافتتاحية');
eq(adjProfit.unknownCostLines, 0, 'مجهول تسوية الدفعة الافتتاحية');
ok((adjLine.consumedLayers || []).some((x) => Number(x.quantity) === 3 && Number(x.unitCost) === 120), 'consumedLayers الافتتاحية تحمل 3×120');

// 3) مرتجع غير مرتبط: فاتورة 2400، تحصيلات 0، مرتجع 300 مسترد 300 يُرفض
const returnsBefore = (m.saved().returns || []).length;
const alertsBefore = m.alerts.length;
await ctx.addReturn({ invoiceId: '', customerId: 'c1', customerName: 'مزارع أ', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 300, total: 300 }], total: 300, refundAmount: 300 });
await m.settle(250);
eq((m.saved().returns || []).length, returnsBefore, 'المسترد فوق المحصّل لم يُحفظ');
ok(m.alerts.slice(alertsBefore).join(' ').includes('المحص'), 'رسالة الرفض تسمي سقف المحصّل: ' + m.alerts.slice(alertsBefore).join(' | '));

// 4) مرتجع لمندوب استلم صفراً يُمنع ويسمّي الصفر
const repRetBefore = (m.saved().representativeReturns || []).length;
const alerts4 = m.alerts.length;
await ctx.addRepresentativeReturn({ representativeId: 'r0', representativeName: 'مندوب صفر', date: today, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 0, total: 0 }], totalValue: 0, paidAmount: 0 });
await m.settle(250);
eq((m.saved().representativeReturns || []).length, repRetBefore, 'مرتجع مندوب صفر الاستلام لم يُحفظ');
ok(/استلم 0|المستلم 0|استلامه 0/.test(m.alerts.slice(alerts4).join(' ')), 'رسالة المنع تسمي صفر الاستلام: ' + m.alerts.slice(alerts4).join(' | '));

// 5) حذف مندوب له openingBalance 5000 فقط يُمنع؛ سطر التدقيق يحفظه
const delRes = await ctx.deleteRepresentative('r9');
await m.settle(250);
eq(delRes, false, 'حذف مندوب برصيد افتتاحي مرفوض');
ok((m.saved().representatives || []).some((r) => r.id === 'r9' && Number(r.openingBalance) === 5000), 'المندوب ورصيده باقيان');
const delLine = L.representativeDeleteLine({ id: 'r9', name: 'مندوب رصيد', phone: '', company: 'شركة ب', openingBalance: 5000, openingBalanceDate: '2026-01-01' });
const parsedLine = L.parseRepresentativeDeleteLine ? L.parseRepresentativeDeleteLine(delLine) : null;
ok(delLine.includes('5000'), 'سطر حذف التدقيق يحمل الرصيد الافتتاحي: ' + delLine);
if (parsedLine) eq(Number(parsedLine.openingBalance), 5000, 'قراءة سطر الحذف تعيد الرصيد');

// 6) خزنة اليوم بتعريفات موحدة: غير المقروء والسالب مستبعد ومسمّى
const cash = L.cashTodaySummary({
  collections: [
    { customerName: 'أ', amount: 1000, date: today },
    { customerName: 'ب', amount: '150-200', date: today },
    { customerName: 'ج', amount: -50, date: today }
  ],
  returns: [{ customerName: 'أ', refundAmount: 200, total: 200, date: today, items: [] }],
  expenses: [
    { category: 'نقل', amount: 100, date: today },
    { category: 'غلط', amount: -30, date: today },
    { category: 'مبهم', amount: '10-20', date: today }
  ],
  payments: [
    { representativeName: 'مندوب أ', amount: 300, date: today },
    { representativeName: 'مندوب ب', amount: 'x', date: today }
  ]
}, today);
eq(cash.collections, 1000, 'تحصيلات خزنة اليوم');
eq(cash.refunds, 200, 'مستردات خزنة اليوم');
eq(cash.expenses, 100, 'مصروفات خزنة اليوم (السالب لا يرفع الصافي)');
eq(cash.repPayments, 300, 'دفعات خزنة اليوم');
eq(cash.net, 400, 'صافي خزنة اليوم');
eq(cash.excluded.reduce((n, x) => n + x.count, 0), 5, 'عدد المستبعد المسمّى');
ok(cash.excluded.every((x) => x.names.length > 0), 'كل مستبعد مسمّى');

// حاكم 600 + المصروفات تخصم من الصافي
const inv600 = [{ id: 'i600', customerId: 'c1', date: today, subtotal: 1500, discount: 0, total: 1500,
  items: [{ productId: 'p1', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 500, consumedLayers: [{ layerId: 'l1', quantity: 5, unitCost: 100 }] }] }];
const ret600 = [{ id: 'r600', customerId: 'c1', invoiceId: '', date: today, total: 600, totalCost: 200, refundAmount: 0,
  items: [{ productId: 'p1', quantity: 2, unitPrice: 300, total: 600, costAtSale: 200, returnCostParts: [{ quantity: 2, unitCost: 100 }] }] }];
eq(L.getProfitSummary(inv600, ret600, [P('p1', 'مبيد أ', 0)]).netProfit, 600, 'الحاكم 600');
eq(L.getProfitSummary(inv600, ret600, [P('p1', 'مبيد أ', 0)], 150).netProfit, 450, 'المصروفات تخصم من صافي الربح');

console.log(`guard-1756-accounting: ناجح (${checks} فحص)`);
process.exit(0);
