/**
 * tip25 — سطر المالك في خطوة البيانات: تكلفة أول المدة ممكن تكون مجهولة، والتسوية بعدها بتطلب اختياراً صريحاً.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tip25note-'));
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
const outfile = path.join(ROOT, `.tip25note-${process.pid}.cjs`);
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


const seam = { screen: 'wizard', step: 1, draft: docWith([]) };
const tree = (() => { m.stub.__beginRender('note'); return m.mod.OpeningInventoryModal({ onClose() {}, testSeam: { financialUnlocked: true, ownerCostAck: true, ...seam } }); })();
const note = find(tree, n => n.props && n.props['data-opening-cost-note'] === '1')[0];
test('خطوة البيانات فيها سطر المالك (data-opening-cost-note="1")', () => {
  assert.ok(note, 'السطر مش موجود في خطوة البيانات');
  assert.equal(String(note.type), 'p', 'نوع العنصر: ' + String(note.type));
});
test('السطر بيقول إن التكلفة ممكن تكون غير معروفة، وإن التسوية بعد كده بتطلب اختياراً صريحاً', () => {
  const t = text(note.props.children).replace(/\s+/g, ' ').trim();
  assert.match(t, /ممكن تكون غير معروفة/, 'النص: ' + t);
  assert.match(t, /تسوية بعد كده بتطلب اختياراً صريحاً/, 'النص: ' + t);
  assert.match(t, /ما بتتحفظش هناك/, 'النص: ' + t);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
