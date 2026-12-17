/**
 * tip25 — زر «؟» في صف المسودة: ضغطة واحدة، وإيه اللي بيحصل للخانة والصف والإجمالي.
 *
 * الحكم (المالك، 10 ديسمبر): الضغطة تصريح صريح إن المالك ما يعرفش التكلفة، فالرقم يروح.
 * ورفع الوسم ما بيرجّعش رقم قديم صامتاً: الخانة تفضل فاضية والمكتوب في التلميح «الرقم اتمسح — اكتبه تاني».
 *
 * التست بيدوس الزر فعلاً (بينادي onClick اللي في الشجرة)، وبيقرأ حالة المسودة من hooks المكوّن،
 * وبيرسم نفس الحالة من أول عشان يشوف الصف — لأن بديل React في التستات بيخزّن useMemo بلا deps.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tip25btn-'));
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
const outfile = path.join(ROOT, `.tip25btn-${process.pid}.cjs`);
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

const docWith = (item) => ({
  id: 'd1', docNumber: 'OPN-1', status: 'draft', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat',
  items: [{ id: '1', productId: 'p1', productName: 'سكر', unit: 'كيس', quantity: 10, supplierCompany: 'غير محدد', representativeName: 'غير محدد', ...item }],
  groups: [], notes: ''
});
const seam = { screen: 'wizard', step: 2, draft: docWith({ unitCost: 150, costUnknown: false }) };
// كل مكوّن بيترسم في نطاق hooks خاص بيه: نفس المكوّن بنفس الحالة بالظبط، من غير ما نعيد تركيب
// المزوّد. (بديل React في التستات بيخزّن useMemo بلا deps، فإعادة رسم نفس النطاق بترجّع صفوف قديمة.)
function renderIn(scope, seamObj) { m.stub.__beginRender(scope); return m.mod.OpeningInventoryModal({ onClose() {}, testSeam: { financialUnlocked: true, ownerCostAck: true, ...seamObj } }); }
function render() { return renderIn('modal', seam); }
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
const rowText = (tree) => find(tree, n => String(n.type) === 'tr').map(r => text(r.props.children).replace(/\s+/g, ' ').trim()).find(x => x.includes('سكر')) || '';
// بند ٣٩: خانة التكلفة بقت `NumberInput` — النوع `number` اتشال منها (كان المتصفح هو اللي بيقرا)،
// والقيمة الرقمية هي prop المكوّن. الموقع بقى بالـ`fieldLabel`، والمعنى زي ما هو:
// الرقم 150 ظاهر في الخانة قبل الضغط، ومش ظاهر بعدها.
const numberInputs = (tree) => find(tree, n => n.props && (n.props.type === 'number' || typeof n.props.fieldLabel === 'string')).map(i => i.props.value);
// المختار لازم يكون مسودة المستند نفسها: كل كائن حالة فيه items ومعه docNumber/status.
// الاختيار القديم كان بياخد أول كائن فيه items — وده ممكن يبقى مصفوفة بنود مش المسودة.
const draftState = (scope = 'modal') => {
  const arr = m.stub.__scopes().get(scope) || [];
  const hits = arr.filter(x => x && typeof x === 'object' && Array.isArray(x.items) && (x.docNumber !== undefined || x.status !== undefined));
  if (hits.length !== 1) throw new Error('مسودة المستند مش وحيدة في النطاق: ' + hits.length);
  return hits[0];
};
// إجمالي شريط الملخص كما يُرسم — الرقم اللي المحل بيقراه، مش مجموع الصف وحده.
const summaryText = (tree) => {
  const hits = find(tree, n => /إجمالي التكلفة/.test(text(n.props && n.props.children)));
  if (!hits.length) return '';
  // أطول نص = الشريط كامل (العنوان + الرقم + الشارة)، مش العنصر اللي فيه العنوان لوحده.
  const widest = hits.map(h => text(h.props.children)).sort((a, b) => b.length - a.length)[0];
  // الشريط كامل فيه نصوص تانية (شرح النموذج) — نقصّ من عند العنوان 45 حرفاً: العنوان + الرقم + الشارة.
  const at = widest.indexOf('إجمالي التكلفة');
  return widest.slice(at, at + 45).replace(/\s+/g, ' ').trim();
};

const before = render();
const summaryBefore = summaryText(before);
test('قبل الضغط: السطر فيه 150 — الخانة 150، وإجمالي الصف ١٥٠٠، وشريط الملخص ١٥٠٠ (مش «غير معروفة»)', () => {
  assert.ok(numberInputs(before).includes(150), 'خانة التكلفة: ' + JSON.stringify(numberInputs(before)));
  assert.match(rowText(before), /1,500\.00/, 'إجمالي الصف: ' + rowText(before));
  assert.match(summaryBefore, /1,500\.00/, 'شريط الملخص قبل الضغط: ' + summaryBefore);
  assert.doesNotMatch(summaryBefore, /المعروفة|غير معروفة/, 'شريط الملخص بيقول «معروفة» وفيه سطر مجهول: ' + summaryBefore);
  assert.doesNotMatch(rowText(before), /غير معروفة/, 'الصف بيقول مجهول وفيها رقم: ' + rowText(before));
});

const btn = find(before, n => typeof n.props.title === 'string' && n.props.title.includes('تعيين التكلفة'))[0];
btn.props.onClick();
await m.settle(40);
m.pump();

test('بعد الضغط: المسودة بقت {unitCost:null, costUnknown:true} — الرقم اتمسح فعلاً', () => {
  const item = draftState().items[0];
  assert.equal(item.unitCost, null, 'الرقم لسه في المسودة: ' + JSON.stringify(item));
  assert.equal(item.costUnknown, true, 'الوسم ما اتوضعش: ' + JSON.stringify(item));
});

const afterSeam = { ...seam, draft: draftState() };
const after = renderIn('modal-after', afterSeam);
const summaryAfter = summaryText(after);
test('بعد الضغط (رسم جديد لنفس الحالة): الخانة فاضية، الصف «غير معروفة»، وشريط الملخص اتنقل من ١٥٠٠ لـ٠ + عدّاد', () => {
  assert.ok(!numberInputs(after).includes(150), 'الرقم لسه معروض: ' + JSON.stringify(numberInputs(after)));
  assert.match(rowText(after), /غير معروفة/, 'الصف: ' + rowText(after));
  assert.match(summaryAfter, /المعروفة/, 'شريط الملخص لسه بيقول إجمالي التكلفة كأن كل حاجة معروفة: ' + summaryAfter);
  assert.match(summaryAfter, /0[٫.]00/, 'شريط الملخص مش بيقول صفر بعد مسح الرقم: ' + summaryAfter);
  assert.doesNotMatch(summaryAfter, /1,500\.00/, 'شريط الملخص لسه بيعدّ الرقم الممسوح: ' + summaryAfter);
  assert.notEqual(summaryAfter, summaryBefore, 'شريط الملخص ما اتغيّرش بعد الضغط');
  const btn2 = find(after, n => typeof n.props.title === 'string' && n.props.title.includes('الرقم اتمسح'))[0];
  assert.ok(btn2, 'التلميح مش بيقول إن الرقم اتمسح');
});

test('الضغط التاني بيرفع الوسم وبيسيب الخانة فاضية — مفيش استرجاع صامت لرقم قديم', () => {
  const btn2 = find(after, n => typeof n.props.title === 'string' && n.props.title.includes('الرقم اتمسح'))[0];
  btn2.props.onClick();
  const item = draftState('modal-after').items[0];
  assert.equal(item.costUnknown, false, 'الوسم ما اترفعش: ' + JSON.stringify(item));
  assert.equal(item.unitCost, null, 'الرقم رجع لوحده: ' + JSON.stringify(item));
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
