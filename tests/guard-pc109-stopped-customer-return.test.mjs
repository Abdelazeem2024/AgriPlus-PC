/**
 * PC-109 (قرار ١٤ ديسمبر) — العميل الموقوف في شاشة **مرتجع جديد**:
 *  ١) القائمة بتوسمه «(موقوف)» — تحذير مش إخفاء، فالموظف يشوفه ويقرر.
 *  ٢) الحفظ من الستور بيترفض برسالة مسمّاة فيها السبب، ومفيش مرتجع بيتكتب.
 * الحارس بيفتح الشاشة الحقيقية (وصلة القياس) ويقيس شجرة الاختيار، مش نص الشيفرة.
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

const seed = {
  customers: [
    { id: 'c1', name: 'مزارع أ', phone: '0101', address: '', region: '', notes: 'شيك مرتجع', status: 'inactive', openingBalance: 0, createdAt: OLD, updatedAt: OLD },
    { id: 'c2', name: 'مزارع ب', phone: '0102', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }
  ],
  representatives: [], products: [
    { id: 'p1', name: 'مبيد أ', tradeName: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, createdAt: OLD, updatedAt: OLD }
  ],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'مزارع أ', items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 3, unitPrice: 150, total: 450 }], subtotal: 450, discount: 0, total: 450, notes: '', date: '2026-12-01', createdAt: OLD, updatedAt: OLD }],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: OLD
};

const bundlePath = await buildPagesBundle(['CustomerReturns']);
const m = await mountAppProvider({ bundlePath, initialData: seed });
const { mod, stub } = m;
await m.settle(120);

// فتح الشاشة على نموذج مرتجع (وصلة القياس) — نفس اللي بيحصل لما الموظف يضغط «تسجيل مرتجع»
stub.__beginRender('page:CustomerReturns');
const tree = mod.CustomerReturnsPage({ testSeam: { items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 150, total: 150 }], customerId: '', invoiceId: '' } });
const all = collect(tree);
const pageText = all.map(n => textOf(n)).join(' | ');
eq('١) النموذج فتح على الشاشة', /العميل \*/.test(pageText) && /تسجيل مرتجع من عميل/.test(pageText), true);

const pickers = all.filter(n => n.props && Array.isArray(n.props.options) && typeof n.props.onPick === 'function');
const opts = pickers.flatMap(n => n.props.options).filter(o => o && typeof o.id === 'string');
const c1 = opts.find(o => o.id === 'c1');
const c2 = opts.find(o => o.id === 'c2');
eq('٢) قائمة العملاء ظاهرة في النموذج', opts.length >= 2, true);
eq('٣) العميل الموقوف ظاهر (مش مخفي)', !!c1, true);
eq('٤) وموسوم «(موقوف)»', !!(c1 && /\(موقوف\)/.test(String(c1.label))), true);
eq('٥) والعميل النشط بلا وسم', !!(c2 && !/موقوف/.test(String(c2.label))), true);

// الحفظ: الستور يرفض
m.alerts.length = 0;
const ok = await m.ctx().addReturn({
  invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع أ',
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 1, unitPrice: 150, total: 150 }],
  subtotal: 150, discount: 0, total: 150, refundAmount: 0, date: '2026-12-10', notes: ''
}, {});
await m.settle(120);
eq('٦) الستور رفض المرتجع', ok, false);
eq('٧) مفيش مرتجع اتكتب', (m.ctx().data.returns || []).length, 0);
const msg = [m.alerts.join(' '), JSON.stringify((globalThis.__DIALOGS__ && globalThis.__DIALOGS__.alerts) || [])].join(' ');
eq('٨) والرسالة مسمّاة «موقوف» + السبب', /موقوف/.test(msg) && /شيك مرتجع/.test(msg), true);

if (fail > 0) { console.log(`PC-109 guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`PC-109 guard: ${pass} passed, ${fail} failed`);
process.exit(0);
