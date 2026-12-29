/**
 * رجوع عيب (١٥ ديسمبر): سطر مرتجع المندوب كان بيطبع «(0.00 ج.م) 0.00 ج.م» لصنف تكلفته **مجهولة** —
 * رقم صفر كأنه قيمة معروفة. الإجمالي كان بيقول «غير معروفة» والسطر بيقول صفر.
 * الحارس بيقيس الشاشة نفسها: يضيف سطر بسعر صفر ويقرا نص السطر المعروض.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf, unlockProfitGate } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const PRODUCT = {
  id: 'p1', name: 'سماد ب', tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'شيكارة', purchasePrice: 0, salePrice: 0, minStock: 0, currentStock: 5,
  category: 'fertilizer', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
};
const REP = { id: 'r1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' };

const bundlePath = await buildPagesBundle(['RepresentativeReturns']);
const mounted = await mountAppProvider({
  bundlePath,
  dbSave: async () => ({ success: true }),
  initialData: {
    customers: [], representatives: [REP], products: [PRODUCT], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: 'shop-pass-1', hasProfitPassword: true },
    license: { activated: true, type: 'permanent', machineId: 'AAAA' },
    auditLogs: [], trialStart: '2026-01-01'
  }
});
const { mod, stub } = mounted;
const render = () => { stub.__beginRender('page:RepresentativeReturns'); return mod.RepresentativeReturnsPage({}); };
const pick = (tree, label) => collect(tree).find((n) => n.props && typeof n.props.onPick === 'function' && String(n.props.placeholder || '').includes(label));

await test('سطر بلا قيمة لا يُضاف ويطلب القيمة اليدوية، وبقيمة يدوية يظهر سعرها', async () => {
  mounted.alerts.length = 0;
  stub.__resetHooks();
  await unlockProfitGate(render, mounted.settle);
  let tree = render();
  // النموذج جوه مودال — لازم يفتح الأول (زرار «تسجيل مرتجع» في الهيدر)
  const openBtn = collect(tree).find((n) => n.type === 'button' && textOf(n).includes('تسجيل مرتجع'));
  assert.ok(openBtn, 'زرار فتح نموذج المرتجع مش موجود');
  await openBtn.props.onClick();
  tree = render();
  // اختيار المندوب
  const repPicker = collect(tree).find((n) => n.props && String(n.props.placeholder || '').includes('ابحث عن مندوب'));
  assert.ok(repPicker, 'خانة اختيار المندوب مش موجودة');
  repPicker.props.onPick('r1', 'مندوب');
  tree = render();
  const productPicker = collect(tree).find((n) => n.props && String(n.props.placeholder || '').includes('ابحث عن صنف'));
  assert.ok(productPicker, 'خانة اختيار الصنف مش موجودة');
  productPicker.props.onPick('p1', 'سماد ب');
  tree = render();
  const qty = collect(tree).find((n) => n.props && n.props.placeholder === 'الكمية');
  assert.ok(qty, 'خانة الكمية مش موجودة');
  qty.props.onRawText('1'); qty.props.onChange(1);
  tree = render();
  const price = collect(tree).find((n) => n.props && n.props.placeholder === 'التكلفة');
  assert.ok(price, 'خانة السعر مش موجودة');
  price.props.onRawText('0'); price.props.onChange(0);
  tree = render();
  const addBtn = collect(tree).find((n) => n.type === 'button' && textOf(n).trim() === 'إضافة');
  assert.ok(addBtn, 'زرار الإضافة مش موجود');
  await addBtn.props.onClick();
  await mounted.settle(30);

  // حكم المالك 2026-12-20: بلا قيمة لا يُضاف السطر ولا يُحفظ المرتجع
  let after = render();
  assert.ok(!collect(after).find((n) => n.type === 'li' && textOf(n).includes('سماد ب')), 'سطر بلا قيمة اتضاف');
  // بقيمة يدوية ٩٠ يُضاف السطر ويظهر سعرها قبل الحفظ
  const price2 = collect(after).find((n) => n.props && n.props.placeholder === 'التكلفة');
  price2.props.onRawText('90'); price2.props.onChange(90);
  after = render();
  const addBtn2 = collect(after).find((n) => n.type === 'button' && textOf(n).trim() === 'إضافة');
  await addBtn2.props.onClick();
  await mounted.settle(30);
  after = render();
  const line = collect(after).find((n) => n.type === 'li' && textOf(n).includes('سماد ب'));
  assert.ok(line, 'السطر بقيمة يدوية ما اتضافش: ' + textOf(after).slice(0, 300));
  const lineText = textOf(line);
  console.log('     نص السطر:', lineText.replace(/\s+/g, ' ').trim());
  assert.match(lineText, /90/, 'السطر لا يعرض القيمة اليدوية: ' + lineText);
  assert.ok(!/قيمة غير معروفة/.test(lineText), 'قيمة يدوية معروفة اتعرضت مجهولة: ' + lineText);
});

console.log(`\n  خلاصة: ${passed} ✓ / ${failed} ✗`);
process.exit(failed > 0 ? 3 : 0);
