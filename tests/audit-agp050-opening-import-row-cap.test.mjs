/**
 * AGP-050/أ (مقاس ١٥ ديسمبر) — استيراد بضاعة أول المدة: الملف الكبير ما يتفكّش كامل عشان يترفض.
 *
 * العيب المقيس على `62dc04da6520`: `importOpeningSpreadsheet` كان بيعمل `XLSX.read` و
 * `sheet_to_json` على **كل** صفوف الشيت، وبعدين يفحص حد الـ١٠٠٠٠ صف. ملف ٩ ميجا بـ١٠٠ ألف صف
 * كان بيفضل ثانية كاملة و~٢٦٠ ميجا رام في واجهة البرنامج (Electron renderer) عشان يطلع
 * برسالة «عدد الصفوف (100000) يتجاوز الحد» — تجميد واجهة على جهاز المحل.
 *
 * الحارس بيمشي المسار الحقيقي: بيركّب شاشة «بضاعة أول المدة» الحقيقية، وبيحطّ ملف xlsx حقيقي
 * في خانة الاستيراد (`input[type=file].onChange`) اللي المالك بيدوس عليها، وبيقرا اللي بيوصل
 * للمستخدم (`appAlert`) وعدد الصفوف اللي المكتبة اتمدّدت فعلاً (مِسبار على حدّ `xlsx` نفسه —
 * القياس على السلوك، مش على وجود خيار في الكود).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
const XLSX_REAL = path.join(ROOT, 'node_modules', 'xlsx', 'xlsx.mjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const dir = fs.mkdtempSync(path.join(ROOT, '.agp050a-'));
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

// ── مِسبار على حدّ مكتبة xlsx: بيسجّل عدد الصفوف اللي اتمدّدت فعلاً ──────────────
const probeFile = path.join(dir, 'xlsx-probe.mjs');
fs.writeFileSync(probeFile, `
import * as real from ${JSON.stringify(XLSX_REAL)};
const probe = (globalThis.__AGP_XLSX_PROBE ||= { readOpts: null, expandedRows: null, reads: 0 });
export { probe as __probe };
export function read(data, opts) { probe.reads++; probe.readOpts = opts || {}; return real.read(data, opts); }
export const utils = new Proxy(real.utils, {
  get(t, k) {
    const v = t[k];
    if (k === 'sheet_to_json') {
      return (sheet, o) => { const out = v.call(t, sheet, o); probe.expandedRows = Array.isArray(out) ? out.length : null; return out; };
    }
    return typeof v === 'function' ? v.bind(t) : v;
  }
});
export const version = real.version;
export const write = (...a) => real.write(...a);
export const writeFile = (...a) => real.writeFile(...a);
export default { read, utils, version, write, writeFile };
`);

const modalSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'OpeningInventoryModal.tsx'), 'utf8');
const iconNames = new Set();
for (const mm of modalSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
  mm[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => iconNames.add(n));
}
const lucide = path.join(dir, 'lucide.js');
fs.writeFileSync(lucide, [...iconNames].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, "export const Link=()=>null;export const NavLink=()=>null;export const useNavigate=()=>({});export const useParams=()=>({});export const useLocation=()=>({pathname:'/',search:''});\n");
const jsx = path.join(dir, 'jsx.js');
fs.writeFileSync(jsx, "import { __noteProviderValue } from 'react';\nexport const Fragment=Symbol('Fragment');\nexport function jsx(type,props){const p=props||{};if(type&&type.__isProvider){type.__ctx._value=p.value;__noteProviderValue(p.value);}return {type,props:p};}\nexport const jsxs=jsx;export const jsxDEV=jsx;\n");

const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};\nexport { default as OpeningInventoryModal } from ${JSON.stringify(path.join(ROOT, 'src', 'components', 'OpeningInventoryModal.tsx'))};\n`);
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
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsx }));
    b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsx }));
    b.onResolve({ filter: /^xlsx$/ }, () => ({ path: probeFile }));
  } }]
});

const { mountAppProvider } = await import(path.join(ROOT, 'tests', 'helpers', 'app-context-harness.mjs'));
const { collect } = await import(path.join(ROOT, 'tests', 'helpers', 'page-harness.mjs'));

const DAY = '2026-12-01';
const mounted = await mountAppProvider({
  bundlePath: outfile,
  initialData: {
    products: [{ id: 'p1', name: 'مبيد أ', purchasePrice: 100, salePrice: 150, currentStock: 0, minStock: 0, unit: 'عبوة', category: 'عام', createdAt: DAY }],
    representatives: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: false, openingCostSelfEntryAckAt: '2026-12-01' },
  },
  dbSave: async () => ({ success: true }),
});
// المسبار بيتزرع لما مكتبة xlsx تتحمّل (أول استيراد) — مش وقت التركيب.

const draft = { id: 'd1', docNumber: 'OPN-1', status: 'draft', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat', items: [], groups: [], notes: '' };

function xlsxBytes(rows) {
  const real = require(XLSX_REAL.replace(/xlsx\.mjs$/, 'xlsx.js'));
  const aoa = [['الصنف', 'الوحدة', 'الكمية', 'سعر التكلفة']];
  for (let i = 0; i < rows; i++) aoa.push(['صنف ' + (i + 1), 'عبوة', 1, 10]);
  const ws = real.utils.aoa_to_sheet(aoa);
  const wb = real.utils.book_new();
  real.utils.book_append_sheet(wb, ws, 'Sheet1');
  return real.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function renderModal() {
  mounted.stub.__beginRender('opening');
  return mounted.mod.OpeningInventoryModal({ onClose() {}, testSeam: { screen: 'wizard', step: 2, draft, financialUnlocked: true, ownerCostAck: true } });
}

async function pickFile(bytes, name) {
  const tree = renderModal();
  const input = collect(tree).find((n) => n.props && n.props.type === 'file' && typeof n.props.onChange === 'function');
  assert.ok(input, 'خانة الاستيراد (input[type=file]) مش في الشاشة — الحارس مش بيمشي المسار الحقيقي');
  const before = globalThis.__AGP_XLSX_PROBE;
  if (before) { before.expandedRows = null; before.readOpts = null; before.reads = 0; }
  mounted.alerts.length = 0;
  const file = new File([bytes], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const t0 = process.hrtime.bigint();
  await input.props.onChange({ target: { files: [file], value: '' } });
  await mounted.settle(300);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const probe = globalThis.__AGP_XLSX_PROBE;
  assert.ok(probe, 'مِسبار xlsx ماتحمّلش — الحارس مش قادر يقيس');
  return { alert: mounted.alerts[0] || null, expanded: probe.expandedRows, opts: probe.readOpts, ms, reads: probe.reads };
}

const MAX = 10000;
const big = xlsxBytes(60000);
console.log('ملف القياس: ' + (big.length / 1048576).toFixed(2) + ' ميجا · 60000 صف');

let bigRun = null;
await test('ملف ٦٠ ألف صف: المستخدم بيشوف رفض بالحد (١٠٠٠٠)', async () => {
  bigRun = await pickFile(big, 'big.xlsx');
  console.log('     الزمن: ' + bigRun.ms.toFixed(0) + ' ms · الصفوف المتمددة: ' + bigRun.expanded +
    ' · خيارات الفك: ' + JSON.stringify(bigRun.opts) + ' · رام: ' + (process.memoryUsage().rss / 1048576).toFixed(0) + ' ميجا');
  assert.ok(bigRun.alert, 'مفيش رسالة للمستخدم — الملف الكبير عدّى من غير ما يترفض');
  assert.match(String(bigRun.alert), new RegExp(String(MAX)), 'الرسالة مش بتسمّي الحد: ' + bigRun.alert);
});

await test('الملف الكبير ما اتفكّش كامل: الصفوف المتمددة ≤ الحد+١ (مش ٦٠٠٠٠)', async () => {
  assert.ok(bigRun, 'التست اللي قبله ما اشتغلش');
  assert.ok(bigRun.expanded !== null, 'مفيش فك خالص؟ المِسبار ما شافش sheet_to_json');
  assert.ok(bigRun.expanded <= MAX + 1,
    'الملف اتفك كامل قبل الفحص: المكتبة اتمدّدت ' + bigRun.expanded + ' صف عشان يترفض عند ' + MAX);
});

await test('حد الرفض بالظبط: ١٠٠٠١ صف مرفوض', async () => {
  const run = await pickFile(xlsxBytes(MAX + 1), 'over.xlsx');
  assert.ok(run.alert, 'ملف ١٠٠٠١ صف عدّى من غير رفض');
  assert.match(String(run.alert), new RegExp(String(MAX)), 'الرسالة مش بتسمّي الحد: ' + run.alert);
  assert.ok(run.expanded <= MAX + 1, 'اتمدّد ' + run.expanded + ' صف — أكتر من الحد+١');
});

await test('مافيش رفض زايد: ١٠٠٠٠ صف بالظبط بيتقبل', async () => {
  const run = await pickFile(xlsxBytes(MAX), 'exact.xlsx');
  assert.equal(run.alert, null, 'ملف ١٠٠٠٠ صف اترفض: ' + run.alert);
});

await test('ملف صغير عادي بيتستورد زي الأول (المسار شغال)', async () => {
  const run = await pickFile(xlsxBytes(3), 'small.xlsx');
  assert.equal(run.alert, null, 'ملف ٣ صفوف اترفض: ' + run.alert);
  assert.equal(run.expanded, 3, 'الصفوف المقروءة ' + run.expanded + ' بدل ٣');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
