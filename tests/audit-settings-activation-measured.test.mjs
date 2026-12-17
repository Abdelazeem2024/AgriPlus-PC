/**
 * **القاعدة:** كل أسباب رفض كود التفعيل ليها رسالة مفهومة لصاحب المحل — مش رقم خطأ ولا نص
 * تقني — والمسار نفسه (خانة الكود + زر «تفعيل») مقيس بالسحب على الشاشة، مش بقراءة الكود.
 *
 * حارس سلوكي — شاشة التفعيل (بوابة فلوس):
 *  • الشاشة بتفتح بخانة الكود مليانة (وصلة القياس) ⇒ الضغط على «تفعيل» بيروح لرد التحقق
 *    ⇒ الحكم المسمّى بيظهر على الشاشة (تسمية + اللي يعمله).
 *  • كل سبب رفض حقيقي من `electron/license.cjs` بيتحوّل لحكم مسمّى، ومفيش سبب بيرجع «الكود مش مقبول» العام.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { L } from './super/common.mjs';

const ROOT = process.env.AGRI_SRC || process.cwd();
const require = createRequire(ROOT + '/package.json');
const esbuild = require('esbuild');
const STUB = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'actsettings-'));

const jsx = path.join(dir, 'jsx.js');
fs.writeFileSync(jsx, `export const Fragment = Symbol('F');
export function jsx(type, props) { return { type, props: props || {} }; }
export const jsxs = jsx; export const jsxDEV = jsx;`);
const router = path.join(dir, 'router.js');
fs.writeFileSync(router, `export const Link = () => null; export const NavLink = () => null;
export const useNavigate = () => () => {}; export const useParams = () => ({});
export const useLocation = () => ({ pathname: '/', search: '' });`);
const appctx = path.join(dir, 'appctx.js');
fs.writeFileSync(appctx, `export function useApp() { return globalThis.__APP_VALUE__; }
export const AppProvider = ({ children }) => children;`);
// أسماء أيقونات lucide المستخدمة
const names = new Set();
const scan = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const full = path.join(d, e.name);
    if (e.isDirectory()) { if (!['node_modules', 'dist', '.git'].includes(e.name)) scan(full); continue; }
    if (!/\.(ts|tsx)$/.test(e.name)) continue;
    const src = fs.readFileSync(full, 'utf8');
    for (const m of src.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
      m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((n) => {
        for (const part of n.split(/\s+as\s+/)) { const nm = part.trim(); if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(nm)) names.add(nm); }
      });
    }
  }
};
scan(path.join(ROOT, 'src'));
const lucide = path.join(dir, 'lucide.js');
fs.writeFileSync(lucide, [...names].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');

const entry = path.join(dir, 'entry.js');
fs.writeFileSync(entry, `export { default as SettingsPage } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', 'Settings.tsx'))};`);
const out = path.join(dir, 'settings.cjs');
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, jsx: 'automatic', logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"test"' },
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
  plugins: [{ name: 'stubs', setup(build) {
    build.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
    build.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
    build.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsx }));
    build.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsx }));
    build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucide }));
    build.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: router }));
    build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: appctx }));
  } }]
});

function walk(node, cb) {
  if (node === null || node === undefined || node === false) return;
  if (Array.isArray(node)) { for (const n of node) walk(n, cb); return; }
  if (typeof node !== 'object') return;
  if (node.props) { cb(node); walk(node.props.children, cb); }
}
function textOf(node) {
  let out = '';
  walk(node, (n) => {
    const kids = n.props && n.props.children;
    if (typeof kids === 'string' || typeof kids === 'number') out += ' | ' + kids;
  });
  return out;
}

const fail = [];

// (١) كل سبب رفض حقيقي من المحرّك ⇒ حكم مسمّى (مش «الكود مش مقبول» العام)
const realRejections = [
  ['الحمولة ما اتحققتش بتوقيع — مش كود تفعيل.', 'signature'],
  ['بيانات الكود غير مكتملة', 'unknown'],
  ['هذا الكود لا يخص هذا البرنامج', 'product'],
  ['هذا الكود مخصص لجهاز آخر. تأكد من إرسال بصمة الجهاز الصحيحة.', 'device'],
  ['تاريخ انتهاء غير صالح', 'badExpiry'],
  ['تاريخ انتهاء الكود المؤقت غير صالح', 'badExpiry'],
  ['نوع ترخيص غير معروف', 'type'],
  ['كود التفعيل فارغ', 'empty'],
  ['صيغة كود التفعيل غير صحيحة', 'unknown'],
  ['تعذّر قراءة كود التفعيل', 'unreadable'],
  ['الكود مش مقروء أو مش مطابق للجهاز ده — راجع الكود وجرّب تاني. لو الكود صح ومع ذلك مرفوض، ابعت رقم الجهاز (Machine ID) للبائع.', 'unreadable']
];
for (const [message, want] of realRejections) {
  const fb = L.describeActivationFailure({ message });
  if (!fb || !fb.label || !fb.hint) { globalThis.__agriCheck?.(0, 1); fail.push(`سبب «${message.slice(0, 30)}» بلا تسمية أو تلميح`); continue; }
  { const __agriCond = (/^[A-Z0-9_]+$/.test(fb.label) || /code_|err|E\d{3}/i.test(fb.label)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سبب «${message.slice(0, 30)}» تسميته تقنية: ${fb.label}`); }
  { const __agriCond = (!fb.hint || fb.hint.length < 20); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`سبب «${message.slice(0, 30)}» تلميحه قصير/مش مفهوم: ${fb.hint}`); }
}

// (٢) السحب على الشاشة: خانة الكود مليانة ⇒ «تفعيل» ⇒ الحكم بيظهر
const cases = [
  ['كود لجهاز تاني', 'هذا الكود مخصص لجهاز آخر. تأكد من إرسال بصمة الجهاز الصحيحة.', 'الكود لجهاز تاني'],
  ['كود قديم منتهي', 'تاريخ انتهاء غير صالح', 'تاريخ انتهاء غير صالح'],
  ['توقيع مش سليم', 'الحمولة ما اتحققتش بتوقيع — مش كود تفعيل.', 'توقيع الكود مش سليم']
];
for (const [label, message, wantLabel] of cases) {
  delete require.cache[require.resolve(out)];
  const mod = require(out);
  const stub = require(STUB);
  stub.__resetHooks();
  globalThis.__APP_VALUE__ = {
    data: { settings: { name: 'شركة المباح', phone: '', address: '', currency: 'ج.م', profitPassword: '', logo: '' }, license: { activated: false, type: 'trial', machineId: 'M-1' }, customers: [], invoices: [] },
    updateSettings: async () => true,
    clearAllData: async () => true,
    activateLicenseSecure: async (code) => {
      globalThis.__LAST_CODE__ = code;
      return { ok: false, message, state: 'expired' };
    },
    trialDaysLeft: 30,
    licenseValid: false
  };
  stub.__beginRender('settings:' + label);
  let tree = mod.SettingsPage({ testSeam: { licenseCode: 'AGRI2-TEST-CODE' } });

  let textarea = null;
  let activateBtn = null;
  walk(tree, (n) => {
    if (n.type === 'textarea' && String(n.props.placeholder || '').includes('كود التفعيل')) textarea = n;
    if (n.type === 'button' && typeof n.props.children === 'string' && n.props.children.trim() === 'تفعيل') activateBtn = n;
  });
  if (!textarea) { globalThis.__agriCheck?.(0, 1); fail.push(`${label}: خانة كود التفعيل مش في الشاشة`); continue; }
  { const __agriCond = (String(textarea.props.value || '') !== 'AGRI2-TEST-CODE'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`${label}: وصلة القياس ما مليتش خانة الكود (القيمة: «${textarea.props.value}»)`); }
  if (!activateBtn) { globalThis.__agriCheck?.(0, 1); fail.push(`${label}: زر «تفعيل» مش في الشاشة`); continue; }

  await activateBtn.props.onClick();
  for (let i = 0; i < 3; i++) {
    stub.__beginRender('settings:' + label);
    tree = mod.SettingsPage({ testSeam: { licenseCode: 'AGRI2-TEST-CODE' } });
    await new Promise((r) => setTimeout(r, 20));
  }
  const after = textOf(tree);
  { const __agriCond = (String(globalThis.__LAST_CODE__ || '') !== 'AGRI2-TEST-CODE'); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`${label}: الكود اللي في الخانة ما وصلش لمسار التفعيل`); }
  { const __agriCond = (!after.includes(wantLabel)); globalThis.__agriCheck?.(__agriCond ? 0 : 1, __agriCond ? 1 : 0); if (__agriCond) fail.push(`${label}: الشاشة مش بتقول «${wantLabel}» بعد الرفض — اللي ظهر: ${after.slice(0, 160)}`); }
}

if (fail.length) { console.error('FAIL: شاشة التفعيل — ' + fail.join(' · ')); process.exit(1); }
console.log(`PASS: شاشة التفعيل — ${realRejections.length} سبب رفض كلهم بتسمية وتلميح · والسحب: خانة مليانة ⇒ تفعيل ⇒ «${cases[0][2]}» و«${cases[2][2]}» على الشاشة`);
process.exit(0);
