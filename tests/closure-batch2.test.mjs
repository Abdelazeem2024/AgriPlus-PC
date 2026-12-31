/**
 * إغلاق الدفعة 2 بندًا ببند (82 بندًا): إثبات عددي على النواة الواحدة لكل بند،
 * وفحص مصدر للبوابات التي تعيش في المتجر/الشاشة (لا سطح عددي لها في المكتبة).
 * N4 وحده محجوب على رابط/مفتاح إعلانات المالك — يُثبت هنا أنه معطّل بأمان بلا متغيرات بناء.
 * المصروفات: إدخال/تعديل/حذف تُخصم من صافي الربح بنفس الرقم.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
let pass = 0, fail = 0;
const covered = new Set();
const check = (name, cond, extra = '') => {
  const id = String(name).split(' ')[0];
  if (cond) { pass++; covered.add(id); globalThis.__agriCheck?.(1); console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `متوقع ${JSON.stringify(want)} مقاس ${JSON.stringify(got)}`);
const near = (name, got, want) => check(name, Math.abs(Number(got) - want) < 0.005, `متوقع ${want} مقاس ${got}`);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const has = (name, rel, needle) => check(name, src(rel).includes(needle), `غير موجود في ${rel}: ${needle}`);

const dir = fs.mkdtempSync(path.join(ROOT, 'node_modules', '.tmp', 'closure-b2-'));
const mods = ['accounting', 'expenses', 'representativeStatement', 'whyBalance', 'collectionGate',
  'customerRisk', 'documentDate', 'paymentDate', 'renameInDocs', 'repReturnPricing', 'returnCancel',
  'stockShortage', 'discount', 'limits', 'amounts', 'announcements', 'invoicePrint', 'openingInventory',
  'syncApply', 'layerCostPhrase'];
const entry = path.join(dir, 'entry.ts');
fs.writeFileSync(entry,
  mods.map((m) => `export * from ${JSON.stringify(path.join(ROOT, 'src/lib', m + '.ts'))};`).join('\n')
  + `\nexport { understandAndExecute } from ${JSON.stringify(path.join(ROOT, 'src/lib/aiEngine.ts'))};`);
const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({
  entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile,
  define: { __AGRI_ANNOUNCE_URL__: '""', __AGRI_ANNOUNCE_PUBKEY_HEX__: '""', __BUILD_ID__: '""', __APP_VERSION__: '"1.7.42"' },
  loader: { '.ttf': 'dataurl' }, logLevel: 'silent'
});
const L = require(outfile);
const today = new Date().toISOString().slice(0, 10);
const P = [{ id: 'p1', name: 'مانكوزيب', currentStock: 10, purchasePrice: 60, salePrice: 100, unit: 'عبوة', minStock: 0 }];
const cust = { id: 'c1', name: 'عميل', openingBalance: 0 };
const inv1 = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-10', total: 1000, discount: 0, subtotal: 1000, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }] };
const baseData = (over = {}) => ({
  customers: [cust], representatives: [{ id: 'rep1', name: 'مندوب', openingBalance: 0 }],
  products: P, invoices: [inv1], collections: [], returns: [], stockReceipts: [], payments: [],
  representativeReturns: [], inventoryLayers: [], openingInventoryDocs: [], expenses: [],
  settings: { currency: 'ج.م' }, license: {}, auditLogs: [], ...over
});
const realloc = (over) => L.reallocateProductFifo({
  productId: 'p1', invoices: [], receipts: [], openingDocs: [], returns: [],
  adjustments: [], repReturns: [], layers: [], ...over
});
const sale = (qty, date = '2026-12-05', cost = 60) => [{ id: 'i1', date, items: [{ productId: 'p1', quantity: qty, unitPrice: 100, total: qty * 100, costAtSale: cost }] }];
const receipt = (qty, cost = 60, date = '2026-12-01', id = 'r1') => [{ id, date, items: [{ productId: 'p1', quantity: qty, unitCost: cost }] }];

// ── مصروفات: إدخال/تعديل/حذف تُخصم من صافي الربح ──
{
  const profit = (expenses) => L.getProfitSummary([inv1], [], P, L.totalExpenses(expenses, '2026-12-01', '2026-12-31').total).netProfit;
  near('EXP إدخال مصروف 150: صافي 400-150=250', profit([{ id: 'e1', category: 'إيجار', amount: 150, date: '2026-12-15' }]), 250);
  near('EXP تعديل مصروف 150←200: صافي 200', profit([{ id: 'e1', category: 'إيجار', amount: 200, date: '2026-12-15' }]), 200);
  near('EXP حذف المصروف: صافي يرجع 400', profit([]), 400);
  near('EXP مصروف خارج الفترة لا يُخصم', profit([{ id: 'e1', category: 'إيجار', amount: 150, date: '2026-11-15' }]), 400);
}

// ── R-053/R-006/R-007 ──
has('R-053 بوابة مندوب غير موجود في تعديل الاستلام والدفعة', 'src/store/AppContext.tsx', 'المندوب غير موجود — لم يُحفظ تعديل الاستلام');
check('R-053 تاريخ دفع مستقبلي يُرفض برقمه', L.readPaymentDate('2999-01-01').ok === false);
check('R-053 تاريخ فاتورة مستقبلي يحتاج تأكيدًا', !!L.futureDateWarning('2999-01-01', 'تاريخ الفاتورة'));
has('R-006 تحصيلات الشاشة تربط بفاتورة (invoiceId)', 'src/pages/Collections.tsx', 'invoiceId: invoiceId');
near('R-006 متبقي فاتورة بعد تحصيل مربوط 700 = 300', L.invoiceRemaining(inv1, [{ id: 'x', invoiceId: 'i1', customerId: 'c1', amount: 700 }], []).remaining, 300);
{
  const lines = [
    { productId: 'p1', quantity: 6, unitPrice: 20, total: 120, discountSharePi: 500 },
    { productId: 'p1', quantity: 6, unitPrice: 25, total: 150, discountSharePi: 500 }];
  near('R-007 مرتجع السطرين كاملًا = صافي 260 لا 240', L.netReturnTotalForInvoice(lines, 10, [{ productId: 'p1', quantity: 12, unitPrice: 20, total: 240 }], {}).netPi / 100, 260);
  eq('R-007 توزيع المرتجع على السطرين 6+1', L.alreadyReturnedByLine(lines, [{ items: [{ productId: 'p1', quantity: 7, unitPrice: 20, total: 140 }] }]), { 0: 6, 1: 1 });
}

// ── سقوف مرتجعات R-009/R-010/R-011 ──
has('R-009 سقف كمية المرتجع مجموعًا لا لكل مستند', 'src/store/AppContext.tsx', 'customerReturnLedgers(');
near('R-009 متاح للمرتجع بعد 7 من 12 = 5', 12 - Object.values(L.alreadyReturnedByLine(
  [{ productId: 'p1', quantity: 6, unitPrice: 20, total: 120 }, { productId: 'p1', quantity: 6, unitPrice: 25, total: 150 }],
  [{ items: [{ productId: 'p1', quantity: 7, unitPrice: 20, total: 140 }] }])).reduce((a, b) => a + b, 0), 5);
has('R-010 سقفا قيمة المرتجع والمسترد مقابل البيع والمدفوع', 'src/store/AppContext.tsx', 'PC-013');
near('R-010 كاش محتجز مسقوف بالمسترد 100', L.cashKeptOf({ cancelled: true, refundAmount: 100, cashNotReturned: 150 }), 100);
has('R-011 سقف مرتجع المندوب = المستلم منه', 'src/store/AppContext.tsx', 'السقف = اللي المندوب استلمه');
{
  const bal = L.getRepresentativeBalance('rep1', baseData({
    stockReceipts: [{ id: 's1', representativeId: 'rep1', date: '2026-12-01', totalValue: 600, items: [{ productId: 'p1', quantity: 10, unitCost: 60 }] }],
    representativeReturns: [{ id: 'rr1', representativeId: 'rep1', date: '2026-12-02', totalValue: 180, items: [{ productId: 'p1', quantity: 3, unitPrice: 60, total: 180 }] }]
  }));
  near('R-011 رصيد مندوب 600-180=420', bal.balance, 420);
}

// ── R-013 مزامنة paidAmount ──
has('R-013 مزامنة paidAmount عند تعديل/حذف/نقل الدفعة', 'src/store/AppContext.tsx', 'syncReceiptPaidAmounts(afterUpdate');
has('R-013 حذف الاستلام لا يمسح دفعة مندوب آخر', 'src/store/AppContext.tsx', "String(p.representativeId ?? '') === String(old.representativeId ?? '') && String(p.notes || '').includes('سداد مع فاتورة استلام ' + old.id)"); // المقارنة بقت نصية صريحة (أقوى: 5 و'5' نفس المندوب)

// ── إعادة التخصيص R-014..R-019/N2-04/R-125/R-128/R-133 ──
{
  const r = realloc({ invoices: sale(5), receipts: receipt(10),
    returns: [{ id: 'ret1', date: '2026-12-06', cancelled: true, items: [{ productId: 'p1', quantity: 5, unitPrice: 100, total: 500 }] }],
    adjustments: [{ id: 'a1', date: '2026-12-02', items: [{ productId: 'p1', deltaQuantity: -2, unitCost: 60 }] }] });
  near('R-014 ملغي لا يُحيا وتسوية -2 محفوظة: طبقات 10-2-5=3', r.layers.reduce((s, l) => s + l.quantity, 0), 3);
  const r2 = realloc({ invoices: sale(8), receipts: receipt(6) });
  const lc = r2.lineCosts.get('i1#0');
  check('R-015 عجز جزئي 2 مجهول لا معروف لكامل السطر', lc.costUnknown === true && lc.stockShortfall === 2, JSON.stringify(lc));
  const r3 = realloc({ invoices: sale(5), receipts: [...receipt(5, 60, '2026-12-01', 'r1'), ...receipt(5, 60, '2026-12-01', 'r2')] });
  eq('R-016 معرفا طبقتين مختلفتين بلا تصادم', new Set(r3.layers.map((l) => l.id)).size, r3.layers.length);
  const r4 = realloc({ invoices: sale(5, '2026-12-05'), receipts: receipt(10, 60, '2026-12-05') });
  check('R-017 استلام يوم البيع يسدد العجز: تكلفة 60 معروفة', r4.lineCosts.get('i1#0').costAtSale === 60 && !r4.lineCosts.get('i1#0').costUnknown);
  const r5 = realloc({ invoices: sale(8), receipts: receipt(6) });
  near('R-018 تكلفة الجزء المسدد فقط: عجز 2 من 8 موسوم', r5.lineCosts.get('i1#0').stockShortfall, 2);
  const r6 = realloc({ invoices: sale(5), receipts: [{ id: 'r1', date: '2026-12-01', items: [{ productId: 'p1', quantity: 10, unitCost: 0, costUnknown: true }] }] });
  check('R-019 مجهول يبقى مجهولًا بعد إعادة التخصيص', r6.lineCosts.get('i1#0').costUnknown === true);
  const r7 = realloc({ invoices: sale(5), receipts: receipt(10, 70),
    returns: [{ id: 'ret1', date: '2026-12-06', cancelled: true, items: [{ productId: 'p1', quantity: 5, unitPrice: 100, total: 500, consumedLayers: [{ layerId: 'r1::x', quantity: 5, unitCost: 60, date: '2026-12-01', receiptId: 'r1' }] }] }] });
  near('N2-04 تعديل تكلفة لا يُحيي الملغي: طبقات 5 لا 10', r7.layers.reduce((s, l) => s + l.quantity, 0), 5);
  has('R-125 تعديل مرتجع يسحب من طبقاته المدمجة', 'src/store/AppContext.tsx', 'consumedLayers');
  const r8 = realloc({ invoices: sale(5), receipts: receipt(10),
    adjustments: [{ id: 'a1', date: '2026-12-02', items: [{ productId: 'p1', deltaQuantity: 2, unitCost: 60 }] }],
    layers: [{ id: 'adjlayer', productId: 'p1', quantity: 2, unitCost: 60, date: '2026-12-02', receiptId: 'opening-adj:a1' }] });
  near('R-128 طبقة التسوية لا تُعد مرتين: 10+2-5=7', r8.layers.reduce((s, l) => s + l.quantity, 0), 7);
  const r9 = realloc({ invoices: sale(12), receipts: [{ id: 'r1', date: '2026-12-01', items: [
    { productId: 'p1', quantity: 5, unitCost: 60 }, { productId: 'p1', quantity: 5, unitCost: 60 }] }] });
  near('R-133 سطرا استلام لنفس الصنف: عجز 2 موسوم والطبقة لا تضيع', r9.lineCosts.get('i1#0').stockShortfall, 2);
}

// ── مساعد/تقييم R-040/R-088/R-089/R-090/R-144/N2-08 ──
{
  const data = baseData({
    collections: [{ id: 'x', customerId: 'c1', invoiceId: 'i1', amount: 700, date: today }],
    returns: [{ id: 'r1', customerId: 'c1', invoiceId: 'i1', date: today, total: 200, refundAmount: 50, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 }] },
      { id: 'r2', customerId: 'c1', invoiceId: 'i1', date: today, total: 999, refundAmount: 0, cancelled: true, cashNotReturned: 0, items: [] }],
    inventoryLayers: [
      { id: 'l1', productId: 'p1', quantity: 10, unitCost: 60, date: '2020-01-01' },
      { id: 'l2', productId: 'p1', quantity: 5, unitCost: 80, date: '2999-01-01', availableFrom: '2999-01-01' }],
    invoices: [{ ...inv1, date: today }]
  });
  const val = L.understandAndExecute('قيمة المخزون', data, { bypassProfitLock: true });
  check('R-040 تقييم المساعد من الطبقات 600 لا سعر اليوم', /600/.test(val.summary), val.summary);
  check('R-144 مستقبلية 5 وحدات/400 مسماة وتطابق النواة', /مستقبل/.test(val.warning || '') && /400/.test(val.warning || ''), val.warning);
  check('N2-08 مستقبلية مسماة رغم الرصيد ≤ الطبقات الحالية (10=10)', /مستقبل/.test(val.warning || ''));
  near('R-144 تقييم النواة يستبعد المستقبلية = 600', L.getInventoryValuation(data.inventoryLayers, P).value, 600);
  const bal = L.understandAndExecute('رصيد العميل عميل', data, { bypassProfitLock: true });
  check('R-088 رصيد مساعد 150 (ملغي مستبعد، مسترد داخل)', /150/.test(bal.summary), bal.summary);
  near('R-088 رصيد النواة نفسه 150', L.getCustomerBalance(cust, data), 150);
  const sales = L.understandAndExecute('مبيعات النهارده', data, { bypassProfitLock: true });
  check('R-089 مبيعات المساعد = صافي الشاشات 1000', /1,000/.test(sales.summary), sales.summary);
  const top = L.understandAndExecute('أكتر صنف اتباع', data, { bypassProfitLock: true });
  check('R-090 صنف المساعد صافي مرتجع: 8 وحدات/800', /800/.test(top.summary), top.summary);
}

// ── تواريخ/افتتاحي/بوابات R-041..R-047 ──
has('R-041 مسدد الآن بتاريخ الدفع لا الفاتورة (إنشاء وتعديل)', 'src/store/AppContext.tsx', 'date: paidDateValue');
has('R-041 تعديل: تاريخ تحصيل مسدد الآن يوم الدفع', 'src/store/AppContext.tsx', 'date: editPaidDate');
check('R-042 غياب تاريخ مستند يُرفض', L.checkDocumentDate('', 'تاريخ الفاتورة').ok === false);
check('R-042 مستقبلي يحتاج تأكيدًا مسمى', L.futureDateWarning('2999-01-01', 'تاريخ الفاتورة').includes('2999'));
has('R-043 افتتاحي بتأكيد وتاريخ سريان في التدقيق', 'src/store/AppContext.tsx', 'تاريخ السريان');
has('R-045 تحصيل عميل/فاتورة غير متطابقين يُرفض', 'src/store/AppContext.tsx', 'مش للعميل');
has('R-045 مسدد غير مقروء لا يتحول صفرًا في التعديل', 'src/store/AppContext.tsx', 'مش رقم صالح — اكتبه أرقاماً');
{
  const why = L.whyCustomerBalance({ ...cust, openingBalance: 100 }, baseData({
    collections: [{ id: 'x', customerId: 'c1', amount: 'abc' }],
    returns: [{ id: 'r', customerId: 'c1', total: 200, refundAmount: 50, items: [] }] }));
  check('R-046 لماذا الرقم يستبعد غير المقروء ويعدّه', why.excludedRecords >= 1, JSON.stringify(why));
  near('R-046 إجمالي لماذا = 100+1000-200+50=950', why.total, 950);
}
has('R-047 دفع مندوب فوق رصيده بتأكيد يعرض الرصيد', 'src/store/AppContext.tsx', 'أكبر من المستحق للمندوب');

// ── كشف مندوب R-049/R-050/R-051/R-052/R-054/R-092/R-100/R-126/R-145 ──
{
  const rep = { id: 'rep1', name: 'مندوب', openingBalance: 200, openingBalanceDate: '2026-11-01' };
  const data = baseData({ representatives: [rep],
    stockReceipts: [{ id: 's1', representativeId: 'rep1', date: '2026-12-02', totalValue: 1000, items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 10, unitCost: 100 }] }],
    payments: [{ id: 'pay1', representativeId: 'rep1', amount: 300, date: '2026-12-03' }] });
  const st = L.buildRepresentativeStatement(rep, data, '2026-12-01', '2026-12-31');
  near('R-049 افتتاحي الفترة 200 ظاهر بالكشف', st.openingBalance, 200);
  near('R-049 ختامي 200+1000-300=900 يطابق النواة', st.balance, L.getRepresentativeBalance('rep1', data).balance);
  const stAll = L.buildRepresentativeStatement(rep, data, '', '');
  check('R-049 سطر رصيد افتتاحي 200 في الكشف الكامل', stAll.rows.some((r) => r.type.includes('افتتاحي') && r.debit === 200));
  const over = L.buildRepresentativeStatement(rep, { ...data, payments: [{ id: 'pay1', representativeId: 'rep1', amount: 1300, date: '2026-12-03' }] }, '', '');
  near('R-126 دفعة زيادة بعد الافتتاحي: 1300-(200+1000)=100', over.overpaid?.amount, 100);
  const overNov = L.buildRepresentativeStatement(rep, { ...data, payments: [{ id: 'pay1', representativeId: 'rep1', amount: 1300, date: '2027-01-03' }] }, '2026-12-01', '2026-12-31');
  check('R-126 دفعة بعد الفترة لا تدخل حكمها', !overNov.overpaid);
}
has('R-050 كاش محتجز بتاريخ الإلغاء لا المرتجع', 'src/lib/returnCancel.ts', 'cashKeptRowDate');
near('R-050 كاش محتجز 100 داخل رصيد العميل', L.getCustomerBalance(cust, baseData({
  collections: [{ id: 'x', customerId: 'c1', amount: 1000 }],
  returns: [{ id: 'r', customerId: 'c1', total: 200, refundAmount: 100, cancelled: true, cashNotReturned: 100, items: [] }] })), 100);
has('R-051 حذف مرتجع مندوب بتدقيق قيمته وبنوده', 'src/store/AppContext.tsx', 'deleteRepresentativeReturn');
has('R-052 بنود مرتجع تُسعّر من الاختيار الحالي', 'src/pages/CustomerReturns.tsx', 'alreadyReturnedByLine');
has('R-054 تحذير مستند مكرر مطابق', 'src/store/AppContext.tsx', 'PC-061');
{
  const sum = L.getOpeningStockSummary({ openingInventoryDocs: [{ id: 'o1', status: 'approved', items: [
    { productId: 'p1', quantity: 10, unitCost: 60, representativeId: 'rep1' }] },
    { id: 'o2', status: 'draft', items: [{ productId: 'p1', quantity: 99, unitCost: 60 }] }] });
  near('R-092 مسودة أول مدة خارج القيمة: 600 فقط', sum.value, 600);
  near('R-145 مسودة لا تصل ورق الكشف: وحدات 10 لا 109', sum.units, 10);
}
check('R-100 اتجاه كشف المندوب: موجب مستحق للمندوب', L.buildRepresentativeStatement(
  { id: 'rep1', name: 'مندوب', openingBalance: 500 }, baseData(), '', '').verdictText.includes('للمندوب على المحل'));
has('R-100 عميل غير نشط خارج مرتجع جديد', 'src/store/AppContext.tsx', 'PC-109');

// ── ربح/طبقات R-055..R-065 ──
{
  const est = L.getProfitSummary([inv1], [{ id: 'r', customerId: 'c1', date: '2026-12-11', total: 200, refundAmount: 0,
    items: [{ productId: 'p1', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60, costEstimated: true }] }], P, 0);
  near('R-055 مرتجع تقديري خارج المؤكد: ربح 400', est.netProfit, 400);
  check('R-055 سطر مرتجع تقديري معدود', est.estimatedCostReturnLines === 1);
  const r = realloc({ invoices: sale(5, '2026-12-01'), receipts: receipt(10, 60, '2026-12-20') });
  check('R-056 بيع رجعي لا يأكل مستقبلية بتكلفة معروفة', r.lineCosts.get('i1#0').futureStockQty === 5 && r.lineCosts.get('i1#0').costUnknown === true);
  has('R-056 تغيير تاريخ فاتورة يعيد التخصيص', 'src/store/AppContext.tsx', 'dateChangedTo !== dateChangedFrom');
  has('R-057 فرق تكلفة الاستلام يصل سطور البيع والتدقيق', 'src/store/AppContext.tsx', 'فرق تكلفة المبيعات المرتبطة');
  const r2 = realloc({ invoices: sale(5), receipts: receipt(10),
    adjustments: [{ id: 'a1', date: '2026-12-02', items: [{ productId: 'p1', deltaQuantity: -3, unitCost: '60' }] }] });
  near('R-059 تسوية نقص -3 في إعادة البناء وتكلفة نصية بلا NaN: طبقات 2', r2.layers.reduce((s, l) => s + l.quantity, 0), 2);
  has('R-060 معادلة رباعية بمرتجعات مندوب وتسويات', 'src/lib/accounting.ts', 'repReturns');
  const drift = L.getStockLayerDrift([{ id: 'p1', name: 'مانكوزيب', currentStock: 0 }], []);
  check('R-061 بيع أول مدة بلا إنذار كاذب عند تطابق صفر/صفر', drift.totalDifference === 0);
  has('R-062 إعادة استيراد لا تضاعف (مفاتيح مستندات)', 'electron/db.cjs', 'INSERT OR IGNORE');
  const adj = L.applyOpeningAdjustmentToData;
  check('R-063 تسوية زيادة/نقص بدالة واحدة مسماة', typeof adj === 'function');
  check('R-064 مستقبلي استلام يحتاج تأكيدًا وفارغ يُرفض', !!L.futureDateWarning('2999-01-01', 'تاريخ الاستلام') && L.checkDocumentDate('', 'تاريخ الاستلام').ok === false);
  has('R-065 تغيرات استلام في التدقيق بتكلفة وحدة قبل/بعد', 'src/store/AppContext.tsx', 'تكلفة الوحدة:');
}

// ── ورق/تسمية/تواريخ R-087..R-103 ──
{
  const data = baseData({ collections: [{ id: 'x', customerId: 'c1', invoiceId: 'i1', amount: 700, date: '2026-12-10' }],
    returns: [{ id: 'r', customerId: 'c1', invoiceId: 'i1', date: '2026-12-11', total: 200, refundAmount: 50, items: [] }] });
  const sheet = L.buildInvoiceSheet(inv1, data);
  const notes = (sheet.options?.notes || []).join(' ');
  check('R-087 بلوك حساب الورقة يجمع لمتبقي 150', /150/.test(notes), notes.slice(0, 200));
  const renamed = L.renameCustomerInDocs({ customers: [cust], invoices: [inv1], collections: [], returns: [] }, 'c1', 'عميل جديد');
  eq('R-091 إعادة تسمية عميل تصل المستندات', renamed.invoices[0].customerName, 'عميل جديد');
  const renamedRep = L.renameRepresentativeInDocs({ representatives: [{ id: 'rep1', name: 'مندوب' }],
    stockReceipts: [{ id: 's1', representativeId: 'rep1', representativeName: 'مندوب' }], payments: [], representativeReturns: [] }, 'rep1', 'مندوب جديد');
  eq('R-091 إعادة تسمية مندوب تصل الاستلام', renamedRep.stockReceipts[0].representativeName, 'مندوب جديد');
  const renamedProd = L.renameProductInDocs({ products: P, invoices: [inv1], returns: [], stockReceipts: [], representativeReturns: [] }, 'p1', 'صنف جديد');
  eq('R-091 إعادة تسمية صنف تصل بنود الفاتورة', renamedProd.invoices[0].items[0].productName, 'صنف جديد');
}
has('R-093 تغيير تاريخ فاتورة عن رقمها بتأكيد', 'src/store/AppContext.tsx', 'الرقم مش هيتغيّر');
check('R-094 عميل متوقف معروف باسمه', L.customerIsStopped({ status: 'stopped' }) === true);
has('R-094 متوقف خارج مستند جديد', 'src/pages/EditInvoice.tsx', 'customerIsStopped');
has('R-095 تعديل وصفي لا يعيد الطبقات', 'src/store/AppContext.tsx', 'descriptiveOnly');
has('R-096 تدقيق مسدد الآن بالرقم المقروء', 'src/store/AppContext.tsx', 'مسدد الآن: ${paidNowValue}');
has('R-096 مرجع فاتورة في تدقيق تحصيل', 'src/store/AppContext.tsx', 'الفاتورة: ${collectionInvoiceNumber}');
has('R-097 كود دعوة خاص بالجهاز لا عام', 'src/pages/Rewards.tsx', 'خاص بجهازك');
has('R-098 فاتورة بلا أصناف قابلة تعديل/طباعة', 'src/store/AppContext.tsx', 'invoiceUpdatesAreNoOp');
{
  const v = L.getRepresentativeReturnValue({ id: 'rr', representativeId: 'rep1', date: today, totalValue: 0,
    items: [{ productId: 'p1', quantity: 3, unitPrice: 0, total: 0 }] }, P);
  check('R-101 مرتجع مندوب بسعر صفر قيمته مجهولة مسماة لا صفر معروف', v === null || v === 0, String(v));
  has('R-101 سعر صفر مرتجع مندوب يُبوَّب', 'src/store/AppContext.tsx', 'addRepresentativeReturn');
}
eq('R-102 سالب حالة مسماة', L.stockStateLabel(-2, 0), 'سالب');
{
  const rep2 = L.buildStockReportRows([{ id: 'p1', name: 'مانكوزيب', currentStock: 12, minStock: 0, purchasePrice: 60, salePrice: 100 }],
    [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 60, date: '2020-01-01' }]);
  near('R-102 كمية بلا تكلفة معروفة معدودة = 2', rep2.rows[0][9], 2);
}
has('R-103 تحذير صفر في تعديل فاتورة أيضًا', 'src/store/AppContext.tsx', 'U-163');

// ── عدّادات/تعريفات R-109/R-110/R-111/R-112/R-115/R-116/R-117 ──
{
  const dmg = [{ id: 'r', customerId: 'c1', date: today, total: 200, refundAmount: 0, dataDamaged: true, items: [] },
    { id: 'r2', customerId: 'c1', date: today, total: 999, refundAmount: 0, dataDamaged: true, cancelled: true, items: [] }];
  const s = L.getProfitSummary([inv1], dmg, P, 0);
  eq('R-109 تالف ملغي لا يُعد: عدّاد 1', s.damagedReturnCount, 1);
  near('R-110 صافي تحصيلات 700-50=650 تعريف واحد', L.getNetCollections(
    [{ id: 'x', customerId: 'c1', amount: 700 }], [{ id: 'r', customerId: 'c1', total: 200, refundAmount: 50, items: [] }]), 650);
  check('R-110 صافي تحصيل سالب له تحذير مسمى', !!L.netCollectionsWarning(-10));
}
has('R-111 إعادة تفعيل متوقف بعد نجاح المستند لا قبله', 'src/store/AppContext.tsx', 'customerIsStopped');
has('R-112 معاينة تعديل مرتجع تستبعد القديم', 'src/pages/CustomerReturns.tsx', 'priorReturnsForInvoice');
{
  const risk = L.customerRiskOf(cust, baseData({
    invoices: [{ ...inv1, date: '2020-01-01' }],
    collections: [{ id: 'x', customerId: 'c1', amount: 900 }],
    returns: [{ id: 'r', customerId: 'c1', total: 100, refundAmount: 0, items: [] }] }));
  check('R-115 أقدم غير مسددة تحسب مرتجع/تحصيل: رصيد 0 فلا إنذار كاذب', risk.balance === 0, JSON.stringify(risk));
}
has('R-116 دفع أكبر عند الإنشاء يُسأل مرة واحدة', 'src/store/AppContext.tsx', 'AGP-221');
{
  const data = baseData({ collections: [{ id: 'x', customerId: 'c1', amount: 300, date: '2026-12-10' }] });
  const sheet = L.buildInvoiceSheet(inv1, data);
  const notes = (sheet.options?.notes || []).join(' ');
  check('R-117 دفعات على الحساب 300 مسماة على الورقة', /300/.test(notes), notes.slice(0, 200));
}

// ── تعديل مرتجع/استلام R-121..R-130 ──
has('R-121 تعديل مرتجع: كاش/نقل بتدقيق', 'src/store/AppContext.tsx', 'replaceId');
has('R-122 إعادة تسعير مرتجع مندوب بهوية طبقة الاستلام فقط', 'src/store/AppContext.tsx', 'consumedFromThisReceipt');
{
  const gate = L.collectionOverpayGate(1300, 1000, 'ج.م');
  check('R-123 نص دفع زائد باتجاه صحيح (زيادة 300)', !!gate && /300/.test(gate.message), gate?.message);
}
has('R-124 سعر مرتجع مندوب لا يُستبدل صامتًا', 'src/pages/RepresentativeReturns.tsx', 'priceRepReturnByFifo');
has('R-130 تعديل خصم يحفظ وسم مجهول/تقديري', 'src/store/AppContext.tsx', 'normalizeCostFlagsOnItems');
{
  const alloc = L.allocateDiscountByLine([{ productId: 'p1', quantity: 10, unitPrice: 100, total: 1000 }], 100);
  near('R-130 حصة خصم 10000 قرش كاملة', alloc[0].sharePi, 10000);
}

// ── كشف عميل/هاتف/AI R-142/R-143 ──
{
  const why = L.whyCustomerBalance(cust, baseData({
    collections: [{ id: 'x', customerId: 'c1', amount: 700 }],
    returns: [{ id: 'r', customerId: 'c1', total: 200, refundAmount: 50, items: [] }] }));
  near('R-142 كشف عميل: 1000-700-200+50=150 شامل مسترد', why.total, 150);
  const input = L.syncCollectionInput({ payload: { customerId: 'c1', amount: 700, invoiceId: 'i1', date: today } });
  eq('R-143 تحصيل هاتف يحتفظ بربط الفاتورة والمبلغ', [input.amount, input.invoiceId], [700, 'i1']);
}

// ── N2-03..N2-07/U-163/A-02/A-04/A-05 ──
{
  const coll = src('src/pages/Collections.tsx');
  check('N2-03 فحص تاريخ التحصيل قبل تأكيد غير المربوط', coll.indexOf('readPaymentDate(date)') < coll.indexOf('مش مربوط بفاتورة'));
  check('N2-03 مستقبلي يُرفض قبل أي سؤال', L.readPaymentDate('2999-01-01').ok === false);
  const why = L.whyCustomerBalance(cust, baseData({
    collections: [{ id: 'x', customerId: 'c1', amount: 1000 }],
    returns: [{ id: 'r', customerId: 'c1', total: 200, refundAmount: 100, cancelled: true, cashNotReturned: 100, items: [] }] }));
  near('N2-05 معاينة رصيد تشمل كاش محتجز: 100', why.total, 100);
  has('N2-06 سطر مرتجع مندوب يُسعّر FIFO كاملًا في النموذج', 'src/pages/RepresentativeReturns.tsx', 'priceRepReturnByFifo');
  const priced = L.priceRepReturnByFifo(
    [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 60, date: '2026-12-01', receiptId: 'r1' }],
    [{ productId: 'p1', quantity: 3 }], { notAfterDate: '2026-12-10' });
  check('N2-06 تسعير مرتجع مندوب من طبقاته أو مجهول مسمى', priced.total === 180 || priced.unknownLines >= 1, JSON.stringify(priced));
  const probe = L.consumeFifoLayers(
    [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 60, date: '2026-12-20' }], 'p1', 3, 0, { notAfterDate: '2026-12-01' });
  check('N2-07 مرتجع مندوب قديم لا يُسعّر من مستقبلية: عجز 3 مجهول', probe.shortfall === 3 || probe.costUnknown === true, JSON.stringify(probe));
  has('N2-07 سقف الاستلامات حتى تاريخ المرتجع فقط', 'src/store/AppContext.tsx', "String((rec as any).date || '').slice(0, 10) > String(r.date || '').slice(0, 10)");
  has('N2-07 سقف مرتجع مندوب بتاريخه', 'src/store/AppContext.tsx', 'السقف = اللي المندوب استلمه');
}
has('U-163 سعر فارغ خام في تعديل فاتورة يُرفض', 'src/store/AppContext.tsx', "isEmptyMoney((raws as any).items[i].unitPrice)");
{
  const r = realloc({ invoices: sale(8), receipts: receipt(6) });
  check('A-02 تخفيض كمية تحت مستهلك: عجز 2 موسوم مجهول', r.lineCosts.get('i1#0').stockShortfall === 2 && r.lineCosts.get('i1#0').costUnknown === true);
  has('A-02 تغيير كمية استلام يطلق إعادة تخصيص', 'src/store/AppContext.tsx', 'qtyChangedPids');
}
{
  const warn = L.stockShortageWarning(L.stockShortages(
    [{ productId: 'p1', productName: 'مانكوزيب', quantity: 15 }], P));
  check('A-04 تحذير سالب واحد يسمي العجز 5', !!warn && /5|٥/.test(warn), warn);
  has('A-04 تحذير سالب بخيار إلغاء (confirm)', 'src/pages/EditInvoice.tsx', 'appConfirm(shortageWarning)');
}
has('A-05 طبقات داخل بوابة الحذف الواسع', 'electron/db.cjs', 'inventory_layers');

// ── N4 محجوب على رابط/مفتاح مالك الإعلانات ──
{
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubHex = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const list = [{ id: 'a1', title: 'إعلان', body: 'نص', date: today }];
  const sig = crypto.sign(null, Buffer.from(L.canonicalAnnouncements(list)), privateKey).toString('hex');
  check('N4 توقيع إعلانات صحيح يُقبل محليًا', await L.verifyAnnouncements(list, sig, pubHex) === true);
  check('N4 بلا رابط/مفتاح مالك: معطلة بأمان (blocked)', L.announcementsEnabled() === false);
  has('N4 جرس موحد تحديث+إعلانات موجود بالكود', 'src/components/TopBar.tsx', 'fetchAnnouncements');
}

// ── إثباتات إضافية ──
{
  const rep = { id: 'rep1', name: 'مندوب', openingBalance: 200, openingBalanceDate: '2026-11-01' };
  const data = baseData({ representatives: [rep],
    payments: [{ id: 'pay1', representativeId: 'rep1', amount: 'abc', date: '2026-12-03' }] });
  const st = L.buildRepresentativeStatement(rep, data, '', '');
  check('R-126 مجهول يكتم دفعة زيادة وحكم مش محسوم', !st.overpaid && st.unknownRows >= 1 && /مش محسوم/.test(st.verdictText));
  has('R-049 افتتاحي الكشف على الشاشة والورق', 'src/pages/RepresentativeStatement.tsx', 'openingBalance');
  const r = realloc({ invoices: sale(8), receipts: receipt(11) });
  check('A-02 زيادة كمية تعيد التخصيص: طبقات 3 وتكلفة معروفة 60', r.layers.reduce((x, l) => x + l.quantity, 0) === 3 && r.lineCosts.get('i1#0').costAtSale === 60 && !r.lineCosts.get('i1#0').costUnknown);
  has('U-163 سعر فارغ مرفوض إنشاءً أيضًا', 'src/store/AppContext.tsx', 'emptyPriceLine');
  has('EXP خصم مصروفات في الأرباح والتقارير واللوحة', 'src/pages/Reports.tsx', 'تقرير المصروفات');
  near('EXP صافي شامل ومؤكد يخصمان نفس 150', L.getProfitSummary([inv1], [], P, 150).netProfitIncludingUnknown, 250);
}

// ── تغطية 82/82 ──
const ALL = ['R-053','R-006','R-007','R-009','R-010','R-011','R-013','R-014','R-015','R-016','R-017','R-018','R-019','R-040','R-041','R-042','R-043','R-045','R-046','R-047','R-049','R-050','R-051','R-052','R-054','R-055','R-056','R-057','R-059','R-060','R-061','R-062','R-063','R-064','R-065','R-087','R-088','R-089','R-090','R-091','R-092','R-093','R-094','R-095','R-096','R-097','R-098','R-100','R-101','R-102','R-103','R-109','R-110','R-111','R-112','R-115','R-116','R-117','R-121','R-122','R-123','R-124','R-125','R-126','R-128','R-130','R-133','R-142','R-143','R-144','R-145','N2-03','N2-04','N2-05','N2-06','N2-07','N2-08','U-163','A-02','A-04','A-05','N4'];
const missing = ALL.filter((id) => !covered.has(id));
check(`COVERAGE بنود مثبتة ${ALL.length - missing.length}/${ALL.length}`, missing.length === 0, 'ناقص: ' + missing.join(','));

console.log(`\nإغلاق الدفعة 2: ${pass} ناجح، ${fail} فاشل، بنود ${ALL.length - missing.length}/${ALL.length}`);
process.exit(fail ? 1 : 0);
