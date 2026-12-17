/**
 * حارس عدّاد الاستبعاد في شاشة الأرباح.
 *
 * العيب (مقاس على `6cdd9fac`): البانر بتاع العدّادين موجود، **بس متلفّف في `unreadableAmountCount > 0`.**
 * محل عنده فاتورة بنودها لا تُقرأ (ومفيش أي مبلغ غير مقروء) كان يشوف الكارت بيقول «INV-6 خارج
 * الإجمالي» **ومفيش تحته ولا عدّاد ولا سبب**. القاعدة: أي عدّاد «مستبعد» يقول مستبعد من إيه وبأي سبب،
 * ومجموع العدّادين = عدد السجلات الخارجة فعلاً.
 *
 * نوع الحارس: **بيشغّل المنتج** — بيركّب صفحة `Profits` الحقيقية على الهارنس ويفتحها بكلمة السر،
 * ويقرا النص المرسوم. مش قراءة مصدر.
 *
 * إثبات الأحمر (مقاس، ١١ ديسمبر): المتحوّل: الشرط رجع `unreadableAmountCount > 0` لوحده
 * ⇒ النتيجة: «تالف بس ⇒ العدّاد بيظهر» بيسقط.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const P = { id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 160, minStock: 5, currentStock: 400, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const C = { id: 'c1', name: 'أحمد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const inv = (id, number, damaged, total) => ({
  id, number, customerId: 'c1', customerName: 'أحمد', date: '2026-12-10',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: total, total, costAtSale: 100 }],
  subtotal: total, discount: 0, total, paidAmount: 0, notes: '', createdAt: '2026-12-10', updatedAt: '2026-12-10',
  ...(damaged ? { dataDamaged: true } : {})
});
const base = {
  customers: [C], representatives: [], products: [P], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [], auditLogs: [], trialStart: '2026-12-01',
  license: { activated: true, type: 'permanent', machineId: 'A' }
};

const bundlePath = await buildPagesBundle(['Profits']);
async function screenText(invoices, damagedIds) {
  const mounted = await mountAppProvider({
    bundlePath, dbSave: async () => ({ success: true }),
    initialData: { ...base, invoices, damagedInvoiceIds: damagedIds, settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '1234' } }
  });
  mounted.api.authVerifyProfitPassword = async (pw) => ({ success: true, valid: String(pw) === '1234', hasPassword: true });
  const { mod, stub } = mounted;
  const render = () => { stub.__beginRender('page:Profits'); return mod.ProfitsPage({}); };
  let tree = render();
  const inp = collect(tree).find(n => n.props && n.props.placeholder === 'كلمة المرور');
  assert.ok(inp, 'الصفحة ما عرضتش قفل كلمة السر');
  inp.props.onChange({ target: { value: '1234' } });
  await mounted.settle(30);
  tree = render();
  const form = collect(tree).find(n => n.type === 'form');
  assert.ok(form && form.props.onSubmit, 'مفيش فورم فتح');
  form.props.onSubmit({ preventDefault() {} });
  await mounted.settle(80);
  const txt = textOf(render());
  assert.ok(!txt.includes('كلمة المرور'), 'الصفحة ما فتحتش بكلمة السر');
  return txt;
}

await test('فاتورة تالفة بس ⇒ العدّاد بيظهر، مسمّى، وبيسمّي الفاتورة ومبلغها', async () => {
  const txt = await screenText([inv('i1', 'INV-1', false, 1000), inv('i6', 'INV-6', true, 400)], ['i6']);
  // ١٢ ديسمبر (قرار المالك): الإيراد شامل، فالكارت بيقول «إيرادها داخل الإجمالي» — والاسم
  // والمبلغ والعدّاد لسه مطلوبين زي ما هم.
  assert.ok(txt.includes('إيرادها داخل الإجمالي'), 'الكارت مش بيقول إن الإيراد داخل الإجمالي — الحالة مش متحققة');
  assert.ok(txt.includes('مستبعد بسبب'), 'مفيش عدّاد استبعاد تحت الكارت');
  assert.ok(/بنود لا تُقرأ:\s*1/.test(txt.replace(/\s+/g, ' ')), 'العدّاد مش بيقول «بنود لا تُقرأ: 1»');
  assert.ok(txt.includes('INV-6'), 'العدّاد مش بيسمّي الفاتورة');
  assert.ok(txt.includes('400.00'), 'العدّاد مش بيسمّي المبلغ');
});

await test('ضابط: مفيش استبعاد ⇒ مفيش عدّاد ومفيش ملاحظة إدراج', async () => {
  const txt = await screenText([inv('i1', 'INV-1', false, 1000)], []);
  assert.ok(!txt.includes('إيرادها داخل الإجمالي'), 'فيه ملاحظة إدراج بلا سبب');
  assert.ok(!txt.includes('مستبعد بسبب'), 'فيه عدّاد استبعاد والصفحة سليمة');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
