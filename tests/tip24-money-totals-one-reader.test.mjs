/**
 * tip24 — إجمالي فلوس واحد لكل سطح، وتكلفة الشراء غير المقروءة مجهولة لا صفر.
 *
 * العطل اللي بيقيسه (مقيس على tip23 قبل الإصلاح):
 * - بطاقة «إجمالي المبيعات» في الداشبورد وإجمالي التقارير وإجماليات كشف الحساب كانت
 *   `reduce((s,i)=>s+i.total,0)` خام: فاتورة إجماليها نص «150-200» كانت تطلّع «ليس رقمًا»
 *   على الشاشة و`"0150-2001000"` على ورق الكشف.
 * - تقرير المبيعات المطبوع كان بيطبع النص الخام في خانة «الصافي».
 * - `getInvoiceCost` كان بيقرا سعر شراء نص غير مقروء صفراً، و`collectUnreadableAmounts`
 *   ما كانش بيشوف الأصناف أصلاً.
 * - «الربح حسب العميل» و«الربح حسب الفاتورة» كانوا بيعرضوا ربح 400 على بند تكلفته غير معروفة
 *   بينما البطاقة فوقهم بتقول الربح غير معروف.
 *
 * القاعدة اللي بيحرسها الاختبار: السجل اللي فيه مبلغ غير مقروء يُستبعد من الإجمالي ويُعدّ
 * (سجلات وحقول) ويُسمّى على نفس السطح؛ والتكلفة غير المعروفة تُوسم «غير معروفة» ولا تُقرأ صفراً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const DAY = '2026-12-09';

let passed = 0, failed = 0;
// الاختبارات هنا async: تجميع + انتظار في الآخر. `try { fn(); }` على دالة async بيطبع ✓
// فوراً ويسيب الـassertions جوّه وعد مش منتظَر — شاهد كاذب (اتصلح ١١ ديسمبر).
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// ── حزمة المحاسبة ───────────────────────────────────────────────────────────
const accPath = path.join(os.tmpdir(), `tip24-acc-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: accPath, logLevel: 'silent'
});
const acc = await import(accPath);
process.on('exit', () => { try { fs.unlinkSync(accPath); } catch { /* ignore */ } });

function product(id, name, purchasePrice, salePrice) {
  return { id, name, purchasePrice, salePrice, currentStock: 50, minStock: 1, unit: 'كيس', category: 'عام', createdAt: DAY };
}
function invoice(id, items, extra = {}) {
  return { id, number: 'INV-' + id, customerId: 'c1', customerName: 'أحمد', date: DAY, createdAt: DAY, items, subtotal: 0, discount: 0, total: 0, ...extra };
}

// ── 1) تكلفة الشراء غير المقروءة: مجهولة، مش صفر ────────────────────────────
// الكنترول بيتثبت بتلات حالات (حكم المالك 21:15): تكلفة وقت البيع مقروءة = معروفة؛ بند بلا
// costAtSale = مجهول مستبعد مسمّى؛ ونص غير مقروء = نفس المجهول. الكنترول القديم كان بيتوقع
// سعر شراء المنتج (fallback) — ده عكس حكم tip25، فاتصلح ومفيش سلوك كود اتغيّر.
test('getInvoiceCost: التكلفة من costAtSale وقت البيع فقط — المقروء معروف، والبلا تكلفة والنص مجهولان', () => {
  const products = [product('p1', 'مبيد', '150-200', 200), product('p2', 'سماد', 100, 'غير محدد')];
  const i1 = invoice('i1', [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400, costAtSale: '150-200' }], { subtotal: 400, total: 400 });
  const i2 = invoice('i2', [{ id: 'l2', productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }], { subtotal: 150, total: 150 });
  const i3 = invoice('i3', [{ id: 'l3', productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 100, total: 100 }], { subtotal: 100, total: 100 });
  // (3) نص غير مقروء → مجهول
  assert.equal(acc.getInvoiceCost(i1, products), 0, 'التكلفة اتقدّرت برقم');
  assert.equal(acc.isLineCostUnknown(i1.items[0], products[0]), true, 'البند ما اتوسمش مجهول');
  // (1) تكلفة وقت البيع مقروءة → معروفة، وسعر شراء المنتج ما بيدخلش
  assert.equal(acc.getInvoiceCost(i2, products), 100, 'التكلفة المعروفة ما اتحسبتش');
  assert.equal(acc.isLineCostUnknown(i2.items[0], products[1]), false, 'الكنترول اتوسم مجهول غلط');
  // (2) بلا costAtSale خالص → مجهول حتى لو المنتج سعره 100
  assert.equal(acc.getInvoiceCost(i3, products), 0, 'بند بلا تكلفة اتقدّر بسعر شراء المنتج');
  assert.equal(acc.isLineCostUnknown(i3.items[0], products[1]), true, 'بند بلا تكلفة ما اتوسمش مجهول');
});

