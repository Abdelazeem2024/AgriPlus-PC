/** عرض صفحة حقيقية بقيمة المتجر الحقيقية — لأخذ الأرقام من الشاشة نفسها. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CACHE, TREE } from './build.mjs';

// قابل للنقل: esbuild من الشجرة اللي بنقيس عليها (زي build.mjs) — كان فيه مسار ثابت لشجرة المشرف.
const require = createRequire(path.join(TREE, 'package.json'));
const esbuild = require('esbuild');
const STUB = path.join(TREE, 'tests', 'helpers', 'react-stub.cjs');

export async function buildPage(pageName) {
  const dir = path.join(CACHE, 'page-' + pageName);
  fs.mkdirSync(dir, { recursive: true });
  const names = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(e.name)) continue;
      const src = fs.readFileSync(full, 'utf8');
      for (const m of src.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
        m[1].split(',').map(x => x.trim()).filter(Boolean).forEach(n => { for (const part of n.split(/\s+as\s+/)) { const nm = part.trim(); if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(nm)) names.add(nm); } });
      }
    }
  };
  walk(path.join(TREE, 'src'));
  const lucide = path.join(dir, 'lucide.js');
  fs.writeFileSync(lucide, [...names].map(n => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
  const router = path.join(dir, 'router.js');
  fs.writeFileSync(router, `export const Link = () => null; export const NavLink = () => null;
export const useNavigate = () => () => {};
export const useParams = () => (globalThis.__PARAMS__ || {});
export const useLocation = () => ({ pathname: '/', search: '' });`);
  const appctx = path.join(dir, 'appctx.js');
  fs.writeFileSync(appctx, `export function useApp() { return globalThis.__APP_VALUE__; }
export const AppProvider = ({ children }) => children;`);
  const jsx = path.join(dir, 'jsx.js');
  fs.writeFileSync(jsx, `export const Fragment = Symbol('F');
export function jsx(type, props) { return { type, props: props || {} }; }
export const jsxs = jsx; export const jsxDEV = jsx;`);
  const entry = path.join(dir, 'entry.js');
  fs.writeFileSync(entry, `export { default as Page } from ${JSON.stringify(path.join(TREE, 'src', 'pages', pageName + '.tsx'))};`);
  fs.writeFileSync(path.join(dir, 'noop.js'), 'export const printRtlReport = () => {}; export const exportReportPdf = async () => {}; export const shareReportPdfWhatsapp = async () => ({ success: true }); export default {};');
  const out = path.join(dir, 'page.cjs');
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: out, jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
    plugins: [{
      name: 'stubs', setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
        build.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
        build.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: jsx }));
        build.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: jsx }));
        build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucide }));
        build.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: router }));
        build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: appctx }));
        build.onResolve({ filter: /^\.\.\/lib\/pdf$/ }, () => ({ path: path.join(dir, 'noop.js') }));
      }
    }]
  });
  return out;
}

function collect(node, out = []) {
  if (node == null || node === false) return out;
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  if (typeof node === 'object' && node.props) {
    if (typeof node.type === 'function') {
      try { collect(node.type(node.props), out); } catch { /* مكوّن فرعي فشل — نكمل */ }
      return out;
    }
    collect(node.props.children, out);
  }
  return out;
}

export async function renderPage(pageName, appValue, params = {}, stub) {
  const file = await buildPage(pageName);
  delete require.cache[require.resolve(file)];
  const mod = require(file);
  globalThis.__APP_VALUE__ = appValue;
  globalThis.__PARAMS__ = params;
  stub.__beginRender('page-' + pageName);
  const tree = mod.Page({});
  const texts = collect(tree);
  return { text: texts.join(' | '), tree };
}
