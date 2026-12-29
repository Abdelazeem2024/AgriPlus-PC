/**
 * كارت «تكلفة المرتجعات (معكوسة)» — **بيتقاس من الشجرة المرسومة**، مش من نص المصدر.
 *
 * قبل: الحارس الوحيد على الكارت ده كان regex على `Profits.tsx`
 * (`/returnsCost === 0 && unknownCostReturns > 0 ? 'غير معروف'/`) — بيثبت وجود السطر، ومش
 * بيثبت إن الكارت بيرسم «غير معروف». ولو الشرط اتحوّل لدالة مساعدة (سلوك سليم) الحارس يقع،
 * ولو `returnsCost`/`unknownCostReturns` اتحسبوا غلط الحارس يفضل أخضر.
 *
 * اللي بيعمله: بيركّب صفحة `Profits` الحقيقية ببيانات فيها **مرتجع بند بلا تكلفة**
 * (`returnsCost = 0` و`unknownCostReturns = 300`، مقيس على `getProfitSummary` الحقيقية)،
 * ويقرا الكارت من الشجرة: القيمة «غير معروف» والسطر بيسمّي المبلغ.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { collect, textOf } from './helpers/page-harness.mjs';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();
const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-returns-card-'));
const pageSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
const lucideNames = new Set();
for (const m of pageSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
  m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => lucideNames.add(n));
}
const lucide = path.join(dir, 'lucide.js');
fs.writeFileSync(lucide, [...lucideNames].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
const jsxStub = path.join(dir, 'jsx-runtime.js');
fs.writeFileSync(jsxStub,
  "import { __noteProviderValue } from 'react';\n" +
  "export const Fragment = Symbol('Fragment');\n" +
  "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
  "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, "export const Link = () => null;\nexport const NavLink = () => null;\nexport const useNavigate = () => () => {};\nexport const useParams = () => ({});\nexport const useLocation = () => ({ pathname: '/profits', search: '' });\n");
const jspdfStub = path.join(dir, 'jspdf-stub.js');
fs.writeFileSync(jspdfStub, "export function jsPDF() { throw new Error('jsPDF اتنادى'); }\nexport default { jsPDF };\n");
const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\nexport { default as ProfitsPage } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'Profits.tsx'))};`);
const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucide }));
    b.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: router }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsxStub }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsxStub }));
    b.onResolve({ filter: /^jspdf$/ }, () => ({ path: jspdfStub }));
  } }]
});

const OLD = '2026-12-01T09:00:00.000Z';
const P = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: OLD, updatedAt: OLD };
const C = { id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD };
const retWith = (items) => ({ id: 'ret1', customerId: 'c1', customerName: 'عميل', date: '2026-12-01', items, subtotal: 300, total: 300, notes: '', createdAt: OLD });
const RET_UNKNOWN_COST = retWith([{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300 }]);
const RET_KNOWN_COST = retWith([{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }]);
// بيع معروف: ١٠٠٠ إجمالي وتكلفته ٦٠٠ ⇒ الربح المعروف ٤٠٠
const INVOICE_KNOWN = {
  id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-01',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 1000, total: 1000, costAtSale: 600 }],
  subtotal: 1000, discount: 0, total: 1000, notes: '', createdAt: OLD, updatedAt: OLD
};
const base = {
  customers: [C], representatives: [], products: [P], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  trialStart: new Date(Date.now() - 2 * 86400000).toISOString(),
  license: { activated: true, type: 'permanent', machineId: 'A' },
  settings: { name: 'شركة النيل', phone: '', address: '', logo: '', currency: 'ج.م', profitPassword: '' } // مفيش كلمة سر ⇒ البوابة مفتوحة
};

/**
 * كروت الشاشة بالخانات: كل كارت `<div>` فيه `<p>` عنوان و`<p>` قيمة و`<p>` شرح اختياري.
 * العنوان والقيمة والشرح بيتقروا **منفصلين** — «الكارت فيه 300» مش إثبات إن القيمة 300،
 * ممكن يكون الرقم في سطر الشرح (وده اللي كان في النسخة الأولى من الحارس).
 */
function cardsOf(tree) {
  const out = new Map();
  for (const node of collect(tree)) {
    const kids = node && node.props && node.props.children;
    const arr = Array.isArray(kids) ? kids : [kids];
    const ps = arr.filter((c) => c && c.type === 'p');
    if (ps.length < 2) continue;
    const label = textOf(ps[0]).replace(/\s+/g, ' ').trim();
    if (!label) continue;
    const value = textOf(ps[1]).replace(/\s+/g, ' ').trim();
    const note = ps[2] ? textOf(ps[2]).replace(/\s+/g, ' ').trim() : '';
    if (!out.has(label)) out.set(label, { value, note });
  }
  return out;
}

