/**
 * حزمة اختبار: بترسم هيكل التطبيق الحقيقي (Layout + الشريط الجانبي + الشريط العلوي) مع صفحة
 * حقيقية جواه، بـReact الحقيقي و`react-dom/server`، وبترجّع HTML.
 *
 * ليه: ترتيب الـTab في المتصفح = ترتيب العناصر في الـDOM. حزمة الـstub (page-harness) بتمسك
 * عناصر الصفحة كمكوّنات مش متفتّحة، فمش بتقدر تقول أي عنصر قبل أي. الرسم الحقيقي بيقول الترتيب
 * الفعلي، ومعاه `tabindex` و`disabled` زي ما المتصفح بيشوفهم.
 *
 * الحد اللي ما بتقيسهوش: مش بتعمل تنقّل كيبورد حقيقي (مفيش DOM حي ولا jsdom)؛ بتحسب وقفات
 * الـTab من الترتيب، وده اللي المتصفح بيمشي عليه لما مفيش `tabindex` موجب.
 */
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();

// أسماء الأيقونات بتتقرأ من الاستيرادات الفعلية في `src/` — مش قايمة ثابتة. أيقونة جديدة في
// شاشة جديدة كانت بتكسر الحارس («No matching export in lucide-stub.js») والسبب في الـstub مش
// في المنتج. القراءة من المصدر بتمنع ده للأبد.
function lucideNames() {
  const names = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(e.name)) continue;
      const src = fs.readFileSync(full, 'utf8');
      const re = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g;
      let m;
      while ((m = re.exec(src)) !== null) {
        for (const raw of m[1].split(',')) {
          const name = raw.trim().split(/\s+as\s+/).pop().trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) names.add(name);
        }
      }
    }
  };
  walk(path.join(ROOT, 'src'));
  return Array.from(names).sort();
}
const LUCIDE = lucideNames();

/**
 * @param {string} pageName اسم ملف في src/pages بدون الامتداد
 * @param {object} [overrides] حقول تُستبدل في بيانات السياق الوهمية (مثل settings.currency)
 */
export async function renderShellWithPage(pageName, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ssr-shell-'));
  const write = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };

  const data = {
    customers: [{ id: 'c1', name: 'أحمد', phone: '01000000000', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    representatives: [],
    products: [{ id: 'p1', name: 'صنف ألف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 160, minStock: 5, currentStock: 40, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
    payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01',
    ...overrides
  };

  const appctx = write('appctx-stub.js', `
const data = ${JSON.stringify(data)};
export function useApp() {
  return {
    data, addInvoice: async () => true, darkMode: false, toggleDarkMode: () => {}, trialDaysLeft: 300, licenseValid: true,
    saveError: null, saveErrorRetryable: false, saveNotice: null, invoiceSeqNotice: null,
    acknowledgeInvoiceSeqNotice: async () => {}, retrySaveStorage: () => {}, dismissSaveError: () => {},
    dismissSaveNotice: () => {}, dismissMigrationNotice: () => {}, restoreBackupNotice: null, dismissRestoreBackupNotice: () => {}
  };
}
export const AppProvider = ({ children }) => children;
`);
  const router = write('router-stub.js', `
import React from 'react';
import Page from './page-entry.js';
export const Outlet = () => React.createElement(Page);
export const Link = ({ children, to }) => React.createElement('a', { href: to }, children);
export const NavLink = ({ children, to }) => React.createElement('a', { href: to }, children);
export const useNavigate = () => () => {};
export const useParams = () => ({});
export const useLocation = () => ({ pathname: '/', search: '' });
`);
  const lucide = write('lucide-stub.js',
    LUCIDE.map((n) => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
  write('page-entry.js', `export { default } from ${JSON.stringify(path.join(ROOT, 'src', 'pages', pageName + '.tsx'))};`);
  const entry = write('entry.js', `export { default as Layout } from ${JSON.stringify(path.join(ROOT, 'src', 'components', 'Layout.tsx'))};`);

  const outfile = path.join(dir, 'bundle.mjs');
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile, jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text', '.ttf': 'empty', '.woff': 'empty', '.woff2': 'empty' },
    plugins: [{ name: 'stubs', setup(b) {
      // react و react-dom من نفس النسخة اللي بيحمّلها الاختبار (مش مدموجين في الحزمة)
      b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, () => ({ external: true }));
      b.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: router }));
      b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucide }));
      b.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: appctx }));
    } }]
  });

  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { Layout } = await import(outfile);
  const html = renderToStaticMarkup(React.createElement(Layout));
  fs.rmSync(dir, { recursive: true, force: true });
  return html;
}

/** وقفات الـTab في ترتيب الـDOM — نفس اللي المتصفح بيمشي عليه. */
export function focusables(html) {
  const out = [];
  const re = /<(input|button|select|textarea|a)\b([^>]*)>([\s\S]*?)<\/\1>|<(input|button|select|textarea|a)\b([^>]*)\/?>/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[1] || m[4];
    const attrs = m[2] !== undefined ? m[2] : m[5];
    const inner = m[3] || '';
    if (/\bdisabled\b/.test(attrs)) continue;
    const get = (n) => { const r = new RegExp(n + '="([^"]*)"').exec(attrs); return r ? r[1] : ''; };
    const ti = get('tabindex');
    if (ti === '-1') continue;
    if (get('type') === 'hidden') continue;
    const text = inner.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    out.push({
      tag,
      placeholder: get('placeholder'),
      role: get('role'),
      href: get('href'),
      title: get('title'),
      text
    });
  }
  return out;
}
