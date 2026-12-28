/**
 * حزمة اختبار: تحزم الصفحات الحقيقية مع AppProvider في حزمة واحدة، حتى تقرأ الصفحة
 * نفس قيمة السياق التي يكتبها المزوّد، وتُستدعى دوال الأحداث في الشجرة فعلياً.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const STUB_PATH = path.join(ROOT, 'tests', 'helpers', 'react-stub.cjs');

/**
 * @param {string[]} pageNames أسماء ملفات src/pages بدون الامتداد
 */
export async function buildPagesBundle(pageNames) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-pages-'));
  const lucideNames = new Set();
  // أيقونات المكوّنات المشتركة أيضًا (صفحة تستورد مكوّنًا بأيقونة جديدة كانت تكسر الحزمة)
  const scanDirs = [path.join(ROOT, 'src', 'pages'), path.join(ROOT, 'src', 'components')];
  for (const dir of scanDirs) {
    for (const f of fs.readdirSync(dir)) {
      if (!/\.tsx?$/.test(f)) continue;
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
        m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean).forEach((n) => lucideNames.add(n));
      }
    }
  }
  const lucideStub = path.join(dir, 'lucide-stub.js');
  fs.writeFileSync(lucideStub, [...lucideNames].map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
  // ستّاب الحوارات (قرار ١٤ ديسمبر): `appAlert`/`appConfirm` بتتكلم مع `window` بتاع Electron،
  // والهيكل ما عندوش. الستّاب بيجمّع الرسائل في `globalThis.__DIALOGS__` عشان الحارس يقيس
  // **نص التنبيه** اللي شافه المحل — مش مجرد إن دالة اتندت.
  const dialogsStub = path.join(dir, 'dialogs-stub.js');
  fs.writeFileSync(dialogsStub,
    "const box = () => (globalThis.__DIALOGS__ = globalThis.__DIALOGS__ || { alerts: [], confirms: [] });\n" +
    "export function appAlert(message) { box().alerts.push(String(message)); }\n" +
    "export function appConfirm(message) { box().confirms.push(String(message)); const q = globalThis.__DIALOG_ANSWERS__; if (Array.isArray(q) && q.length) return q.shift(); return globalThis.__DIALOG_ANSWER__ !== false; }\n" +
    "export function appConfirmDanger(message, detail) { box().confirms.push(String(message) + ' — ' + String(detail || '')); const q = globalThis.__DIALOG_ANSWERS__; if (Array.isArray(q) && q.length) return q.shift(); return globalThis.__DIALOG_ANSWER__ !== false; }\n" +
    "export function appPrompt(message, initial) { box().alerts.push(String(message)); return initial || ''; }\n" +
    // PC-049: الستور بيصدّر وصلة الحوار للاختبار؛ الستّاب لازم يوفّرها وإلا الحزمة ما تتبنيش.
    "export function __setDialogSeamForTest() {}\n" +
    "export default { appAlert, appConfirm, appConfirmDanger, appPrompt, __setDialogSeamForTest };\n");
  const routerStub = path.join(dir, 'router-stub.js');
  fs.writeFileSync(routerStub,
    "export const Link = () => null;\nexport const NavLink = () => null;\n" +
    "export const useNavigate = () => () => {};\nexport const useParams = () => ({});\n" +
    "export const useLocation = () => ({ pathname: (globalThis.__ROUTE_PATH__ || '/'), search: '' });\n");
  const jsxStub = path.join(dir, 'jsx-runtime-stub.js');
  fs.writeFileSync(jsxStub,
    "import { __noteProviderValue } from 'react';\n" +
    "export const Fragment = Symbol('Fragment');\n" +
    "export function jsx(type, props) { const p = props || {}; if (type && type.__isProvider) { type.__ctx._value = p.value; __noteProviderValue(p.value); } return { type, props: p }; }\n" +
    "export const jsxs = jsx;\nexport const jsxDEV = jsx;\n");
  const entry = path.join(dir, 'entry.js');
  fs.writeFileSync(entry, [
    `export { AppProvider } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};`,
    ...pageNames.map((f) => `export { default as ${f}Page } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', f + '.tsx'))};`)
  ].join('\n'));
  const outfile = path.join(dir, 'pages.cjs');
  await esbuild.build({
    entryPoints: [entry],
    bundle: true, format: 'cjs', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    // الصفحات اللي بتستورد خطوط/صور (ملفات PDF مثلًا) تتحزم بلا محتوى الملف: الاختبار بيقيس الشجرة،
    // مش الخط. من غير اللودر ده الصفحة ما تتحزمش أصلاً.
    loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
    plugins: [{
      name: 'stubs',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: STUB_PATH, external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB_PATH, external: true }));
        build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucideStub }));
        build.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: routerStub }));
        build.onResolve({ filter: /lib\/dialogs$/ }, () => ({ path: dialogsStub }));
        build.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsxStub }));
        build.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsxStub }));
      }
    }]
  });
  return outfile;
}

/** كل عناصر شجرة JSX كما يعيدها البديل المصغّر. */
export function collect(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => collect(n, out)); return out; }
  if (node.__provider) { collect(node.children, out); return out; }
  out.push(node);
  if (node.props && node.props.children !== undefined) collect(node.props.children, out);
  if (node.children) collect(node.children, out);
  return out;
}

/** نص عنصر وما تحته، للبحث عن زر بنصه. */
export function textOf(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (node.__provider) return textOf(node.children);
  const fromProps = node.props && node.props.children !== undefined ? textOf(node.props.children) : '';
  return fromProps || (node.children ? textOf(node.children) : '');
}

/** M04: unlock the profit gate through its real UI (seed settings.profitPassword
 *  with the same password, hasProfitPassword: true). Returns fresh nodes. */
export async function unlockProfitGate(render, settle, password = 'shop-pass-1') {
  let nodes = collect(render());
  const inputs = nodes.filter((n) => n.props && n.props.type === 'password' && typeof n.props.onChange === 'function');
  for (const input of inputs) input.props.onChange({ target: { value: password } });
  nodes = collect(render());
  const btn = nodes.find((n) => n.props && typeof n.props.onClick === 'function' && /^(فتح|تعيين وفتح)$/.test(textOf(n).trim()));
  if (btn) btn.props.onClick({ preventDefault() {}, stopPropagation() {} });
  if (settle) await settle(80);
  return collect(render());
}
