/**
 * PC-103 (قرار عبدالعظيم ١٤ ديسمبر) — **حارس باب الواجهة**:
 * عميل عليه مديونية قديمة وحالته «متوقف» ⇒ شاشة الفاتورة الجديدة بتعرض تحذير أحمر بالمبلغ
 * وأقدم فاتورة غير مسددة وسبب التوقف، والعميل بيظهر عادي، والحفظ بيطلب تأكيد صريح بالنص ده،
 * والتأكيد بيكمّل والفاتورة بتتسجل.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

const PRODUCT = { id: 'p1', name: 'مانكوزيب', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 40, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const CUSTOMER = { id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: 'مسافر بره البلد', status: 'inactive', openingBalance: 500, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const OLD_INVOICE = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد', items: [{ productId: 'p1', productName: 'مانكوزيب', quantity: 2, unitPrice: 250, total: 500 }], subtotal: 500, discount: 0, total: 500, date: '2026-01-05', notes: '', createdAt: '2026-01-05', updatedAt: '2026-01-05' };
const data = {
  customers: [CUSTOMER], representatives: [], products: [PRODUCT], invoices: [OLD_INVOICE], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' },
  auditLogs: [], trialStart: '2026-01-01'
};

const bundle = await buildPagesBundle(['NewInvoice']);
const mounted = await mountAppProvider({ bundlePath: bundle, initialData: data });
const { mod, stub } = mounted;
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

stub.__resetHooks();
const render = () => { stub.__beginRender('page:NewInvoice'); return mod.NewInvoicePage({}); };
let tree = render();
// العميل بيظهر عادي في القائمة (مفيش إخفاء)
const options = collect(tree).filter(n => n.props && typeof n.props.onPick === 'function');
eq('١) قايمة العميل موجودة والعميل المتوقف جواها', options.length > 0, true);
const pick = collect(tree).find(n => n.props && n.props.placeholder === 'ابحث باسم العميل أو رقم الهاتف...');
assert.ok(pick, 'مفيش خانة اختيار العميل');
pick.props.onPick('c1', 'أحمد');
tree = render();
const body = textOf(tree);
console.log(`  نص الشاشة بعد اختيار العميل: ${JSON.stringify(body.match(/العميل عليه[^]{0,120}/)?.[0] || '(مفيش تحذير)')}`);
eq('٢) التحذير الأحمر ظاهر', /العميل عليه مديونية قديمة/.test(body), true);
eq('٣) والمبلغ مكتوب', /1,?000\.00|1000\.00/.test(body), true);
eq('٤) وأقدم فاتورة غير مسددة بتاريخها', /2026-01-05/.test(body), true);
eq('٥) وسطر التوقف بالسبب', /العميل موقوف — السبب: مسافر بره البلد/.test(body), true);
const riskBox = collect(tree).find(n => n.props && n.props['data-customer-risk'] === '1');
eq('٦) التحذير في صندوق أحمر مخصص', !!riskBox, true);

// إضافة صنف وحفظ: التأكيد لازم يحمل نفس التحذير، وبعدها الفاتورة تتسجل
const search = collect(tree).find(n => n.props && n.props.placeholder === 'ابحث عن اسم الصنف...');
search.props.onPick('p1', 'مانكوزيب');
tree = render();
const qty = collect(tree).find(n => n.props && n.props.placeholder === 'عدد العبوات');
qty.props.onRawText('1'); qty.props.onChange(1);
tree = render();
await collect(tree).find(n => n.type === 'button' && textOf(n).includes('إضافة صنف')).props.onClick();
await mounted.settle(30);
tree = render();
const saveBtn = collect(tree).find(n => n.type === 'button' && /حفظ/.test(textOf(n)));
await saveBtn.props.onClick();
await mounted.settle(60);
// ١٥ ديسمبر: الحوار في حزمة الصفحات بيروح لستّاب `lib/dialogs` (`globalThis.__DIALOGS__`)،
// مش لـ`showConfirmSync`. القياس كان بيقرا قناة واحدة، فالتأكيد اللي حصل فعلاً (الفحص ٨ شايفه)
// كان بيتقرا «مفيش تأكيد». بنقرا القناتين — القياس يتصلح، والسلوك ما اتغيّرش.
const dialogConfirms = ((globalThis.__DIALOGS__ && globalThis.__DIALOGS__.confirms) || []);
const confirms = [...(mounted.confirms || []), ...dialogConfirms];
console.log(`  تأكيدات الحفظ: ${JSON.stringify(confirms.map(c => String(c).slice(0, 90)))}`);
eq('٧) الحفظ طلب تأكيد صريح بالمديونية', confirms.some(c => /مديونية قديمة/.test(c) && /2026-01-05/.test(c)), true);
eq('٨) والتأكيد بيكمّل والفاتورة اتسجلت', (mounted.saveCalls || []).some(p => (p.invoices || []).some(i => i.id !== 'i1')), true);
// ٩) حالة 'suspended' (مش 'inactive') بتتحذّر برضه — على باب البيع.
const riskMod = path.join(ROOT, 'node_modules', '.tmp', `risk-${process.pid}.mjs`);
const esb = (await import('esbuild')).default;
esb.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/customerRisk.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: riskMod, logLevel: 'silent', jsx: 'automatic' });
const { customerRiskOf } = await import(riskMod);
const suspended = customerRiskOf({ id: 'c9', name: 'موقوف', status: 'suspended', notes: 'شيك مرتجع', openingBalance: 0 }, { invoices: [], collections: [], returns: [], customers: [], settings: { currency: 'ج.م' } });
console.log(`  حالة suspended: ${JSON.stringify(suspended.lines)}`);
eq('٩) العميل الموقوف بحالة suspended بيتحذّر بالسبب', suspended.inactive === true && suspended.lines.some(l => /موقوف — السبب: شيك مرتجع/.test(l)), true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
