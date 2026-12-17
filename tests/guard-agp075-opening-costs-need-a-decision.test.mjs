/**
 * AGP-075 (قرار المالك ١٥ ديسمبر): «بلا كلمة أرباح، تكاليف أول المدة مفتوحة افتراضياً».
 *
 * القرار: الشاشة ما بتشتغلش قبل ما المالك يقرر — إما يضبط كلمة سر الأرباح (المسار الطبيعي)،
 * أو يقرّ إنه المالك وبيدخل المخزون بنفسه دلوقتي، والإقرار بيتسجّل في سطر التدقيق.
 * بعد الإقرار التكاليف تفضل مكشوفة في الشاشة دي بس.
 *
 * الحارس بيرسم الشاشة فعلاً (نفس المكوّن اللي الشاشة بتركّبه) وبيدوس الأزرار، وبيقرا الحفظة
 * اللي راحت للقاعدة (settings + سطر التدقيق) مش نص في الكود.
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
async function atest(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp075-'));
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
const outfile = path.join(ROOT, `.agp075-${process.pid}.cjs`);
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

const mount = async (settings) => {
  const m = await mountAppProvider({
    bundlePath: outfile,
    initialData: { products, settings, openingInventoryDocs: [] },
    dbSave: async () => ({ success: true })
  });
  return m;
};
const find = (n, pred, out = []) => {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) { n.forEach(x => find(x, pred, out)); return out; }
  if (n.props) { if (pred(n)) out.push(n); if (n.props.children) [].concat(n.props.children).forEach(c => find(c, pred, out)); }
  return out;
};
const text = (n) => {
  if (n == null) return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(text).join('');
  if (n.props) return text(n.props.children);
  return '';
};
const render = (m) => {
  m.stub.__beginRender('modal');
  return m.mod.OpeningInventoryModal({ onClose() {}, testSeam: { screen: 'wizard', step: 1 } });
};
const byText = (tree, label) => find(tree, n => typeof n.type === 'string' && n.type === 'button' && text(n.props && n.props.children).includes(label))[0];

// ── (١) مفيش كلمة سر ومفيش إقرار ⇒ الشاشة بتسأل، والجداول مش ظاهرة
const noPass = { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: false };
const m1 = await mount(noPass);
let tree1 = render(m1);
await test('١) بلا كلمة سر: الشاشة بتعرض القرارين قبل أي شغل', () => {
  assert.ok(byText(tree1, 'اضبط كلمة سر الأرباح'), 'زرار ضبط كلمة السر مش موجود');
  assert.ok(byText(tree1, 'أنا المالك وبدخل المخزون بنفسي دلوقتي'), 'زرار الإقرار مش موجود');
});
await test('٢) والشاشة نفسها (بنود/تكاليف) مش مفتوحة قبل القرار', () => {
  const t = text(tree1);
  assert.equal(/إجمالي التكلفة|أضف بنداً|سعر التكلفة/.test(t), false, 'الشاشة اتفتحت قبل القرار: ' + t.slice(0, 160));
});

// ── (٢) الإقرار ⇒ بيفتح الشاشة، وبيتسجّل في القاعدة + سطر التدقيق
const ackBtn = byText(tree1, 'أنا المالك وبدخل المخزون بنفسي دلوقتي');
await atest('٣) الإقرار بيفتح الشاشة فعلاً', async () => {
  await ackBtn.props.onClick();
  await m1.settle(120);
  m1.pump();
  const tree2 = render(m1);
  assert.ok(!byText(tree2, 'أنا المالك وبدخل المخزون بنفسي دلوقتي'), 'البوابة لسه بتسأل بعد الإقرار');
  assert.ok(/إجمالي التكلفة|أضف بنداً|سعر التكلفة|بضاعة أول المدة/.test(text(tree2)), 'الشاشة ما فتحتش بعد الإقرار');
});
await atest('٤) والإقرار متسجّل في الحفظة (settings) وفي سطر التدقيق', async () => {
  const saved = m1.saveCalls[m1.saveCalls.length - 1] || {};
  assert.ok(saved.settings && saved.settings.openingCostSelfEntryAckAt, 'الحفظة مفيهاش وقت الإقرار: ' + JSON.stringify(Object.keys(saved.settings || {})));
  const audit = (saved.auditLogs || []).map(l => String(l.details || '')).join(' | ');
  assert.match(audit, /إقرار المالك/, 'مفيش سطر تدقيق للإقرار: ' + audit.slice(0, 200));
});

// ── (٣) بكلمة سر متظبطة ⇒ البوابة ما بتظهرش، والتكاليف مقفولة زي ما هي
const withPass = { ...noPass, hasProfitPassword: true };
const m2 = await mount(withPass);
const tree3 = render(m2);
await test('٥) بكلمة سر موجودة: مفيش بوابة، والتكاليب مقفولة (زرار إظهار التكلفة)', () => {
  assert.equal(!!byText(tree3, 'أنا المالك وبدخل المخزون بنفسي دلوقتي'), false, 'البوابة ظهرت رغم وجود كلمة سر');
  assert.ok(byText(tree3, 'إظهار التكلفة'), 'مفيش زرار إظهار التكلفة (القفل مش شغال)');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
process.exit(failed ? 1 : 0);