test('getProfitSummary: البند المجهول يُعدّ ويُسمّى، والربح المعروف يستبعده والتكلفة المعروفة تفضل', () => {
  const products = [product('p1', 'مبيد', '150-200', 200), product('p2', 'سماد', 100, 'غير محدد')];
  const i1 = invoice('i1', [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }], { subtotal: 400, total: 400 });
  const i2 = invoice('i2', [{ id: 'l2', productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }], { subtotal: 150, total: 150 });
  const p = acc.getProfitSummary([i1, i2], [], products);
  assert.equal(p.sales, 550);
  assert.equal(p.cost, 100, 'التكلفة المعروفة اتغيّرت: ' + p.cost);
  assert.equal(p.unknownCostLines, 1, 'البند المجهول ما اتعدّش');
  assert.equal(p.knownNetProfit, 50, 'الربح المعروف: 150 − 100 = 50، والاستبعاد للبند المجهول بس');
});

// ── 2) سعر الشراء يُسمّى في collectUnreadableAmounts ────────────────────────
test('collectUnreadableAmounts: products/purchasePrice يتسمّى بنصه الخام، والكنترول المقروء ما يتسمّاش', () => {
  const products = [product('p1', 'مبيد', '150-200', 200), product('p2', 'سماد', 100, 150)];
  const rows = acc.collectUnreadableAmounts([], [], { products });
  assert.equal(rows.length, 1, 'عدد الصفوف: ' + JSON.stringify(rows));
  assert.deepEqual({ table: rows[0].table, field: rows[0].field, raw: rows[0].raw },
    { table: 'products', field: 'purchasePrice', raw: '150-200' });
});

// ── 3) قارئ الإجمالي المشترك ────────────────────────────────────────────────
test('sumMoneyRows: السجل غير المقروء يخرج من الإجمالي ويُعدّ سجلاً وحقلاً', () => {
  const good = invoice('b2', [], { subtotal: 100, total: 100 });
  const bad = invoice('b1', [], { subtotal: 400, total: '150-200' });
  const scope = acc.sumMoneyRows([good, bad], (i) => i.total, acc.invoiceHasUnreadableAmount, acc.countInvoiceUnreadableFields);
  assert.equal(scope.value, 100, 'الإجمالي: ' + scope.value);
  assert.equal(scope.excludedRecords, 1);
  assert.equal(scope.excludedFields, 1);
  const control = acc.sumMoneyRows([good], (i) => i.total, acc.invoiceHasUnreadableAmount, acc.countInvoiceUnreadableFields);
  // إعلان تغيير (١١ ديسمبر): النطاق بقى شايل **السجلات** المستبعدة كمان (`excluded`)، مش العدّ
  // بس — عشان السطح يسمّيها من نفس المصدر اللي عدّها، بدل ما يبني قايمة تانية تفرق عنه.
  assert.deepEqual(control, { value: 100, excludedRecords: 0, excludedFields: 0, excluded: [] });
  assert.equal(scope.excluded.length, 1, 'السجل المستبعد نفسه لازم يبقى في النطاق');
  assert.equal(String(scope.excluded[0].id), 'b1');

  // التسمية بتتولّد من نفس السجلات: الاسم + الخانة + النص المخزَّن.
  const lines = acc.namedExclusionLines(scope.excluded, (i) => 'فاتورة ' + i.number, (i) => acc.collectUnreadableAmounts([i], [], {}));
  assert.deepEqual(lines, ['فاتورة INV-b1 — الصافي: «150-200»'], 'سطر التسمية: ' + JSON.stringify(lines));
  const many = acc.namedExclusionLines(
    [bad, bad, bad, bad, bad], (i) => 'فاتورة ' + i.number, (i) => acc.collectUnreadableAmounts([i], [], {})
  );
  assert.equal(many.length, 4, 'أول ٣ وواحد للباقي');
  assert.equal(many[3], 'و2 غيرهم');
});