async function renderProfits(returns, invoices = []) {
  const mounted = await mountAppProvider({ bundlePath: outfile, initialData: { ...base, returns, invoices }, dbSave: async () => ({ success: true }) });
  const tree = mounted.mod.ProfitsPage({});
  await mounted.settle(30);
  // البوابة: صفحة الأرباح بتطلب كلمة السر لو الإعداد فيه واحدة. لو ظهرت، بندخلها زي المستخدم.
  // قرار المالك «مفيش كلمة سر افتراضية»: أول فتح = تعيين إجباري بكلمة يختارها المحل (٤ أحرف على الأقل)
  const pass = '24682468';
  const pwInputs = collect(tree).filter((n) => n.type === 'input' && n.props && typeof n.props.onChange === 'function');
  if (pwInputs.length) {
    for (const input of pwInputs) input.props.onChange({ target: { value: pass } });
    await mounted.settle(20);
    const form = collect(mounted.mod.ProfitsPage({})).find((n) => n.type === 'form' && n.props && typeof n.props.onSubmit === 'function');
    assert.ok(form, 'بوابة كلمة السر بلا فورم — الحارس مش قادر يفتح الصفحة');
    await form.props.onSubmit({ preventDefault() {} });
    await mounted.settle(80);
    const after = collect(mounted.mod.ProfitsPage({}));
    const stillGate = after.some((n) => n.type === 'input' && n.props && typeof n.props.onChange === 'function');
    if (stillGate) {
      for (const input of after.filter((n) => n.type === 'input' && n.props && typeof n.props.onChange === 'function')) input.props.onChange({ target: { value: pass } });
      await mounted.settle(20);
      const f2 = collect(mounted.mod.ProfitsPage({})).find((n) => n.type === 'form' && n.props && typeof n.props.onSubmit === 'function');
      if (f2) { await f2.props.onSubmit({ preventDefault() {} }); await mounted.settle(80); }
    }
  }
  if (process.env.GUARD_DEBUG) console.log('نص الصفحة:', textOf(tree).replace(/\s+/g,' ').slice(0, 1200));
  const finalTree = mounted.mod.ProfitsPage({});
  const cards = cardsOf(finalTree);
  return { cards, text: textOf(finalTree).replace(/\s+/g, ' ') };
}

const RET_LABEL = 'تكلفة المرتجعات (معكوسة)';

await test('مرتجع بند بلا تكلفة ⇒ خانة القيمة «غير معروف»، والشرح هو اللي بيسمّي 300.00', async () => {
  const { cards } = await renderProfits([RET_UNKNOWN_COST]);
  const card = cards.get(RET_LABEL);
  assert.ok(card, 'كارت «' + RET_LABEL + '» مش في الشجرة');
  assert.equal(card.value, 'غير معروف', 'خانة قيمة الكارت مش «غير معروف»: ' + card.value);
  assert.ok(card.value !== '0.00 ج.م', 'الكارت لسه بيطبع صفر');
  // الرقم المجهول بيتسمّى في الشرح — والخانة نفسها مش رقم.
  assert.match(card.note, /300[.,]00/, 'سطر الشرح مش بيسمّي 300.00: ' + card.note);
});

await test('مفيش بند معروف ⇒ رقم الربح نفسه «غير معروف»، مش 0.00', async () => {
  const { cards } = await renderProfits([RET_UNKNOWN_COST]);
  const profit = cards.get('صافي الربح');
  assert.ok(profit, 'كارت الربح مش في الشجرة — العناوين: ' + [...cards.keys()].join(' · '));
  assert.equal(profit.value, 'غير معروف', 'رقم الربح نفسه طلع ' + profit.value + ' والمفروض «غير معروف»');
});

await test('مرتجع بتكلفة معروفة ⇒ الكارت بيرجع رقم عادي (الضابط)', async () => {
  const { cards } = await renderProfits([RET_KNOWN_COST]);
  const card = cards.get(RET_LABEL);
  assert.ok(card, 'كارت «' + RET_LABEL + '» مش في الشجرة');
  assert.equal(card.value, '200.00 ج.م', 'خانة القيمة مش 200.00: ' + card.value);
  assert.equal(card.note, '', 'الشرح المفروض فاضي والمرتجع معروف: ' + card.note);
});

// الخطر اللي الحارس الأول ما كانش شايفه: الكارت بيقول «غير معروف» والملخص بيحسب المرتجع
// المجهول صفر في الربح. الفلوس بتطلع رقم غلط والشاشة بتطمّن.
await test('مرتجع مجهول + بيع معروف ⇒ الربح بيقول «الربح المؤكد» وبسمّي المجهول، ومش بيوري رقم الصفر الصامت', async () => {
  const { cards, text } = await renderProfits([RET_UNKNOWN_COST], [INVOICE_KNOWN]);
  const profit = [...cards.entries()].find(([label]) => /الربح/.test(label));
  assert.ok(profit, 'كارت الربح مش في الشجرة — العناوين: ' + [...cards.keys()].join(' · '));
  const [label, card] = profit;
  assert.match(label, /الربح المؤكد/, 'عنوان كارت الربح مش «الربح المؤكد»: ' + label);
  assert.equal(card.value, '400.00 ج.م', 'الربح المؤكد غلط: ' + card.value);
  assert.match(card.note, /300[.,]00/, 'سطر الربح مش بيسمّي المرتجع المجهول: ' + card.note);
  // `netProfit` في الملخص = 100.00 (١٠٠٠ − ٦٠٠ − ٣٠٠ قيمة المرتجع بتكلفة صفر). لو الشاشة
  // عرضت الرقم ده كأنه ربح، يبقى حسبت المجهول صفر. لازم ما يظهرش كربح.
  assert.ok(!/100[.,]00 ج\.م/.test(text), 'الصفحة بتعرض 100.00 (ربح حسب المرتجع المجهول صفر)');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
