/**
 * tip25 — عنوان الإجمالي في شريط ملخص خطوة الإدخال: بيقول «المعروفة» في اسمه لما فيه بند مجهول.
 *
 * الحكم (المالك، 10 ديسمبر): عنوان «إجمالي التكلفة» فوق رقم ٠٫٠٠ ج.م بيقرأ كأن البضاعة ما لهاش
 * تكلفة. لما فيه بنود مجهولة، العنوان يبقى «إجمالي التكلفة المعروفة». لما مفيش مجهول، يفضل زي ما هو.
 * الرقم نفسه ما بيتغيّرش — الغلط في الاسم مش في الحساب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const DAY = '2026-12-09';
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tip25lbl-'));
const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');
const modalSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'OpeningInventoryModal.tsx'), 'utf8');
const iconNames = new Set();
for (const mm of modalSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
  mm[1].split(',').map(x => x.trim()).filter(Boolean).forEach(n => iconNames.add(n));
}
const lucide = path.join(dir, 'lucide.js');
fs.writeFileSync(lucide, [...iconNames].map(n => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, "export const Link=()=>null;export const NavLink=()=>null;export const useNavigate=()=>({});export const useParams=()=>({});export const useLocation=()=>({pathname:'/',search:''});\n");
const jsx = path.join(dir, 'jsx.js');
fs.writeFileSync(jsx, "import { __noteProviderValue } from 'react';\nexport const Fragment=Symbol('Fragment');\nexport function jsx(type,props){const p=props||{};if(type&&type.__isProvider){type.__ctx._value=p.value;__noteProviderValue(p.value);}return {type,props:p};}\nexport const jsxs=jsx;export const jsxDEV=jsx;\n");
const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\nexport { default as OpeningInventoryModal } from ${JSON.stringify(path.join(ROOT, 'src', 'components', 'OpeningInventoryModal.tsx'))};\n`);
const outfile = path.join(ROOT, `.tip25lbl-${process.pid}.cjs`);
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
    b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucide }));
    b.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: router }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsx }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsx }));
  } }]
});
process.on('exit', () => { try { fs.unlinkSync(outfile); } catch { /* ignore */ } });

const { mountAppProvider } = await import(path.join(ROOT, 'tests', 'helpers', 'app-context-harness.mjs'));
const products = [{ id: 'p1', name: 'سكر', purchasePrice: 250, salePrice: 300, currentStock: 0, minStock: 0, unit: 'كيس', category: 'عام', createdAt: DAY }];
const m = await mountAppProvider({
  bundlePath: outfile,
  initialData: { products, settings: { openingCostSelfEntryAckAt: '2026-12-09', name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: false }, openingInventoryDocs: [] },
  dbSave: async () => ({ success: true })
});

const line = (over) => ({ id: String(Math.random()).slice(2, 8), productId: 'p1', productName: 'سكر', unit: 'كيس', quantity: 10, supplierCompany: 'غير محدد', representativeName: 'غير محدد', ...over });
const docWith = (items) => ({
  id: 'd1', docNumber: 'OPN-1', status: 'draft', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat',
  items, groups: [], notes: ''
});
function renderIn(scope, seamObj) { m.stub.__beginRender(scope); return m.mod.OpeningInventoryModal({ onClose() {}, testSeam: { financialUnlocked: true, ownerCostAck: true, ...seamObj } }); }
function find(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) { n.forEach(x => find(x, pred, out)); return out; }
  if (n.props) { if (pred(n)) out.push(n); if (n.props.children) [].concat(n.props.children).forEach(c => find(c, pred, out)); }
  return out;
}
function text(n) {
  if (n == null) return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(text).join('');
  if (n.props) return text(n.props.children);
  return '';
}
// عنوان الإجمالي = العنصر اللي نصه بيبدأ بـ«إجمالي التكلفة»، مع النص اللي جنبه في نفس الخانة.
function totalCell(tree) {
  const label = find(tree, n => typeof n.props.children === 'string' && /^\s*إجمالي التكلفة/.test(n.props.children))[0];
  if (!label) return null;
  const box = find(tree, n => n.props && Array.isArray(n.props.children) && n.props.children.includes(label))[0];
  return { label: text(label.props.children).replace(/\s+/g, ' ').trim(), cell: text(box ? box.props.children : label.props.children).replace(/\s+/g, ' ').trim(), tree };
}

const unknownSeam = { screen: 'wizard', step: 2, draft: docWith([line({ unitCost: null, costUnknown: true }), line({ unitCost: 200, costUnknown: false })]) };
const knownSeam = { screen: 'wizard', step: 2, draft: docWith([line({ unitCost: 150, costUnknown: false })]) };

const withUnknown = totalCell(renderIn('lbl-unknown', unknownSeam));
test('سطر مجهول موجود: العنوان «إجمالي التكلفة المعروفة»', () => {
  assert.ok(withUnknown, 'مفيش عنوان إجمالي في الشريط');
  assert.equal(withUnknown.label, 'إجمالي التكلفة المعروفة:', 'العنوان: ' + withUnknown.label);
});

