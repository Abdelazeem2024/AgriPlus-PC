/**
 * AGP-067 (مقاس المشرف ١١:٣١): نموذج مرتجع المندوب كان بيعرض سعر وحدة وإجمالي، والستور بيسعّر
 * السطر من **طبقات المخزون** (PC-014) — فالسعر المعروض بيتستبدل صامتاً عند الحفظ.
 *
 * الحارس بيفتح الشاشة الحقيقية وبيضغط «إضافة» بالطريقة اللي الموظف بيعملها:
 *  ١) سعر مكتوب مخالف لتكلفة الطبقة ⇒ تنبيه بالنصين، والسطر ما يتضافش.
 *  ٢) سعر صفر (تلقائي) ⇒ السطر بيتضاف بتكلفة الطبقة، والإجمالي المعروض = تكلفة الطبقات.
 */
import { buildPagesBundle, collect, textOf, unlockProfitGate } from './helpers/page-harness.mjs';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const OLD = '2026-10-01T09:00:00.000Z';
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const seed = {
  customers: [],
  representatives: [{ id: 'r1', name: 'مندوب ١', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: OLD, updatedAt: OLD }],
  products: [{ id: 'p1', name: 'مبيد', tradeName: '', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, createdAt: OLD, updatedAt: OLD }],
  invoices: [], collections: [], returns: [],
  stockReceipts: [
    { id: 'rc1', representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-10', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0, notes: '', createdAt: OLD },
    { id: 'rc2', representativeId: 'r1', representativeName: 'مندوب ١', date: '2026-12-11', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 200 }], totalValue: 1000, paidAmount: 0, notes: '', createdAt: OLD }
  ],
  inventoryLayers: [
    { id: 'rc1::2026-12-10::100', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'rc1', date: '2026-12-10' },
    { id: 'rc2::2026-12-11::200', productId: 'p1', quantity: 5, unitCost: 200, receiptId: 'rc2', date: '2026-12-11' }
  ],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: 'shop-pass-1', hasProfitPassword: true },
  license: { activated: true, type: 'permanent', machineId: 'AAAA', state: 'permanent', canWrite: true }, trialStart: OLD
};

const bundlePath = await buildPagesBundle(['RepresentativeReturns']);
const m = await mountAppProvider({ bundlePath, initialData: seed });
await m.settle(120);

const render = () => {
  m.stub.__beginRender('page:RepresentativeReturns');
  return collect(m.mod.RepresentativeReturnsPage({}));
};
const click = (node) => node.props.onClick({ preventDefault() {}, stopPropagation() {} });
await unlockProfitGate(render, m.settle);
const alertsText = () => String([...(m.alerts || []), ...(((globalThis.__DIALOGS__ || {}).alerts) || [])].join(' '));

// فتح النموذج
let nodes = render();
const openBtn = nodes.find(n => n.props && typeof n.props.onClick === 'function' && /تسجيل مرتجع/.test(textOf(n)));
eq('٠) زر فتح النموذج موجود', !!openBtn, true);
if (!openBtn) { console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`); process.exit(1); }
click(openBtn);
nodes = render();

// اختيار المندوب والصنف من القوائم الحقيقية
const pickers = nodes.filter(n => n.props && Array.isArray(n.props.options) && typeof n.props.onPick === 'function');
const repPicker = pickers.find(p => p.props.options.some(o => o && o.id === 'r1'));
if (repPicker) { repPicker.props.onPick('r1', 'مندوب ١'); nodes = render(); }
const productPicker = nodes.filter(n => n.props && Array.isArray(n.props.options) && typeof n.props.onPick === 'function')
  .find(p => p.props.options.some(o => o && o.id === 'p1'));
eq('١) قائمة الأصناف ظاهرة', !!productPicker, true);
if (productPicker) { productPicker.props.onPick('p1', 'مبيد'); nodes = render(); }

const qtyInput = () => nodes.find(n => n.props && n.props.fieldLabel === 'كمية الصنف المرتجع من المندوب');
const priceInput = () => nodes.find(n => n.props && n.props.fieldLabel === 'التكلفة اليدوية في مرتجع المندوب');
const addBtn = () => nodes.find(n => n.props && typeof n.props.onClick === 'function' && /^\s*إضافة\s*$/.test(textOf(n)));
eq('١ب) خانة التكلفة اليدوية ظاهرة باسمها الحالي', !!priceInput(), true);

// ٢) سعر مكتوب مخالف (٢٠٠ بينما الطبقة الأولى ١٠٠) ⇒ تنبيه + مفيش سطر
(m.alerts || []).length = 0;
globalThis.__DIALOGS__ = { alerts: [], confirms: [] };
if (qtyInput()) { qtyInput().props.onChange(1); qtyInput().props.onRawText && qtyInput().props.onRawText('1'); }
if (priceInput()) { priceInput().props.onChange(200); priceInput().props.onRawText && priceInput().props.onRawText('200'); }
nodes = render();
if (addBtn()) click(addBtn());
nodes = render();
const alert1 = alertsText();
console.log('  تنبيه السعر المخالف:', alert1.slice(0, 150));
eq('٢) السعر المخالف اتقال بالنصين (مش استبدال صامت)', /التكلفة اليدوية المكتوبة/.test(alert1) && /200/.test(alert1) && /100\.00|100/.test(alert1), true);
const lineCount1 = nodes.filter(n => n.props && n.props.onClick && String(n.props.title || '') === 'حذف السطر').length;
eq('٣) والسطر ما اتضافش', lineCount1, 0);

// ٣) سعر صفر (تلقائي) ⇒ السطر بيتضاف بتكلفة الطبقة، والإجمالي = ١٠٠
globalThis.__DIALOGS__ = { alerts: [], confirms: [] };
if (priceInput()) { priceInput().props.onChange(0); priceInput().props.onRawText && priceInput().props.onRawText('0'); }
nodes = render();
if (addBtn()) click(addBtn());
nodes = render();
const pageText = nodes.map(textOf).join(' | ').replace(/[\u200e\u200f]/g, '');
console.log('  نص الصفحة بعد الإضافة:', pageText.slice(0, 200));
eq('٤) السطر اتضاف بتكلفة الطبقة ١٠٠', /100\.00/.test(pageText), true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
