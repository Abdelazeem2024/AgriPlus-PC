/**
 * قرار عبدالعظيم (١٤ ديسمبر) — **باب الواجهة**: حارس المتجر (`audit-fractional-quantities`) كان
 * بيقيس `addInvoice` مباشرة، لكن خانات الكمية في الفاتورة والمرتجع كانت `min={1}`، فالشاشة بترفض
 * «٢٫٥» برسالة «أقل من الحد الأدنى 1» قبل ما توصل للمتجر. الحارس ده بيكتب كسر **في الحقل نفسه**.
 */
import assert from 'node:assert/strict';
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); globalThis.cancelAnimationFrame = (id) => clearTimeout(id); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const out = path.join(ROOT, 'node_modules', '.tmp', `fracui-${process.pid}.mjs`); fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export { default as NumberInput } from ${JSON.stringify(path.join(ROOT, 'src/components/NumberInput.tsx'))}; export { MIN_QUANTITY } from ${JSON.stringify(path.join(ROOT, 'src/lib/quantity.ts'))}; export { listFieldIssues, resetFieldIssues } from ${JSON.stringify(path.join(ROOT, 'src/lib/fieldTexts.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'lucide-react', 'react-router-dom'], loader: { '.ttf': 'dataurl' } });
const React = (await import('react')).default; const { createRoot } = await import('react-dom/client'); const { act } = await import('react-dom/test-utils');
const { NumberInput, MIN_QUANTITY, listFieldIssues, resetFieldIssues } = await import(out);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

async function typeInto(min, typed) {
  const seen = { value: null, raw: null, issues: [] };
  function Probe() {
    const [v, setV] = React.useState(0);
    return React.createElement(NumberInput, { value: v, min, fieldLabel: 'كمية', onChange: (n) => { seen.value = n; setV(n); }, onRawText: (t) => { seen.raw = t; } });
  }
  const el = document.createElement('div');
  const root = createRoot(el);
  await act(async () => { root.render(React.createElement(Probe)); });
  const input = el.querySelector('input');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, typed);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await new Promise(r => setTimeout(r, 60));
  seen.issues = listFieldIssues().map(i => i.kind);
  await act(async () => { root.unmount(); });
  resetFieldIssues();
  return { ...seen, input };
}

const withOld = await typeInto(1, '0.5');
console.log(`  بحد أدنى 1 (السلوك القديم): القيمة=${JSON.stringify(withOld.value)} · النص=${JSON.stringify(withOld.raw)}`);
const withNew = await typeInto(MIN_QUANTITY, '0.5');
console.log(`  بالحد الأدنى الجديد ${MIN_QUANTITY}: القيمة=${JSON.stringify(withNew.value)} · النص=${JSON.stringify(withNew.raw)}`);
eq('١) الحد الأدنى الجديد بيقبل ٠٫٥ في الحقل', withNew.value, 0.5);
eq('٢) والنص كما كتبه المستخدم', withNew.raw, '0.5');
console.log(`  أنواع المشاكل المسجلة: القديم=${JSON.stringify(withOld.issues)} · الجديد=${JSON.stringify(withNew.issues)}`);
eq('٣) القديم (min=1) كان بيسجّل «أقل من الحد الأدنى» فيمنع الحفظ', withOld.issues.includes('below-min'), true);
eq('٥) الجديد ما بيسجّلش أي مشكلة', withNew.issues.length, 0);
eq('٤) الحد الأدنى أصغر من أي كسر معقول', MIN_QUANTITY > 0 && MIN_QUANTITY < 0.01, true);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