// ── حزمة الصفحات: نفس مزوّد التطبيق الحقيقي، بلا Electron ───────────────────
async function buildPages(pageNames, params = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tip24-pages-'));
  const lucideNames = new Set();
  for (const f of pageNames) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', f + '.tsx'), 'utf8');
    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
      m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => lucideNames.add(n));
    }
  }
  const lucideStub = path.join(dir, 'lucide-stub.js');
  fs.writeFileSync(lucideStub, [...lucideNames].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
  const routerStub = path.join(dir, 'router-stub.js');
  fs.writeFileSync(routerStub,
    "export const Link = () => null;\nexport const NavLink = () => null;\n" +
    "export const useNavigate = () => () => {};\n" +
    `export const useParams = () => (${JSON.stringify(params)});\n` +
    "export const useLocation = () => ({ pathname: '/', search: '' });\n");
  const jsxStub = path.join(dir, 'jsx-runtime-stub.js');
  fs.writeFileSync(jsxStub,
    "import { __noteProviderValue } from 'react';\n" +
    "export const Fragment = Symbol('Fragment');\n" +
    "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
    "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
  const entry = path.join(dir, 'entry.js');
  fs.writeFileSync(entry, [
    `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src/store/AppContext.tsx'))};`,
    ...pageNames.map((f) => `export { default as ${f}Page } from ${JSON.stringify(path.join(ROOT, 'src/pages', f + '.tsx'))};`)
  ].join('\n'));
  const outfile = path.join(dir, 'pages.cjs');
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
    plugins: [{
      name: 'stubs',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: path.join(ROOT, 'tests/helpers/react-stub.cjs'), external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: path.join(ROOT, 'tests/helpers/react-stub.cjs'), external: true }));
        build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucideStub }));
        build.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: routerStub }));
        build.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsxStub }));
        build.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsxStub }));
      }
    }]
  });
  return outfile;
}

// ── شبكة التقاط الورق ──────────────────────────────────────────────────────
// كل مونتاج بيركّب `window` جديد و`electronAPI` جديد، فالستَب على كائن واحد بيضيع مع أول
// مونتاج بعده — وده اللي خلّى «الورق مافيهوش حاجة» يطلع على تيست شايف الصفحة. الغلاف هنا
// بيلحق أي `electronAPI` جديد ويحطّ قناتَي الورق (تصدير/طباعة) على نفس المصفوفة.
const papers = [];
(() => {
  let cur;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    get() { return cur; },
    set(w) {
      cur = w;
      if (!w) return;
      let api;
      Object.defineProperty(w, 'electronAPI', {
        configurable: true,
        get() { return api; },
        set(v) {
          api = v;
          if (api && typeof api === 'object') {
            api.exportHtmlToPdf = async (h) => { papers.push(h); return { success: true, path: '/tmp/report.pdf' }; };
            api.printHtmlReport = async (h) => { papers.push(h); return { success: true }; };
          }
        }
      });
    }
  });
})();
const { mountAppProvider } = await import(path.join(ROOT, 'tests/helpers/app-context-harness.mjs'));
const { textOf } = await import(path.join(ROOT, 'tests/helpers/page-harness.mjs'));

const productsB = [product('p1', 'مبيد', 150, 200), product('p2', 'سماد', 100, 150)];
const b1 = invoice('b1', [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }], { subtotal: 400, total: '150-200' });
const b2 = invoice('b2', [{ id: 'l2', productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 100, total: 100 }], { subtotal: 100, total: 100 });
const settings = { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '1234', hasProfitPassword: true };
const license = { activated: false, type: 'trial', machineId: '' };
function dataWith(products, invoices, collections = []) {
  return {
    customers: [{ id: 'c1', name: 'أحمد', phone: '0100', address: '', openingBalance: 0, createdAt: DAY }],
    representatives: [], products, invoices, collections, returns: [], stockReceipts: [], inventoryLayers: [],
    representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings, license, auditLogs: [], trialStart: DAY
  };
}
const col = [{ id: 'col1', invoiceId: 'b2', customerId: 'c1', customerName: 'أحمد', date: DAY, amount: 100, method: 'نقدي' }];

