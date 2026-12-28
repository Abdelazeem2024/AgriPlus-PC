/**
 * حارس 1.7.52 — محاكاة الورقة المدمجة:
 * ربح 600 ثم 500 بعد مصروف، هامش معروف، مساعد يرد التحيات ولا يسرّب الربح مقفولاً،
 * بحث بأرقام عربية وترتيب كلمات، وحفظ تفاضلي يمسّ صفاً واحداً.
 */
import { mount, seedHistory, L } from './super/common.mjs';

const fail = [];
const check = (cond, msg) => { if (globalThis.__agriCheck) globalThis.__agriCheck(!!cond, !cond); if (!cond) fail.push(msg); };

// ── ربح المالك: تكلفة 100، بيع 5×300، مرتجع 2 ⇒ 600؛ مصروف 100 ⇒ 500 ──
const products = [{ id: 'p1', name: 'مبيد', purchasePrice: 100, salePrice: 300, currentStock: 3 }];
const invoices = [{
  id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-20',
  subtotal: 1500, discount: 0, total: 1500,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100 }]
}];
const returns = [{
  id: 'ret1', invoiceId: 'inv1', customerId: 'c1', customerName: 'عميل', date: '2026-12-21',
  total: 600, totalCost: 200, discount: 0,
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100 }]
}];
const pf = L.getProfitSummary(invoices, returns, products, 0);
check(pf.knownNetProfit === 600, `الربح قبل المصروف ${pf.knownNetProfit} بدل 600`);
check(pf.knownNetSales === 900, `صافي المبيعات المعروفة ${pf.knownNetSales} بدل 900`);
check(Math.round((pf.knownNetProfit / pf.knownNetSales) * 100) === 67, 'الهامش ليس 67%');
const pf2 = L.getProfitSummary(invoices, returns, products, 100);
check(pf2.knownNetProfit === 500, `الربح بعد مصروف 100 = ${pf2.knownNetProfit} بدل 500`);
// تكلفة مجهولة لا صفر ولا جزئي كنهائي
const pfUnknown = L.getProfitSummary(
  [{ ...invoices[0], items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 300, total: 300, costUnknown: true }] }],
  [], products, 0
);
check(pfUnknown.unknownCostLines > 0, 'سطر مجهول التكلفة لم يُعدّ');

// ── بحث ──
if (typeof L.includesArabic === 'function') {
  check(L.includesArabic('فاتورة 123', '١٢٣'), 'بحث الأرقام العربية فشل');
  check(L.includesArabic('أحمد محمود', 'محمود احمد'), 'بحث ترتيب الكلمات/الهمزة فشل');
}

// ── مساعد ──
const m = await mount({ initialData: seedHistory(), tag: 'g1752' });
const data = m.saved();
if (typeof L.runAssistantQuerySync === 'function') {
  const greetings = ['السلام عليكم', 'صباح الخير يا باشا', 'ازيك', 'شكرا', 'انت مين', 'أهلاً وسهلاً', 'مساء الفل', 'عامل ايه النهارده'];
  for (const g of greetings) {
    const r = L.runAssistantQuerySync(g, data, {});
    check(r.result.understood && r.result.intent === 'greeting', `تحية لم تُفهم: ${g}`);
  }
  const locked = L.runAssistantQuerySync('كام صافي الربح؟', data, { profitUnlocked: false });
  const lockedText = JSON.stringify(locked.result);
  check(!/600|500/.test(lockedText) || locked.result.requiresProfitUnlock, 'سؤال ربح مقفول سرّب رقماً');
}

// ── حفظ تفاضلي: تعديل عميل واحد لا يمسّ الباقي ──
const before = m.db.loadAllData();
const cust = before.customers[0];
const deltaRes = m.db.saveDeltaData({
  __delta: {
    tables: { customers: { upsert: [{ ...cust, phone: '09999999999' }], deleteIds: [], total: before.customers.length } },
    settings: before.settings, license: before.license, trialStart: before.trialStart
  },
  __writerId: 'guard-1752'
}, {});
check(deltaRes && deltaRes.success === true, `الحفظ التفاضلي فشل: ${JSON.stringify(deltaRes).slice(0, 200)}`);
const after = m.db.loadAllData();
check(after.customers.find(c => c.id === cust.id)?.phone === '09999999999', 'تعديل التفاضلي لم يُكتب');
check(after.customers.length === before.customers.length, 'عدد العملاء تغيّر في التفاضلي');
check(after.invoices.length === before.invoices.length, 'عدد الفواتير تغيّر في التفاضلي');
// حذف واسع بلا تأكيد يُرفض
const manyIds = Array.from({ length: 101 }, (_, i) => 'nope-' + i);
const destructive = m.db.saveDeltaData({
  __delta: { tables: { customers: { upsert: [], deleteIds: manyIds, total: 0 } }, settings: before.settings, license: before.license },
  __writerId: 'guard-1752'
}, {});
check(destructive && destructive.needsDestructiveConfirmation === true, 'حذف واسع تفاضلي لم يطلب تأكيداً');

// profitVisible: تعريف مقفول بالضبط — أي طفرة (true / !hasProfitPassword / فتح افتراضي) تُحمرّ
{
  const fs = await import('node:fs');
  const reportsSrc = fs.readFileSync('src/pages/Reports.tsx', 'utf8');
  check(/const profitVisible = costSheetUnlocked \|\| profitGate\.unlocked;/.test(reportsSrc), 'profitVisible mutated from locked definition');
  check(!/profitVisible\s*=\s*true/.test(reportsSrc) && !/profitVisible[^;\n]*!hasProfitPassword/.test(reportsSrc), 'profitVisible open-by-default mutation');
}
if (fail.length) { console.error('FAIL: 1.7.52 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: 1.7.52 — ربح 600/500، هامش 67%، مساعد، بحث، حفظ تفاضلي');
process.exit(0);
