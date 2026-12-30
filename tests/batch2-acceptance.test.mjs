/**
 * اختبارات قبول الدفعة 2 (1.7.42): المحاسبة/المخزون/FIFO/المرتجعات/التحصيلات/
 * المندوبون/التقارير/المساعد + المصروفات + التحية + الإعلانات.
 * أمثلة الشيت العددية + مصفوفة عمليات×أسطح بأرقام على مستوى المكتبة الواحدة.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1); 
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `متوقع ${JSON.stringify(want)} مقاس ${JSON.stringify(got)}`);
const near = (name, got, want) => check(name, Math.abs(Number(got) - want) < 0.005, `متوقع ${want} مقاس ${got}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2acc-'));
const entry = path.join(dir, 'entry.ts');
fs.writeFileSync(entry, `
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/expenses.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/limits.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/discount.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/announcements.ts'))};
export { understandAndExecute } from ${JSON.stringify(path.join(ROOT, 'src/lib/aiEngine.ts'))};
`);
const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({
  entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile,
  define: { __AGRI_ANNOUNCE_URL__: '""', __AGRI_ANNOUNCE_PUBKEY_HEX__: '""', __BUILD_ID__: '""', __APP_VERSION__: '"1.7.42"' },
  logLevel: 'silent'
});
const L = require(outfile);

// ── R-012 كاش محتجز مسقوف بالمسترد ──
eq('R-012 وسم مزوّر 9999 على مسترد صفر = 0', L.cashKeptOf({ cancelled: true, refundAmount: 0, cashNotReturned: 9999 }), 0);
eq('R-012 كاش محتجز لا يتجاوز المسترد', L.cashKeptOf({ cancelled: true, refundAmount: 100, cashNotReturned: 150 }), 100);
eq('R-012 بلا إلغاء ولا مسترد لا يُحسب', L.cashKeptOf({ refundAmount: 0, cashNotReturned: 50 }), 0);

// ── N2-02 سقوف بأرقام عربية/فواصل ──
check('N2-02 «6,000,000,000» لا تتخطى السقف', !!L.paymentLimitViolation('مبلغ', '6,000,000,000'));
check('N2-02 «٦٠٠٠٠٠٠٠٠٠» لا تتخطى السقف', !!L.paymentLimitViolation('مبلغ', '٦٠٠٠٠٠٠٠٠٠'));
check('N2-02 مبلغ عادي يمر', !L.paymentLimitViolation('مبلغ', '5000'));

// ── R-008/R-114 متبقي الفاتورة الموحد ──
{
  const inv = { id: 'i1', total: 1000, customerId: 'c1', items: [] };
  const cols = [{ id: 'a', invoiceId: 'i1', customerId: 'c1', amount: 800 }];
  const rets = [{ id: 'r1', invoiceId: 'i1', customerId: 'c1', total: 200, refundAmount: 150, items: [] }];
  const rem = L.invoiceRemaining(inv, cols, rets);
  near('R-114 متبقي 1000-800-200+150 = 150', rem.remaining, 150);
  const rem2 = L.invoiceRemaining(inv, [{ id: 'a', invoiceId: 'i1', customerId: 'c1', amount: 1200 }], []);
  near('R-008 زيادة دفع = دائن 200', rem2.credit, 200);
}

// ── A-01 المصروفات تخصم من صافي الربح ──
{
  const inv = [{ id: 'i1', customerId: 'c1', date: '2026-12-01', total: 1000, discount: 0, subtotal: 1000,
    items: [{ productId: 'p1', productName: 'أ', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }] }];
  const products = [{ id: 'p1', name: 'أ', currentStock: 0, purchasePrice: 60, salePrice: 100 }];
  const noExp = L.getProfitSummary(inv, [], products, 0);
  const withExp = L.getProfitSummary(inv, [], products, 150);
  near('A-01 ربح قبل المصروفات 400', noExp.grossProfitBeforeExpenses, 400);
  near('A-01 صافي بعد مصروفات 150 = 250', withExp.netProfit, 250);
  near('A-01 knownNetProfit نفسه', withExp.knownNetProfit, 250);
  const exp = L.totalExpenses([
    { id: 'e1', category: 'إيجار', amount: 100, date: '2026-12-02' },
    { id: 'e2', category: 'نقل', amount: 50, date: '2026-12-03' },
    { id: 'e3', category: 'نقل', amount: 'abc', date: '2026-12-03' },
    { id: 'e4', category: 'إيجار', amount: 999, date: '2026-11-01' }
  ], '2026-12-01', '2026-12-31');
  near('A-01 مجموع مصروفات الفترة 150', exp.total, 150);
  eq('A-01 غير المقروء يُعدّ', exp.unreadable, 1);
}

// ── R-007/N2-01 صافي مرتجع من سطور الفاتورة ──
{
  const lines = [
    { productId: 'p1', quantity: 6, unitPrice: 20, total: 120, discountSharePi: 500 },
    { productId: 'p1', quantity: 6, unitPrice: 25, total: 150, discountSharePi: 500 }
  ];
  const { netPi } = L.netReturnTotalForInvoice(lines, 10, [{ productId: 'p1', quantity: 12, unitPrice: 20, total: 240 }], {});
  near('N2-01 مرتجع الكل = صافي الفاتورة 260', netPi / 100, 260);
}

// ── R-020 خصم موزع غير تناسبي ──
{
  const inv = [{ id: 'i1', customerId: 'c1', date: '2026-12-01', total: 70, discount: 30, subtotal: 100,
    items: [{ productId: 'p1', productName: 'أ', quantity: 1, unitPrice: 100, total: 100, costAtSale: 40, discountSharePi: 3000 }] }];
  const sum = L.getProfitSummary(inv, [], [{ id: 'p1', name: 'أ', currentStock: 0, purchasePrice: 40, salePrice: 100 }], 0);
  near('R-020 ربح بعد حصة خصم غير تناسبية = 30', sum.netProfit, 30);
}

// ── FIFO: مستقبلي/عجز جزئي/ترتيب إنشاء ──
{
  // تاريخ الطبقة المستقبلية نسبي لليوم (+30 يوم): التاريخ الثابت 2026-12-20 وصل
  // يوم البناء فبقت الطبقة حالية بحق في التقييم وكسر الحارس بلا عيب في البرنامج.
  const futureDay = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const layers = [
    { id: 'l1', productId: 'p1', quantity: 10, unitCost: 10, date: '2026-12-01', receiptId: 'r1' },
    { id: 'l2', productId: 'p1', quantity: 10, unitCost: 100, date: futureDay, receiptId: 'r2', availableFrom: futureDay }
  ];
  const res = L.consumeFifoLayers(layers, 'p1', 12, 0, { notAfterDate: '2026-12-10' });
  check('R-058 طبقة مستقبلية لا تُستهلك قبل تاريخها', res.shortfall >= 2 || res.costUnknown === true, JSON.stringify(res));
  const val = L.getInventoryValuation(layers, [{ id: 'p1', name: 'أ', currentStock: 20, purchasePrice: 10, salePrice: 50 }]);
  near('R-132 تقييم يستبعد المستقبلية = 100', val.value, 100);
  check('R-132 كمية مستقبلية مسماة', val.futureDatedQuantity === 10, JSON.stringify(val));
}

// ── R-048/N2-17 رصيد مندوب: افتتاحي + مجهول ──
{
  const data = {
    representatives: [{ id: 'rep1', name: 'مندوب', openingBalance: 200, openingBalanceDate: '2026-12-01' }],
    stockReceipts: [{ id: 's1', representativeId: 'rep1', date: '2026-12-02', totalValue: 1000,
      items: [{ productId: 'p1', quantity: 10, unitCost: 100 }] }],
    payments: [{ id: 'pay1', representativeId: 'rep1', amount: 'abc', date: '2026-12-03' }],
    representativeReturns: [], openingInventoryDocs: [], products: [{ id: 'p1', name: 'أ' }]
  };
  const bal = L.getRepresentativeBalance('rep1', data);
  near('N2-17 رصيد مندوب يشمل الافتتاحي 200+1000', bal.balance, 1200);
  check('R-048 دفعة مجهولة معدودة', bal.unknownPayments === 1, JSON.stringify(bal));
}

// ── مصفوفة عمليات×أسطح بأرقام (يوم عمل) ──
{
  // إدخال: استلام 20×60، بيع 10×100، تحصيل 700، مرتجع 2 (مسترد 100)، مصروف 150
  const products = [{ id: 'p1', name: 'أ', currentStock: 12, purchasePrice: 60, salePrice: 100 }];
  const invoices = [{ id: 'i1', number: 'INV-1', customerId: 'c1', date: '2026-12-10', total: 1000, discount: 0, subtotal: 1000,
    items: [{ productId: 'p1', productName: 'أ', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }] }];
  const collections = [{ id: 'col1', customerId: 'c1', invoiceId: 'i1', amount: 700, date: '2026-12-10' }];
  const returns = [{ id: 'ret1', customerId: 'c1', invoiceId: 'i1', date: '2026-12-10', total: 200, refundAmount: 100,
    items: [{ productId: 'p1', productName: 'أ', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 }] }];
  const customer = { id: 'c1', name: 'عميل', openingBalance: 0 };
  const data = { customers: [customer], invoices, collections, returns, products,
    representatives: [], stockReceipts: [], payments: [], representativeReturns: [], openingInventoryDocs: [] };
  near('مصفوفة/رصيد عميل: 1000-700-200+100=200', L.getCustomerBalance(customer, data), 200);
  near('مصفوفة/متبقي فاتورة: 200', L.invoiceRemaining(invoices[0], collections, returns).remaining, 200);
  const profit = L.getProfitSummary(invoices, returns, products, 150);
  near('مصفوفة/صافي ربح: (1000-600)-(200-120)-150=170', profit.netProfit, 170);
  near('مصفوفة/صافي تحصيلات: 700-100=600', L.getNetCollections(collections, returns), 600);
  // حذف التحصيل: الرصيد يزيد 700
  near('مصفوفة/حذف تحصيل: رصيد 900', L.getCustomerBalance(customer, { ...data, collections: [] }), 900);
  // إلغاء المرتجع مع كاش محتجز 100: الرصيد = 1000-700+100
  const cancelled = [{ ...returns[0], cancelled: true, cashNotReturned: 100 }];
  near('مصفوفة/إلغاء مرتجع بكاش محتجز: رصيد 400', L.getCustomerBalance(customer, { ...data, returns: cancelled }), 400);
  // تعديل الفاتورة لتصبح 800: الرصيد 0
  const edited = [{ ...invoices[0], total: 800, subtotal: 800 }];
  near('مصفوفة/تعديل فاتورة: رصيد 0', L.getCustomerBalance(customer, { ...data, invoices: edited }), 0);
}

// ── N3 تحية المساعد بكل صيغها ──
{
  const empty = { customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], payments: [], representativeReturns: [], inventoryLayers: [], openingInventoryDocs: [],
    expenses: [], settings: { currency: 'ج.م' }, license: {}, auditLogs: [] };
  for (const q of ['السلام عليكم', 'صباح الخير', 'مساء الخير', 'أخبارك إيه؟', 'ازيك', 'أهلاً', 'شكراً', 'عامل إيه']) {
    const r = L.understandAndExecute(q, empty, { bypassProfitLock: true });
    check(`N3 رد على «${q}»`, r.understood === true && !!r.summary && !/غير مدعوم|لم أفهم/.test(r.summary), JSON.stringify(r).slice(0, 160));
  }
  const exp = L.understandAndExecute('مصروفات الشهر ده', { ...empty,
    expenses: [{ id: 'e1', category: 'إيجار', amount: 500, date: new Date().toISOString().slice(0, 10) }] },
    { bypassProfitLock: true });
  check('مساعد/مصروفات تُجاب من البيانات', /500/.test(exp.summary || ''), JSON.stringify(exp).slice(0, 200));
}

// ── N4 إعلانات موقعة ──
{
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubHex = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const list = [{ id: 'a1', title: 'إعلان', body: 'نص', date: '2026-12-17' }];
  const sig = crypto.sign(null, Buffer.from(L.canonicalAnnouncements(list)), privateKey).toString('hex');
  check('N4 توقيع صحيح يُقبل', await L.verifyAnnouncements(list, sig, pubHex) === true);
  check('N4 توقيع مزوّر يُرفض', await L.verifyAnnouncements(list, '00'.repeat(64), pubHex) === false);
  check('N4 بلا متغيرات بناء الإعلانات معطلة فقط', L.announcementsEnabled() === false);
}

// ── توصيل الأسطح (فحص مصدر) ──
{
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  check('A-01 صفحة مصروفات + مسار + قائمة',
    fs.existsSync(path.join(ROOT, 'src/pages/Expenses.tsx'))
    && read('src/App.tsx').includes('/expenses')
    && read('src/components/Sidebar.tsx').includes('/expenses'));
  check('A-01 خصم في لوحة/أرباح/تقارير',
    read('src/pages/Dashboard.tsx').includes('totalExpenses')
    && read('src/pages/Profits.tsx').includes('periodExpenses.total')
    && read('src/pages/Reports.tsx').includes('تقرير المصروفات'));
  check('A-03 إضافة صنف سريعة في الفاتورة', read('src/pages/NewInvoice.tsx').includes('addQuickProducts'));
  check('N4 جرس يجمع تحديث+إعلانات', read('src/components/TopBar.tsx').includes('fetchAnnouncements')
    && read('src/components/TopBar.tsx').includes('getDesktopUpdates'));
  check('لا شروح طويلة: عنوان المصروفات قصير', read('src/pages/Expenses.tsx').includes('خزنة اليوم'));
}

console.log(`\nالدفعة 2: ${pass} ناجح، ${fail} فاشل`);
process.exit(fail ? 1 : 0);