function buttons(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => buttons(n, out)); return out; }
  if (node.props) {
    if (typeof node.props.onClick === 'function') out.push(node.props);
    if (node.props.children) [].concat(node.props.children).forEach((c) => buttons(c, out));
  }
  return out;
}
function labelOf(p) {
  const flat = [];
  (function walk(n) {
    if (n == null) return;
    if (typeof n === 'string' || typeof n === 'number') { flat.push(String(n)); return; }
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.props && n.props.children) [].concat(n.props.children).forEach(walk);
  })(p.children);
  return flat.join(' ').replace(/\s+/g, ' ').trim();
}

// ── 4) الداشبورد ────────────────────────────────────────────────────────────
{
  const bundlePath = await buildPages(['Dashboard']);
  const m = await mountAppProvider({ bundlePath, initialData: dataWith(productsB, [b1, b2], col), dbSave: async () => ({ success: true }) });
  m.stub.__beginRender('page:Dashboard');
  const txt = textOf(m.mod.DashboardPage({})).replace(/\s+/g, ' ');

  test('الداشبورد: إجمالي المبيعات رقم (١٠٠) مش «ليس رقمًا»، والفاتورة المستبعدة مسمّاة', () => {
    // نطاق هذا البند: الإجماليات والورق. خانات الصفوف المفردة (قائمة آخر الفواتير) بند تالٍ.
    const card = txt.slice(txt.indexOf('إجمالي المبيعات'), txt.indexOf('إجمالي المبيعات') + 40);
    assert.ok(!card.includes('ليس رقمًا'), 'البطاقة: ' + card);
    assert.ok(card.includes('100.00 ج.م'), 'قيمة البطاقة: ' + card);
    assert.ok(/1 فاتورة مستبعدة/.test(txt), 'الاستبعاد ما اتسمّاش');
    assert.ok(/حقل مبلغ غير مقروء/.test(txt), 'عدد الحقول ما اتقالش');
  });
}

