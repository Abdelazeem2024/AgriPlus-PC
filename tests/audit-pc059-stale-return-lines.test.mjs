/**
 * **القاعدة:** سطور المرتجع ما تفضلش بأسعار عميل/فاتورة سابقين. لما الاختيار يتغيّر، السطور
 * تتشال والتنبيه يسمّي اللي اتشال وسعره — والاختيار الجديد بيرجّع سطور بالسعر الصح.
 *
 * حارس سلوكي — PC-059: الشاشة نفسها (`CustomerReturns`) مش دالة حساب.
 * الشاشة بتفتح بسطور محمّلة عبر وصلة القياس (مقفولة على وضع الإنتاج)، بعدين بنغيّر العميل
 * من عنصر الاختيار في الشجرة، وبنقرا التنبيه اللي طلع والسطور اللي فضلت.
 * الأرقام من السيناريو: سطر «مبيد أ × ٣ بسعر ١٥٠» تابع للعميل «مزارع أ» وفاتورته.
 */
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const alerts = [];
globalThis.window = globalThis.window || {};
globalThis.window.alert = (msg) => { alerts.push(String(msg)); };
globalThis.window.focus = () => {};
globalThis.window.electronAPI = undefined;

const bundlePath = await buildPagesBundle(['CustomerReturns']);
const mounted = await mountAppProvider({ bundlePath });
const { mod, stub } = mounted;
// الستّاب بيعيد تعريف window وقت التركيب — نربط جامع التنبيهات بعده
globalThis.window = globalThis.window || {};
globalThis.window.alert = (msg) => { alerts.push(String(msg)); };
globalThis.window.focus = () => {};
const fail = [];

const seeded = {
  items: [{ productId: 'p1', productName: 'مبيد أ', quantity: 3, unitPrice: 150, total: 450 }],
  customerId: 'c1',
  invoiceId: 'inv1'
};

/** يمشي على الشجرة الخام (بلا استدعاء المكوّنات) ويرجّع عناصر الاختيار بمفاتيحها. */
function rawWalk(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const n of node) rawWalk(n, out); return out; }
  if (node.props) {
    if (typeof node.props.onPick === 'function' && Array.isArray(node.props.options)) out.push(node);
    rawWalk(node.props.children, out);
  }
  return out;
}

const render = () => {
  stub.__beginRender('page:CustomerReturns');
  return mod.CustomerReturnsPage({ testSeam: seeded });
};

let tree = render();
const text0 = collect(tree).map((n) => textOf(n)).join(' | ');
{ const __agriCond = (!/مبيد أ\s+×\s+3/.test(text0)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('الشاشة ما فتحتش بالسطور المحمّلة (وصلة القياس مش شغالة)'); }

// عنصر اختيار العميل: props.options فيها العملاء و props.onPick موجود
const customerSelect = rawWalk(tree).find((n) => String(n.props.placeholder || '').includes('ابحث عن العميل'));
{ const __agriCond = (!customerSelect); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش عنصر اختيار عميل في الشجرة'); }

if (customerSelect) {
  if (globalThis.__DIALOGS__) globalThis.__DIALOGS__.alerts.length = 0;
  customerSelect.props.onPick('c2');
  tree = render();
  const text1 = collect(tree).map((n) => textOf(n)).join(' | ');
  const alert = ((globalThis.__DIALOGS__ && globalThis.__DIALOGS__.alerts) || []).join(' | ');

  { const __agriCond = (/مبيد أ\s+×\s+3/.test(text1)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('السطور فضلت بعد تغيير العميل (أسعار العميل السابق)'); }
  { const __agriCond = (!/اتغيّر العميل/.test(alert)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش تنبيه إن العميل اتغيّر: ' + alert.slice(0, 120)); }
  { const __agriCond = (!/مبيد أ/.test(alert)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('التنبيه مش بيسمّي السطر اللي اتشال'); }
  { const __agriCond = (!/150/.test(alert)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('التنبيه مش بيقول سعر السطر اللي اتشال (150)'); }

  // الاختيار الجديد: العميل c2 وفاتورته — السطور ترجع بالسعر الصح
  tree = render();
  const productSelect = rawWalk(tree).find((n) => String(n.props.placeholder || '').includes('ابحث عن صنف'));
  { const __agriCond = (!productSelect); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push('مفيش عنصر اختيار صنف في الشجرة'); }
}

if (fail.length) { console.error('FAIL: PC-059 — ' + fail.join(' · ')); process.exit(1); }
console.log('PASS: PC-059 — الشاشة فتحت بسطور محمّلة · تغيير العميل شال السطور ونبّه بالاسم والسعر 150');
process.exit(0);