test('والرقم اللي تحت العنوان هو القيمة المعروفة بس (٢٬٠٠٠ من السطر المكتوب، من غير المجهول)', () => {
  assert.match(withUnknown.cell, /2,000\.00/, 'الخانة: ' + withUnknown.cell);
  assert.match(text(withUnknown.tree), /1 بند بتكلفة غير معروفة/, 'الشارة مش موجودة في الشريط');
});

const allKnown = totalCell(renderIn('lbl-known', knownSeam));
test('مفيش مجهول: العنوان يفضل «إجمالي التكلفة» — من غير كلمة «المعروفة»', () => {
  assert.ok(allKnown, 'مفيش عنوان إجمالي في الشريط');
  assert.equal(allKnown.label, 'إجمالي التكلفة:', 'العنوان: ' + allKnown.label);
});


// ── التلات عناوين الباقية + كارت المستند المعتمد (حكم المالك: نفس القانون على الأربعة) ──
const docUnknown = docWith([line({ unitCost: null, costUnknown: true }), line({ unitCost: 200 })]);
const docKnown = docWith([line({ unitCost: 200 })]);
const s3 = renderIn('lbl-s3', { screen: 'wizard', step: 3, draft: docUnknown });
const s3k = renderIn('lbl-s3k', { screen: 'wizard', step: 3, draft: docKnown });
const s4 = renderIn('lbl-s4', { screen: 'wizard', step: 4, draft: docUnknown });
const s4k = renderIn('lbl-s4k', { screen: 'wizard', step: 4, draft: docKnown });
const labelOf = (tree, re) => {
  const el = find(tree, n => typeof n.props.children === 'string' && re.test(n.props.children))[0];
  return el ? el.props.children.replace(/\s+/g, ' ').trim() : '';
};

test('خطوة المراجعة (:1729): «القيمة الإجمالية بالتكلفة المعروفة» لما فيه مجهول', () => {
  assert.equal(labelOf(s3, /^القيمة الإجمالية بالتكلفة/), 'القيمة الإجمالية بالتكلفة المعروفة');
});

test('خطوة المراجعة بلا مجهول: «القيمة الإجمالية بالتكلفة» بلا زيادة', () => {
  assert.equal(labelOf(s3k, /^القيمة الإجمالية بالتكلفة/), 'القيمة الإجمالية بالتكلفة');
});

test('الملخص النهائي (:1927): «القيمة بالتكلفة المعروفة» لما فيه مجهول', () => {
  assert.equal(labelOf(s4, /^القيمة بالتكلفة/), 'القيمة بالتكلفة المعروفة');
});

test('الملخص النهائي بلا مجهول: «القيمة بالتكلفة» بلا زيادة', () => {
  assert.equal(labelOf(s4k, /^القيمة بالتكلفة/), 'القيمة بالتكلفة');
});

// كارت المستند المعتمد: مخزَّن 0 (بناء قديم) وسطوره 150×10 (تكلفة **معروفة**) + سطر مجهول
// → recalc 1500. السطر الأول كان `costUnknown: true` قبل قانون «الوسم غلاب» (11 ديسمبر)،
// وبقى بعد القانون ده رقم مخزَّن جنب وسم = مجهول، فكان بيصفّر المحسوب ويشيل سطر الاختلاف
// اللي التست ده بيقيسه. الفيكستشر بقى معروف عشان التست يقيس اللي اسمه بيقوله: الكارت
// بيعرض المحسوب مش المخزَّن.
const approvedDoc = {
  id: 'd1', docNumber: 'OPN-1', status: 'approved', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat',
  items: [line({ unitCost: 150, costUnknown: false }), line({ unitCost: null, costUnknown: true })],
  groups: [], notes: '', itemCount: 2, totalQuantity: 20, totalValuedAmount: 0, unknownCostCount: 1
};
const m2 = await mountAppProvider({
  bundlePath: outfile,
  initialData: { products, settings: { openingCostSelfEntryAckAt: '2026-12-09', name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: false }, openingInventoryDocs: [approvedDoc] },
  dbSave: async () => ({ success: true })
});
m2.stub.__beginRender('card');
const cardTree = m2.mod.OpeningInventoryModal({ onClose() {}, testSeam: { screen: 'approved', financialUnlocked: true, ownerCostAck: true } });

test('الكارت: العنوان «إجمالي قيمة بضاعة أول المدة المعروفة»', () => {
  assert.equal(labelOf(cardTree, /^إجمالي قيمة بضاعة أول المدة/), 'إجمالي قيمة بضاعة أول المدة المعروفة');
});

test('الكارت: الرقم هو المحسوب من السطور (1,500.00) مش المخزَّن (0.00)', () => {
  const card = find(cardTree, n => n.props && n.props['data-approved-value-card'] === '1')[0];
  assert.ok(card, 'مفيش كارت');
  const t = text(card.props.children).replace(/\s+/g, ' ');
  assert.match(t, /1,500\.00/, 'الكارت: ' + t);
});

test('الكارت: بيسمّي الاختلاف بين المخزَّن والمحسوب', () => {
  const diff = find(cardTree, n => n.props && n.props['data-approved-value-diff'] === '1')[0];
  assert.ok(diff, 'مفيش سطر اختلاف');
  const t = text(diff.props.children).replace(/\s+/g, ' ');
  assert.match(t, /المخزَّن عند الاعتماد كان 0\.00/, t);
  assert.match(t, /المحسوب من السطور 1,500\.00/, t);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