// ── 5) التقارير: الشاشة والورق ──────────────────────────────────────────────
{
  const bundlePath = await buildPages(['Reports']);
  const m = await mountAppProvider({ bundlePath, initialData: dataWith(productsB, [b1, b2], col), dbSave: async () => ({ success: true }) });
  m.stub.__beginRender('page:Reports');
  const tree = m.mod.ReportsPage({});
  const txt = textOf(tree).replace(/\s+/g, ' ');

  test('التقارير: إجمالي المبيعات رقم (١٠٠) والاستبعاد مسمّى على الشاشة', () => {
    const card = txt.slice(txt.indexOf('إجمالي المبيعات'), txt.indexOf('إجمالي المبيعات') + 40);
    assert.ok(!card.includes('ليس رقمًا'), 'البطاقة: ' + card);
    assert.ok(card.includes('100.00 ج.م'), 'الإجمالي: ' + card);
    assert.ok(/1 فاتورة مستبعدة/.test(txt));
  });

  test('تقرير المبيعات المطبوع: خانة الصافي «150-200» بين علامتين، وبلوك ملاحظات بيسمّي المستبعد', async () => {
    // tip30-طباعة: الورق بقى يروح للعملية الرئيسية عبر `electronAPI`، مش `window.open`
    // (اللي كان مرفوضاً في النسخة المغلّفة فزرار الطباعة ما كانش بيطبع). الالتقاط من
    // `papers` (شبكة الالتقاط فوق) وبندوّر على ورقة التقرير نفسها — الورق بيتبني بعد سلسلة
    // وعود، فالانتظار على العدد مش على الورقة بيخلط ورق تقرير بورق كشف.
    const before = papers.length;
    const btn = buttons(tree).find((b) => labelOf(b).includes('PDF'));
    assert.ok(btn, 'مافيش زر PDF');
    await btn.onClick({ preventDefault() {}, stopPropagation() {} });
    let html = '';
    for (let i = 0; i < 200 && !html; i++) {
      html = papers.slice(before).find((h) => h.includes('تقرير المبيعات')) || '';
      if (!html) await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(html.length > 1000, 'الورق مافيهوش حاجة');
    const rows = (html.match(/<tr[\s\S]*?<\/tr>/g) || []).map((r) => r.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'));
    const rowB1 = rows.find((r) => r.includes('INV-b1'));
    assert.ok(rowB1, 'صف الفاتورة مش موجود');
    assert.ok(rowB1.includes('«150-200»'), 'الخانة: ' + rowB1);
    assert.ok(!/\|150-200\|/.test(rowB1), 'النص لسه بيتطبع كأنه رقم');
    const paper = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    assert.ok(/فاتورة مستبعدة من إجمالي المبيعات/.test(paper), 'الملاحظات ما فيهاش الاستبعاد');
  });
}

// ── 6) كشف الحساب المطبوع ───────────────────────────────────────────────────
{
  const bundlePath = await buildPages(['CustomerStatement'], { id: 'c1' });
  const m = await mountAppProvider({ bundlePath, initialData: dataWith(productsB, [b1, b2], col), dbSave: async () => ({ success: true }) });
  // نفس شبكة الالتقاط. بننتظر ورقة الكشف بالاسم (عنوانها «كشف حساب») — ورقة التقرير اللي
  // قبلها ممكن توصل متأخرة، والانتظار على العدد بيخلط الاتنين.
  const before = papers.length;
  m.stub.__beginRender('page:CustomerStatement');
  const tree = m.mod.CustomerStatementPage({});
  const btn = buttons(tree).find((b) => labelOf(b).includes('تصدير PDF'));
  const screenTxt = textOf(tree).replace(/\s+/g, ' ');

  test('كشف الحساب على الشاشة: الفاتورة المستبعدة ظاهرة برقمها ونصها المخزَّن، مش عدّ بس', () => {
    assert.ok(screenTxt.includes('INV-b1'), 'رقم الفاتورة مش على الشاشة');
    assert.ok(screenTxt.includes('«150-200»'), 'النص المخزَّن مش على الشاشة');
    // الاسم على الشاشة = صف الفاتورة نفسها (رقمها + نصها)، مش عدّ في لافتة فوق.
    assert.ok(/فاتورة بيع INV-b1 — مبلغها غير مقروء/.test(screenTxt), 'صف الفاتورة ما اتسمّاش على الشاشة');
    // الشاشة والورق بنفس الكلام من نفس المصدر: «مش محسوم» و«المتبقي المعروف».
    assert.ok(/مش محسوم/.test(screenTxt), 'التحفّظ مش على الشاشة');
    assert.ok(/المتبقي المعروف/.test(screenTxt), 'خانة الرصيد على الشاشة لسه «الحالي» مع مستند مجهول');
  });

  test('كشف الحساب المطبوع: إجمالي «ما أخذ» رقم 100.00 ج.م مش «0150-2001000»، ومعه سطر استبعاد', async () => {
    assert.ok(btn, 'مافيش زر تصدير');
    await btn.onClick({ preventDefault() {}, stopPropagation() {} });
    let html = '';
    for (let i = 0; i < 200 && !html; i++) {
      html = papers.slice(before).find((h) => h.includes('كشف حساب')) || '';
      if (!html) await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(html.length > 1000, 'الورق مافيهوش حاجة');
    const vals = [...html.matchAll(/<span class="balance-item-label">([^<]*)<\/span>\s*<span class="balance-item-value[^"]*">([^<]*)<\/span>/g)]
      .map((mm) => mm[1] + '=' + mm[2]);
    const debit = vals.find((v) => v.includes('ما أخذ'));
    // قاعدة الورق (حكم المالك، 11 ديسمبر): أرقام لاتينية + العملة على كل سطح مطبوع،
    // وكروت الملخص كانت «١٠٠٫٠٠» عربي-هندي بلا وحدة.
    assert.ok(debit && debit.includes('100.00 ج.م'), 'إجمالي المدين: ' + vals.join(' | '));
    assert.ok(!/0150-200/.test(html), 'النص لسه بيتلزق في الرقم');
    assert.ok(/سجل مستبعد من إجماليات الكشف/.test(html.replace(/<[^>]+>/g, ' ')), 'سطر الاستبعاد مش على الورق');
    // حكم المالك (١١ ديسمبر): أي ورقة بتستبعد حاجة لازم تطبعها بنصها المخزَّن **وباسمها**.
    // الورقة اللي بتقول «فيه سجل مستبعد» وتسيب مكانه فاضي بتوصل للعميل وما حدش يعرف هي أنهي فاتورة.
    const stRows = (html.match(/<tr[\s\S]*?<\/tr>/g) || []).map((r) => r.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'));
    const badRow = stRows.find((r) => r.includes('INV-b1'));
    assert.ok(badRow, 'صف الفاتورة المستبعدة مش مطبوع على الكشف');
    assert.ok(badRow.includes('«150-200»'), 'الصف مطبوع بلا النص المخزَّن: ' + badRow);
    const paperTxt = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    assert.ok(/فاتورة INV-b1 — الإجمالي: «150-200»/.test(paperTxt), 'الملاحظة ما سمّتش الفاتورة بنصها');
    // عمود الرصيد: الصف المجهول ما يطبعش رقم كأنه محسوب — يقول «بعد مستند غير معروف (X)»،
    // نفس نمط كشف المندوب. والتحفّظ وخانة «المتبقي» يتولّدوا من نفس الداتا.
    assert.ok(/بعد مستند غير معروف \(/.test(paperTxt), 'عمود الرصيد ما وسمش الصف المجهول');
    assert.ok(/المتبقي المعروف/.test(paperTxt), 'خانة المتبقي ما اتحفّظتش');
    assert.ok(/مش محسوم/.test(paperTxt), 'التحفّظ مش على الورق');
  });
}

// ── 7) شاشة الأرباح: الجدولان يخضعان لقاعدة البطاقة ─────────────────────────
{
  const productsA = [product('p1', 'مبيد', '150-200', 200), product('p2', 'سماد', 100, 'غير محدد')];
  // i1 بندها بلا costAtSale (مجهول)، وi2 تكلفتها وقت البيع مقروءة 100 — فالعدّ المتوقع مجهول واحد،
  // والتكلفة المعروفة بتفضل في الصف (كانت i2 كمان بلا تكلفة فبتتعدّ مجهولة، والعدّ 2 هو الصح).
  const i1 = invoice('i1', [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 200, total: 400 }], { subtotal: 400, total: 400 });
  const i2 = invoice('i2', [{ id: 'l2', productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }], { subtotal: 150, total: 150 });
  const bundlePath = await buildPages(['Profits'], { id: 'c1' });
  const m = await mountAppProvider({ bundlePath, initialData: dataWith(productsA, [i1, i2]), dbSave: async () => ({ success: true }) });
  m.env.win.electronAPI.authVerifyProfitPassword = async () => ({ valid: true });
  m.stub.__beginRender('page:Profits');
  let t = m.mod.ProfitsPage({});
  const pw = [];
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.props) {
      if (n.props.type === 'password' && typeof n.props.onChange === 'function') pw.push(n.props);
      if (n.props.children) [].concat(n.props.children).forEach(walk);
    }
  })(t);
  pw[0].onChange({ target: { value: '1234' } });
  m.stub.__beginRender('page:Profits');
  t = m.mod.ProfitsPage({});
  const forms = [];
  (function walk2(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk2);
    if (n.props) {
      if (typeof n.props.onSubmit === 'function') forms.push(n.props);
      if (n.props.children) [].concat(n.props.children).forEach(walk2);
    }
  })(t);
  await forms[0].onSubmit({ preventDefault() {} });
  await m.settle(60);
  m.stub.__beginRender('page:Profits');
  const txt = textOf(m.mod.ProfitsPage({})).replace(/\s+/g, ' ');
  const customerRow = txt.slice(txt.indexOf('الربح حسب العميل'), txt.indexOf('الربح حسب الفاتورة'));
  const invoiceRow = txt.slice(txt.indexOf('الربح حسب الفاتورة'));

  test('الربح حسب العميل: بند تكلفته غير معروفة يطلع «غير معروف» مش 400 ولا هامش كامل', () => {
    assert.ok(customerRow.includes('غير معروف'), 'الصف: ' + customerRow.slice(0, 160));
    assert.ok(!/400\.00\s*ج\.م\s*الربح حسب الفاتورة/.test(customerRow), 'لسه بيعرض 400 كربح');
    assert.ok(/1 بند تكلفته غير معروفة/.test(customerRow), 'البند ما اتسمّاش — الصف: ' + customerRow.slice(0, 300));
  });

  test('الربح حسب الفاتورة: التكلفة «غير معروفة» والربح «غير معروف» والنسبة «—»', () => {
    assert.ok(/غير معروفة/.test(invoiceRow), 'التكلفة: ' + invoiceRow.slice(0, 200));
    assert.ok(/غير معروف/.test(invoiceRow));
    assert.ok(!/400\.00\s*ج\.م\s*—/.test(invoiceRow), 'لسه بيطلع ربح 400');
  });
}

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
