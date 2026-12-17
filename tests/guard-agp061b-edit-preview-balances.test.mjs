/**
 * AGP-061 وجه (ب) (مقاس المشرف ١١:٢٨ على الشجرة): سطرا الرصيد في **معاينة تعديل المرتجع** كانوا
 * بيحسبوا المرتجع اللي بيتعدّل كأنه لسه موجود، لأن `customerCurrentBalance` كانت
 * `getCustomerBalance(customer, data)` بكل المرتجعات.
 *
 * القياس اللي طلبه المشرف: فاتورة ٢×١٠٠ بخصم ٢٠ (١٨٠) + مرتجع ٢ وحدة محفوظ (١٨٠) ⇒ تعديل لوحدة:
 *   «الرصيد الحالي المستحق (قبل هذا المرتجع)» = ١٨٠ (كان بيطبع ٠)
 *   «الرصيد بعد هذا المرتجع» = ٩٠ (كان بيطبع −٩٠)
 * والفرق ١٨٠ = إجمالي المرتجع اللي بيتعدّل.
 *
 * الحارس بيفتح **الشاشة الحقيقية** (نفس وصلة القياس) وبيقرا السطرين من الشجرة، مش بيحسب رقم بنفسه.
 */
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const OLD = '2026-10-01T09:00:00.000Z';
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};
const clean = (s) => String(s).replace(/[\u200e\u200f]/g, '');
// آخر رقم في النص: السطر بيبدأ بعنوان عربي، والرقم المقاس هو الأخير
const lastNum = (s) => {
  const all = clean(s).match(/-?\d[\d,]*\.?\d*/g);
  return all && all.length ? Number(all[all.length - 1].replace(/,/g, '')) : null;
};
// السطر نفسه: أقصر عنصر بيحمل النص (مش الأب اللي فيه النموذج كله)
const lineWith = (nodes, re) => nodes
  .filter(n => n.props && re.test(textOf(n)))
  .sort((a, b) => textOf(a).length - textOf(b).length)[0];

const seed = {
  customers: [{ id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
  representatives: [],
  products: [{ id: 'p1', name: 'مبيد', tradeName: '', unit: 'عبوة', purchasePrice: 100, salePrice: 100, minStock: 0, currentStock: 10, createdAt: OLD, updatedAt: OLD }],
  invoices: [{
    id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200, costAtSale: 100 }],
    subtotal: 200, discount: 20, total: 180, notes: '', date: '2026-12-01', createdAt: OLD, updatedAt: OLD
  }],
  collections: [],
  returns: [{
    id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع', date: '2026-12-05',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 100, total: 200, costAtSale: 100 }],
    subtotal: 200, discount: 0, total: 180, refundAmount: 0, notes: '', createdAt: OLD, updatedAt: OLD
  }],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA', state: 'permanent', canWrite: true }, trialStart: OLD
};

const bundlePath = await buildPagesBundle(['CustomerReturns']);

// نفس الشاشة، مرتجع محفوظ بكمية مختلفة: المعاينة لازم تستثنيه في الحالتين
async function editPreview(returnQty, returnTotal) {
  const data = JSON.parse(JSON.stringify(seed));
  data.returns[0].items[0].quantity = returnQty;
  data.returns[0].items[0].total = returnQty * 100;
  data.returns[0].total = returnTotal;
  const m = await mountAppProvider({ bundlePath, initialData: data });
  await m.settle(120);
  const render = () => {
    m.stub.__beginRender('page:CustomerReturns');
    return collect(m.mod.CustomerReturnsPage({}));
  };
  const click = (node) => node.props.onClick({ preventDefault() {}, stopPropagation() {} });
  let nodes = render();
  const editBtn = nodes.find(n => n.props && n.props['data-edit-return']);
  if (!editBtn) return { error: 'زر تعديل المرتجع مش موجود' };
  click(editBtn);
  nodes = render();
  const c = lineWith(nodes, /الرصيد الحالي المستحق على العميل/);
  const a = nodes.find(n => n.props && n.props['data-balance-after-return']);
  return {
    current: c ? lastNum(textOf(c)) : null,
    after: a ? lastNum(textOf(a)) : null,
    currentText: c ? clean(textOf(c)).trim() : '',
    afterText: a ? clean(textOf(a)).trim() : ''
  };
}

// الحالة (أ): المرتجع المحفوظ وحدتين (١٨٠) ⇒ تعديله. الرصيد الحالي ١٨٠، وبعد المرتجع ٠.
const a = await editPreview(2, 180);
console.log('  (أ) مرتجع ٢ وحدة:', JSON.stringify({ current: a.current, after: a.after }));
eq('١) «الرصيد الحالي قبل هذا المرتجع» = ١٨٠ (المرتجع المعدَّل مستثنى)', a.current, 180);
eq('٢) «الرصيد بعد هذا المرتجع» = ٠ (١٨٠ − ١٨٠)', a.after, 0);

// الحالة (ب): المرتجع المحفوظ وحدة (٩٠) ⇒ تعديله لوحدة: ١٨٠ الحالي و٩٠ بعده.
const b = await editPreview(1, 90);
console.log('  (ب) مرتجع ١ وحدة:', JSON.stringify({ current: b.current, after: b.after }));
eq('٣) الحالة (ب): الرصيد الحالي ١٨٠ (كان بيطبع ٩٠)', b.current, 180);
eq('٤) الحالة (ب): الرصيد بعد المرتجع ٩٠ (كان بيطبع ٠)', b.after, 90);
eq('٥) والسطر بيقول «قبل هذا المرتجع»', /قبل هذا المرتجع/.test(b.currentText), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
