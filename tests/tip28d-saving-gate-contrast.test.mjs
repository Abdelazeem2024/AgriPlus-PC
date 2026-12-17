/**
 * tip28-د — تباين بلوك «الحفظ متوقف» (SavingGate) في الوضعين، مقيساً في متصفح حقيقي.
 *
 * ليه مش حساب من الـCSS: العيب اللي اتمسك كان `1.00` — نص أبيض مفروض بـ`.dark p { color:#f1f5f9
 * !important }` على خلفية فاتحة ثابتة. ده مش بيبان من قراءة الأصناف، بيبان من اللون المحسوب
 * فعلاً في المتصفح. فالاختبار بيرندر المكوّن نفسه (نفس الـmarkup اللي بيتشحن)، بيحمّل الـCSS
 * المبني من نفس البايتات، وبيقرا getComputedStyle جوه كروم، وبيحسب WCAG بتركيب الخلفيات طبقة
 * طبقة (الألوان في Tailwind v4 بتيجي oklch، فبتتحوّل لـsRGB عبر canvas).
 *
 * الحد: 4.5 للعناصر التلاتة في الوضعين. لو كروم مش موجود، التست بيفشل بسبب مسمّى — مش بينجح بالسكوت.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const CHROME = [process.env.AGRI_CHROME, process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean).find(p => fs.existsSync(p));
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function distCss() {
  const dir = path.join(ROOT, 'dist/assets');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.css')).map(f => path.join(dir, f));
  if (!files.length) return null;
  const newest = files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  const srcTime = Math.max(
    fs.statSync(path.join(ROOT, 'src/index.css')).mtimeMs,
    fs.statSync(path.join(ROOT, 'src/components/SavingGate.tsx')).mtimeMs
  );
  return fs.statSync(newest).mtimeMs >= srcTime ? newest : null;
}

// الـCSS لازم يكون مبني من نفس البايتات: لو ناقص أو أقدم من المصدر، بينتبني هنا —
// في مجلد مؤقت خاص بالحارس، مش dist المشترك (بوابة متوازية: حراس تانية بتقراه).
let cssPath = distCss();
if (!cssPath) {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-tip28d-dist-'));
  execFileSync('npx', ['vite', 'build', '--outDir', tmpDist, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' });
  const assets = path.join(tmpDist, 'assets');
  const css = fs.existsSync(assets) ? fs.readdirSync(assets).filter(f => f.endsWith('.css')) : [];
  cssPath = css.length ? path.join(assets, css[0]) : null;
}
assert.ok(cssPath, 'مفيش CSS مبني بعد البناء — التست مش هيقيس حاجة');

// المكوّن الحقيقي: نستبدل الـcontext بوحدة بتسلّم ترخيص canWrite=false، والباقي noop.
const stubPath = path.join(ROOT, `.sg-stub-${process.pid}.tsx`);
const entryPath = path.join(ROOT, `.sg-entry-${process.pid}.tsx`);
const bundlePath = path.join(ROOT, `.sg-bundle-${process.pid}.mjs`);
fs.writeFileSync(stubPath, `import React from 'react';
const noop = () => undefined;
export function useApp(): any { return new Proxy({ data: { license: { canWrite: false, state: 'tampered' } } }, { get(t: any, p) { return p in t ? t[p] : noop; } }); }
export function AppProvider({ children }: { children: React.ReactNode }) { return React.createElement(React.Fragment, null, children); }
`);
fs.writeFileSync(entryPath, `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SavingGate } from ${JSON.stringify('./src/components/SavingGate')};
export function html() { return renderToStaticMarkup(React.createElement(SavingGate, null, React.createElement('div', null, 'x'))); }
`);
process.on('exit', () => {
  for (const p of [stubPath, entryPath, bundlePath]) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
});
await esbuild.build({
  entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'node', outfile: bundlePath,
  loader: { '.ttf': 'dataurl', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
  jsx: 'automatic', logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'alias-app-context', setup(build) { build.onResolve({ filter: /store\/AppContext$/ }, () => ({ path: stubPath })); } }]
});
const { html: gateHtml } = await import(bundlePath);
const markup = gateHtml();

const css = fs.readFileSync(cssPath, 'utf8');
const measureJs = `
<script>
const __cv=document.createElement('canvas');__cv.width=__cv.height=1;const __cx=__cv.getContext('2d');
function parse(c){__cx.clearRect(0,0,1,1);__cx.fillStyle='#000';__cx.fillStyle=c;__cx.fillRect(0,0,1,1);const d=__cx.getImageData(0,0,1,1).data;return {r:d[0],g:d[1],b:d[2],a:d[3]/255};}
function comp(t,b){return {r:t.r*t.a+b.r*(1-t.a),g:t.g*t.a+b.g*(1-t.a),b:t.b*t.a+b.b*(1-t.a),a:1};}
function lum(c){const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b);}
function bgOf(el){const st=[];let e=el;while(e){const c=parse(getComputedStyle(e).backgroundColor);if(c.a>0)st.push(c);e=e.parentElement;}
  let base=parse(getComputedStyle(document.body).backgroundColor);
  for(let i=st.length-1;i>=0;i--)base=comp(st[i],base);return base;}
function ratio(el){const fg=parse(getComputedStyle(el).color);const bg=bgOf(el);const f=fg.a<1?comp(fg,bg):fg;
  const L1=lum(f),L2=lum(bg),hi=Math.max(L1,L2),lo=Math.min(L1,L2);return Math.round(((hi+0.05)/(lo+0.05))*100)/100;}
const out={};
for(const id of ['sg-h','sg-p1','sg-p2']){out[id]=ratio(document.getElementById(id));}
const pre=document.createElement('pre');pre.id='RESULT';pre.textContent=JSON.stringify(out);document.body.appendChild(pre);
</script>`;

function measure(mode) {
  const bodyClass = mode === 'dark' ? 'dark' : '';
  const page = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>${css}</style></head>` +
    `<body class="${bodyClass}" style="background:${mode === 'dark' ? '#0f172a' : '#f8fafc'}">` +
    markup.replace('<h2 ', '<h2 id="sg-h" ').replace(/<p /g, (m, i) => (i === 0 ? '<p id="sg-p1" ' : m)) +
    measureJs + '</body></html>';
  // p التانية بتاخد id صريح: نعدّل بالترتيب على النص الناتج
  let withIds = page.replace(/<p id="sg-p1" /, '<p id="sg-p1" ');
  const pMatches = [...withIds.matchAll(/<p /g)];
  if (pMatches.length > 1) {
    let seen = 0;
    withIds = withIds.replace(/<p /g, (m) => { seen++; return seen === 1 ? '<p id="sg-p1" ' : '<p id="sg-p2" '; });
    withIds = withIds.replace('<p id="sg-p1" id="sg-p1" ', '<p id="sg-p1" ');
  }
  const file = path.join(ROOT, `.sg-${mode}-${process.pid}.html`);
  fs.writeFileSync(file, withIds, 'utf8');
  try {
    const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox',
      '--virtual-time-budget=3000', '--dump-dom', 'file://' + file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const m = /<pre id="RESULT">(.*?)<\/pre>/s.exec(dom);
    assert.ok(m, 'المتصفح ما رجّعش نتيجة القياس');
    return JSON.parse(m[1]);
  } finally { try { fs.unlinkSync(file); } catch { /* ignore */ } }
}

