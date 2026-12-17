/**
 * تدقيق مستقل (١.٧.٣٦) — بندان من القائمة القديمة:
 *  ١٨) البيع النقدي بيتحفظ آجلة: المسدد بيبدأ صفر، ومفيش سطر «الباقي» ولا «دفع الكل».
 *  ١٤) لوحة التحكم «نشاطك اليوم» كانت بتعرض إجمالي كل الفترة.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
const today = new Date();
const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const PRODUCT = { id: 'p1', name: 'مانكوزيب', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 40, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const CUSTOMER = { id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const baseData = (extra = {}) => ({
  customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' },
  auditLogs: [], trialStart: '2026-01-01', ...extra
});

const invoiceBundle = await buildPagesBundle(['NewInvoice']);
const invMounted = await mountAppProvider({ bundlePath: invoiceBundle, dbSave: async () => ({ success: true }), initialData: baseData() });
const { mod, stub } = invMounted;
const renderInv = () => { stub.__beginRender('page:NewInvoice'); return mod.NewInvoicePage({}); };

await test('١٨) سطر «الباقي» وزر «دفع الكل» موجودين، والضغط بيسدد الصافي', async () => {
  stub.__resetHooks();
  let tree = renderInv();
  const search = collect(tree).find(n => n.props && n.props.placeholder === 'ابحث عن اسم الصنف...');
  search.props.onPick('p1', 'مانكوزيب');
  tree = renderInv();
  const qty = collect(tree).find(n => n.props && n.props.placeholder === 'عدد العبوات');
  qty.props.onRawText('2'); qty.props.onChange(2);
  tree = renderInv();
  await collect(tree).find(n => n.type === 'button' && textOf(n).includes('إضافة صنف')).props.onClick();
  await invMounted.settle(30);
  tree = renderInv();
  const body = textOf(tree);
  assert.match(body, /الباقي \(دين على العميل\)/, 'مفيش سطر الباقي على الشاشة');
  assert.match(body, /400\.00/, 'سطر الباقي مش بيقول المبلغ');
  const payAll = collect(tree).find(n => n.props && n.props['data-invoice-pay-full'] === '1');
  assert.ok(payAll, 'مفيش زر «دفع الكل»');
  payAll.props.onClick();
  await invMounted.settle(30);
  const after = textOf(renderInv());
  assert.match(after, /مدفوعة بالكامل/, 'بعد «دفع الكل» لسه فيه باقي: ' + after.slice(0, 200));
});

await test('١٨) نص السؤال بيسمّي إن الفاتورة هتتسجل دين (مقيس من المصدر)', async () => {
  const src = (await import('node:fs')).readFileSync('src/pages/NewInvoice.tsx', 'utf8');
  assert.match(src, /دين على العميل/, 'نص السؤال مش بيسمّي الدين');
  assert.match(src, /دفع الكل/, 'مفيش زر دفع الكل في المصدر');
});

const dashBundle = await buildPagesBundle(['Dashboard']);
const dashMounted = await mountAppProvider({
  bundlePath: dashBundle,
  dbSave: async () => ({ success: true }),
  initialData: baseData({
    invoices: [
      { id: 'i-old', number: 'INV-OLD', customerId: 'c1', customerName: 'أحمد', items: [], subtotal: 1700, discount: 0, total: 1700, notes: '', date: '2026-11-01', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z' },
      { id: 'i-today', number: 'INV-TODAY', customerId: 'c1', customerName: 'أحمد', items: [], subtotal: 570, discount: 0, total: 570, notes: '', date: todayKey, createdAt: `${todayKey}T10:00:00Z`, updatedAt: `${todayKey}T10:00:00Z` }
    ],
    collections: [{ id: 'col-today', customerId: 'c1', customerName: 'أحمد', amount: 300, date: todayKey, notes: '', createdAt: `${todayKey}T11:00:00Z` }]
  })
});
const dmod = dashMounted.mod;
const dstub = dashMounted.stub;
const dashTree = (() => { dstub.__beginRender('page:Dashboard'); return dmod.DashboardPage({}); })();
const dashText = textOf(dashTree);

await test('١٤) لوحة التحكم: سطر اليوم بيعرض ٥٧٠ مبيعات و٣٠٠ تحصيلات، والعنوان مش بيقول «اليوم»', async () => {
  assert.match(dashText, /اليوم \(/, 'مفيش سطر أرقام اليوم');
  assert.match(dashText, /570\.00/, 'مبيعات اليوم مش ٥٧٠: ' + dashText.slice(0, 300));
  assert.match(dashText, /300\.00/, 'تحصيلات اليوم مش ٣٠٠');
  assert.doesNotMatch(dashText, /نظرة عامة على نشاطك اليوم/, 'العنوان لسه بيقول «نشاطك اليوم» والبطاقات كل الفترة');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
