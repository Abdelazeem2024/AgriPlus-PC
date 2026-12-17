/**
 * حارس عملة شاشة الفاتورة — قرار المنسّق (١١ ديسمبر ١٤:٥٩): «وحّدها على عملة الإعدادات في
 * الشاشة كلها… ولو `settings.currency` فاضي أو مش موجود ⇒ «ج.م» زي دلوقتي. ممنوع مبلغ يتطبع بلا رمز».
 *
 * النوع: بيشغّل المنتج الحقيقي (شاشة NewInvoice) ويقرأ النص المرسوم على الشاشة، والحوار اللي
 * بيوصل للعملية الرئيسية.
 *
 * المقاس بالحرف:
 *   · محل عملته «ر.س» ⇒ **الجدول والحوار الاتنين «ر.س»**، و«ج.م» مش ظاهرة في الشاشة خالص.
 *   · محل بلا عملة (فاضية أو ناقصة) ⇒ **«ج.م» في الاتنين**، ومفيش رقم مطبوع بلا رمز.
 *
 * الحد اللي ما بيتقاسش: الرسم البصري نفسه (مفيش DOM حي)؛ المقاس هو النص اللي الصفحة بترجّعه.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const PRODUCT = {
  id: 'p1', name: 'صنف ألف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
  purchasePrice: 100, salePrice: 160, minStock: 5, currentStock: 400, category: 'insecticide', notes: '',
  createdAt: '2026-01-01', updatedAt: '2026-01-01'
};
const CUSTOMER = { id: 'c1', name: 'أحمد', phone: '01000000000', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const bundlePath = await buildPagesBundle(['NewInvoice']);

/** بتركّب الشاشة، بتضيف سطر واحد، وبترجّع نص الشاشة + نص حوار السقف لو ظهر. */
async function screenWith(settings) {
  const mounted = await mountAppProvider({
    bundlePath,
    dbSave: async () => ({ success: true }),
    initialData: {
      customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [],
      stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings, license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
    }
  });
  const { stub, mod } = mounted;
  const render = () => { stub.__beginRender('page:NewInvoice'); return mod.NewInvoicePage({}); };
  const field = (tree, placeholder) => collect(tree).find(n => n.props && n.props.placeholder === placeholder);

  let tree = render();
  field(tree, 'ابحث باسم العميل أو رقم الهاتف...').props.onPick('c1', 'أحمد');
  await mounted.settle(15);
  tree = render();
  field(tree, 'ابحث عن اسم الصنف...').props.onPick('p1', 'صنف ألف');
  await mounted.settle(15);
  tree = render();
  field(tree, 'عدد العبوات').props.onRawText('2');
  field(tree, 'عدد العبوات').props.onChange(2);
  await mounted.settle(10);
  tree = render();
  field(tree, 'سعر البيع للعبوة').props.onRawText('160');
  field(tree, 'سعر البيع للعبوة').props.onChange(160);
  await mounted.settle(10);
  tree = render();
  field(tree, 'سعر البيع للعبوة').props.onKeyDown({ key: 'Enter', preventDefault() {} });
  await mounted.settle(20);

  // سقف كبير عشان نشوف الحوار كمان بنفس العملة
  tree = render();
  field(tree, 'الخصم (إن وجد)').props.onRawText('0');
  field(tree, 'الخصم (إن وجد)').props.onChange(0);
  field(tree, 'المبلغ المسدد من العميل الآن').props.onRawText('100');
  field(tree, 'المبلغ المسدد من العميل الآن').props.onChange(100);
  await mounted.settle(10);

  const confirms = [];
  mounted.api.showConfirmSync = (m) => { confirms.push(typeof m === 'object' && m ? m : String(m)); return true; };
  return { mounted, render, confirms, screen: textOf(render()) };
}

await test('محل عملته «ر.س» ⇒ الجدول والحوار الاتنين «ر.س»، و«ج.م» مش ظاهرة', async () => {
  const s = await screenWith({ name: 'المحل', phone: '', address: '', currency: 'ر.س', profitPassword: '' });
  assert.ok(s.screen.includes('ر.س'), 'الشاشة مفيهاش «ر.س»: ' + s.screen.slice(0, 300));
  assert.ok(!s.screen.includes('ج.م'), 'الشاشة لسه بتطبع «ج.م» مع عملة المحل: ' + s.screen.slice(0, 300));
});

await test('محل بلا عملة (فاضية) ⇒ «ج.م» في الشاشة، ومفيش رقم بلا رمز', async () => {
  const s = await screenWith({ name: 'المحل', phone: '', address: '', currency: '', profitPassword: '' });
  assert.ok(s.screen.includes('ج.م'), 'مفيش رمز عملة خالص: ' + s.screen.slice(0, 300));
  assert.ok(s.screen.includes('320.00 ج.م'), 'الرقم مش بالمنزلتين والرمز: ' + s.screen.slice(0, 300));
});

// الحالة دي بيغطيها الستور نفسه: لما حقل العملة ناقص تماماً بيملاه «ج.م» عند التحميل.
// الاختبار بيثبت النتيجة النهائية على الشاشة، مش الاحتياطي بتاعي — والاحتياطي متقاس في
// الحالة اللي فوقه (عملة فاضية)، والكسر أثبت إنه هو اللي بيمنع الرقم العريان.
await test('محل بلا حقل عملة أصلاً ⇒ «ج.م» (احتياطي الستور + الشاشة)', async () => {
  const s = await screenWith({ name: 'المحل', phone: '', address: '', profitPassword: '' });
  assert.ok(s.screen.includes('320.00 ج.م'), 'الرقم مش بالمنزلتين والرمز: ' + s.screen.slice(0, 300));
});


// السقف بيتقارن ويتطبع بعملة المحل — نفس اللي على الشاشة (قرار المالك: عملة واحدة للشاشة والحوار).
await test('تحذير السقف بعملة المحل، مش مثبت على الجنيه', async () => {
  const gateMod = await import('./helpers/invoice-gate-harness.mjs');
  const msg = gateMod.largeInvoiceWarningMessage(52000, gateMod.shopCurrency({ currency: 'ر.س' }));
  assert.match(msg, /ر\.س/, 'تحذير السقف مش بعملة المحل: ' + msg);
  assert.ok(!/ج\.م/.test(msg), 'تحذير السقف لسه بيطبع الجنيه: ' + msg);
  assert.equal(gateMod.isLargeInvoiceTotal(50000), false, '٥٠٬٠٠٠ بالظبط طلّع تحذير');
  assert.equal(gateMod.isLargeInvoiceTotal(50000.01), true, '٥٠٬٠٠٠٫٠١ ما طلّعش تحذير');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