test('١. في الدارك: التلات عناصر ≥ 4.5', () => {
  assert.ok(CHROME, 'مفيش متصفح للقياس (' + CHROME + ') — التست بيفشل بدل ما يعدّي بالسكوت');
  const r = measure('dark');
  for (const [id, v] of Object.entries(r)) assert.ok(v >= 4.5, `الدارك ${id}: ${v}`);
});

test('٢. في اللايت: التلات عناصر ≥ 4.5', () => {
  assert.ok(CHROME, 'مفيش متصفح للقياس');
  const r = measure('light');
  for (const [id, v] of Object.entries(r)) assert.ok(v >= 4.5, `اللايت ${id}: ${v}`);
});

test('٣. المكوّن بيستخدم صبغة بتعلن خلفية ولون مع بعض في الدارك', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/SavingGate.tsx'), 'utf8');
  const cls = /className="([^"]*)"/.exec(src)[1];
  const tint = /tint-([a-z]+)/.exec(cls);
  assert.ok(tint, 'البلوك مفيهوش صبغة tint-* — ده الشكل اللي رجّع 1.00 في الدارك');
  const rule = new RegExp('\\.dark\\s+\\.tint-' + tint[1] + '\\s*\\{([^}]*)\\}').exec(fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8'));
  assert.ok(rule, 'الصبغة ' + tint[1] + ' ملهاش قاعدة في الدارك');
  assert.match(rule[1], /background-color:/, 'قاعدة الدارك مفيهاش خلفية');
  assert.match(rule[1], /(^|;|\s)color:/, 'قاعدة الدارك مفيهاش لون');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed ? 1 : 0);
