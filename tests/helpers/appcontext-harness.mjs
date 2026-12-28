/**
 * هارنس مخزن التطبيق الحقيقي في jsdom: بيركّب `AppProvider` بمخزن المنتج نفسه
 * (مش استبدال)، وبيسيب الـcontext على `window.__app` عشان التيست ينادي عمليات
 * المستخدم الحقيقية (`addInvoice` · `updateInvoice` …) زي ما الشاشة بتناديها.
 *
 * الحدود المستبدلة: `window.electronAPI.dbLoad` و`dbSave` بس — يعني القاعدة،
 * مش منطق التطبيق.
 */
import fs from 'node:fs';
import path from 'node:path';
import { applySavePayload } from './apply-save-payload.mjs';

const ROOT = process.cwd();

export async function mountApp({ data = {}, electronAPI = {}, page = 'Dashboard' } = {}) {
  const esbuild = await import('esbuild');
  const { JSDOM } = await import('jsdom');

  const dir = fs.mkdtempSync(path.join(ROOT, '.jsdom-app-'));
  const entry = path.join(dir, 'entry.js');
  fs.writeFileSync(entry, `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp } from ${JSON.stringify(path.join(ROOT, 'src', 'store', 'AppContext.tsx'))};
import Page from '__PAGEPATH__';
function Probe() {
  const app = useApp();
  globalThis.__app = app;
  return React.createElement(Page);
}
export function mount(el) {
  const root = createRoot(el);
  root.render(React.createElement(AppProvider, null, React.createElement(Probe)));
  return root;
}
`);
  // أيقونات وروتر بديلين — الصفحات بتستوردهم
  const iconNames = new Set();
  const walkIcons = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walkIcons(fp); continue; }
      if (!/\.(tsx?|jsx?)$/.test(e.name)) continue;
      const src2 = fs.readFileSync(fp, 'utf8');
      const re2 = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g;
      let m2;
      while ((m2 = re2.exec(src2))) for (const raw of m2[1].split(',')) {
        const nm = raw.trim().split(/\s+as\s+/)[0].trim();
        if (nm && /^[A-Za-z_$][\w$]*$/.test(nm)) iconNames.add(nm);
      }
    }
  };
  walkIcons(path.join(ROOT, 'src'));
  const lucideStub = path.join(dir, 'lucide-stub.js');
  fs.writeFileSync(lucideStub, [...iconNames].map(n => `export const ${n} = () => null;`).join('\n') + '\nexport default {};\n');
  const routerStub = path.join(dir, 'router-stub.js');
  fs.writeFileSync(routerStub, [
    'export const useNavigate = () => () => {};',
    'export const useParams = () => ({});',
    "export const useLocation = () => ({ pathname: '/', search: '' });",
    'export const useSearchParams = () => [new URLSearchParams(), () => {}];',
    'export const Link = ({ children }) => children;',
    'export const NavLink = ({ children }) => children;',
    'export const Navigate = () => null;',
    'export const Routes = ({ children }) => children;',
    'export const Route = () => null;',
    'export const Outlet = () => null;'
  ].join('\n'));
  const pagePath = page.includes('/')
    ? path.join(ROOT, 'src', page.endsWith('.tsx') ? page : page + '.tsx')
    : path.join(ROOT, 'src', 'pages', page + '.tsx');
  const entrySrc = fs.readFileSync(entry, 'utf8').replace('__PAGEPATH__', pagePath);
  fs.writeFileSync(entry, entrySrc);
  const outfile = path.join(dir, 'bundle.mjs');
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile,
    jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text', '.ttf': 'empty', '.woff': 'empty', '.woff2': 'empty' },
    plugins: [{ name: 'ext', setup(b) {
    b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, () => ({ external: true }));
    b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: lucideStub }));
    b.onResolve({ filter: /^react-router(-dom)?$/ }, () => ({ path: routerStub }));
  } }]
  });

  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',
    { url: 'http://localhost/', pretendToBeVisual: true });
  const g = globalThis;
  const saved = {};
  const setG = (k, v) => {
    saved[k] = Object.getOwnPropertyDescriptor(g, k);
    try { Object.defineProperty(g, k, { configurable: true, writable: true, value: v }); }
    catch { try { g[k] = v; } catch { /* مقفول */ } }
  };
  setG('window', dom.window);
  setG('document', dom.window.document);
  setG('navigator', dom.window.navigator);
  setG('HTMLElement', dom.window.HTMLElement);
  setG('Node', dom.window.Node);
  setG('Event', dom.window.Event);
  setG('MouseEvent', dom.window.MouseEvent);
  setG('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
  setG('requestAnimationFrame', (cb) => setTimeout(() => cb(Date.now()), 0));
  setG('cancelAnimationFrame', (id) => clearTimeout(id));
  setG('localStorage', dom.window.localStorage);

  const alerts = [];
  const saves = [];
  const rawSaves = [];
  let appliedState = JSON.parse(JSON.stringify(data || {}));
  const closeCallbacks = [];
  const notifyCalls = [];
  const base = {
    dbLoad: async () => ({ success: true, data: JSON.parse(JSON.stringify(data)) }),
    dbSave: async (payload) => { rawSaves.push(payload); appliedState = applySavePayload(appliedState, payload); saves.push(appliedState); return { success: true }; },
    dbIntegrityReport: async () => ({ success: true, relationsUnmeasured: [], relationsCheckedDocs: 0 }),
    onRequestFlushBeforeClose: (cb) => { closeCallbacks.push(cb); return () => {}; },
    notifyFlushComplete: () => { notifyCalls.push(Date.now()); }
  };
  dom.window.electronAPI = { ...base, ...electronAPI };
  dom.window.alert = (m) => alerts.push(String(m));
  dom.window.confirm = () => true;

  const React = (await import('react')).default;
  const { act } = await import('react');
  const { mount } = await import(outfile);
  const container = dom.window.document.getElementById('root');
  let root;
  await act(async () => { root = mount(container); });
  await act(async () => { await new Promise(r => setTimeout(r, 150)); });

  const flush = async (ms = 60) => { await act(async () => { await new Promise(r => setTimeout(r, ms)); }); };

  return {
    alerts,
    saves,
    rawSaves,
    notifyCalls,
    closeCallbacks,
    /** زي ما main.cjs بيطلب من الواجهة تفرّغ قبل الإغلاق. */
    async requestClose() {
      for (const cb of closeCallbacks) { await cb(); }
      await flush(120);
    },
    window: dom.window,
    app: () => g.__app,
    flush,
    async unmount() {
      await act(async () => { root && root.unmount(); });
      dom.window.close();
      fs.rmSync(dir, { recursive: true, force: true });
      for (const k of Object.keys(saved)) {
        const d = saved[k];
        try { if (d) Object.defineProperty(g, k, d); else delete g[k]; } catch { /* مقفول */ }
      }
    }
  };
}
