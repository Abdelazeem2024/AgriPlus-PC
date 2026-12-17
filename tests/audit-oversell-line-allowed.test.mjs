/**
 * تدقيق مستقل (١.٧.٣٤) — بيع أكتر من المخزون من شاشة «فاتورة جديدة».
 *
 * قرار المالك (١١ ديسمبر): البيع أكتر من المخزون **مسموح** — المخزون ينزل للسالب، والتحذير
 * بيسمّي المتاح/المطلوب/الفرق قبل الحفظ (المصدر الواحد: `src/lib/stockShortage.ts`).
 * طبقة البيانات بتسمح بيه (tip31-oversell-negative-stock)، وشاشة التعديل بتسمح بيه بعد تأكيد
 * (`EditInvoice.tsx:139-141`). شاشة الفاتورة الجديدة كانت بترفض السطر بلا سؤال
 * (`NewInvoice.tsx:93`) — فالمحل ما يقدرش يسجّل بيعة حقيقية لصنف مخزونه في البرنامج أقل من المباع.
 *
 * الحارس ده بيقيس السلوك من الشاشة نفسها: صنف مخزونه ١، المطلوب ٢ ⇒ السطر بيتضاف بعد تأكيد،
 * والتحذير بيسمّي المتاح والمطلوب والفرق.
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
  id: 'p1', name: 'مانكوزيب', tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: 100, salePrice: 160, minStock: 0, currentStock: 1,
  category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
};
const CUSTOMER = {
  id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active',
  openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01'
};

const bundlePath = await buildPagesBundle(['NewInvoice']);
const mounted = await mountAppProvider({
  bundlePath,
  dbSave: async () => ({ success: true }),
  initialData: {
    customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: true, type: 'permanent', machineId: 'AAAA' },
    auditLogs: [], trialStart: '2026-01-01'
  }
});
const { mod, stub } = mounted;
const render = () => { stub.__beginRender('page:NewInvoice'); return mod.NewInvoicePage({}); };
const search = (tree) => collect(tree).find(n => n.props && n.props.placeholder === 'ابحث عن اسم الصنف...');
const addButton = (tree) => collect(tree).find(n => n.type === 'button' && textOf(n).includes('إضافة صنف'));

await test('بيع ٢ ومخزون ١: السطر بيتضاف بعد تأكيد، والتحذير بيسمّي المتاح والمطلوب والفرق', async () => {
  mounted.alerts.length = 0;
  mounted.confirms.length = 0;
  const alerts = mounted.alerts;
  const confirms = mounted.confirms;
  stub.__resetHooks();
  let tree = render();
  search(tree).props.onPick('p1', 'مانكوزيب');
  tree = render();
  const qty = collect(tree).find(n => n.props && n.props.placeholder === 'عدد العبوات');
  assert.ok(qty, 'خانة العدد مش موجودة');
  qty.props.onRawText('2'); qty.props.onChange(2);
  tree = render();
  await addButton(tree).props.onClick();
  await mounted.settle(30);

  const after = render();
  const rows = collect(after).filter(n => n.type === 'tr');
  const added = rows.some(r => textOf(r).includes('مانكوزيب'));
  assert.ok(added, 'السطر ما اتضافش: الشاشة بترفض بيع أكتر من المخزون رغم قرار المالك. تنبيهات: ' + JSON.stringify(alerts));
  assert.equal(alerts.length, 0, 'الشاشة نبّهت برسالة رفض بدل ما تسأل: ' + JSON.stringify(alerts));
  // قرار ١٤ ديسمبر (PC-045، حكم المالك ٢٠:٠٠): التحذير بيظهر **على الشاشة وقت الإضافة** —
  // زي تحذير «تحت التكلفة». بنقيس نص الشاشة نفسه، مش حوار.
  const afterAdd = render();
  const onScreen = textOf(afterAdd);
  assert.match(onScreen, /المتاح 1/, 'الشاشة مش بتقول المتاح: ' + onScreen.slice(0, 300));
  assert.match(onScreen, /المطلوب 2/, 'الشاشة مش بتقول المطلوب: ' + onScreen.slice(0, 300));
  assert.match(onScreen, /الفرق 1/, 'الشاشة مش بتقول الفرق: ' + onScreen.slice(0, 300));
  const banner = collect(afterAdd).find(n => n.props && n.props['data-stock-shortage'] === '1');
  assert.ok(banner, 'مفيش بلوك تحذير مخزون على شاشة الإضافة');
});

await test('ضابط: بيع ١ ومخزون ١ بيتضاف بلا أي سؤال', async () => {
  mounted.alerts.length = 0;
  mounted.confirms.length = 0;
  const alerts = mounted.alerts;
  const confirms = mounted.confirms;
  stub.__resetHooks();
  let tree = render();
  search(tree).props.onPick('p1', 'مانكوزيب');
  tree = render();
  const qty = collect(tree).find(n => n.props && n.props.placeholder === 'عدد العبوات');
  qty.props.onRawText('1'); qty.props.onChange(1);
  tree = render();
  await addButton(tree).props.onClick();
  await mounted.settle(30);
  assert.equal(alerts.length, 0, 'تنبيه على بيع عادي: ' + JSON.stringify(alerts));
  assert.equal(confirms.length, 0, 'سؤال على بيع عادي: ' + JSON.stringify(confirms));
  assert.ok(collect(render()).filter(n => n.type === 'tr').some(r => textOf(r).includes('مانكوزيب')), 'السطر ما اتضافش');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
