/**
 * حزمة اختبار لخانة `NumberInput`: ترسم المكوّن الحقيقي ببديل React المصغّر،
 * وتضرب `onChange` اللي بيتنادى فعلاً عند الكتابة، وترجّع اللي اتبعت.
 *
 * الفايدة إن التست ما بيقيسش دالة القارئ لوحدها — بيمسك نفس السطر اللي بيشتغل
 * في التطبيق: `onEmpty` قبل أي رقم، والنص الغامض ما بيبعتش لا رقم ولا صفر.
 *
 * الاستخدام:
 *   const field = await mountNumberField({ root: process.cwd() });
 *   const r = field.open({ decimals: 4, fieldLabel: 'تكلفة' }).send('1.500');
 *   // r.sent = [] · r.raws = ['1.500'] · r.empties = []
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);

export async function mountNumberField({ root }) {
  const STUB = path.join(root, 'tests', 'helpers', 'react-stub.cjs');
  const stub = require(STUB);
  if (typeof stub.useId !== 'function') stub.useId = () => 'field-test-1';
  if (!globalThis.document) globalThis.document = { activeElement: null };

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nifield-'));
  fs.writeFileSync(
    path.join(work, 'jsx.cjs'),
    `const R = require(${JSON.stringify(STUB)});\nexports.Fragment = R.Fragment;\nexports.jsx = (t, p) => ({ type: t, props: p || {} });\nexports.jsxs = exports.jsx;\nexports.jsxDEV = exports.jsx;\n`
  );
  // مدخل واحد بيطلّع المكوّن **وسجل الخانات** من نفس الحزمة: الخريطة اللي بيسجّل فيها المكوّن
  // لازم تكون هي نفسها اللي التيست بيقرا منها، وإلا بيقيس نسخة تانية فاضية.
  const entry = path.join(work, 'entry.tsx');
  fs.writeFileSync(entry,
    `export { default } from ${JSON.stringify(path.join(root, 'src', 'components', 'NumberInput.tsx'))};\n` +
    `export { listFieldIssues, resetFieldIssues, fieldIssuesMessage } from ${JSON.stringify(path.join(root, 'src', 'lib', 'fieldTexts.ts'))};\n`);
  const bundle = path.join(work, 'field.cjs');
  await esbuild.build({
    entryPoints: [entry],
    bundle: true, format: 'cjs', platform: 'node', outfile: bundle, jsx: 'automatic',
    logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
    loader: { '.png': 'empty', '.ttf': 'empty', '.svg': 'text' },
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
      b.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
      b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: path.join(work, 'jsx.cjs') }));
      b.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({ path: path.join(work, 'jsx.cjs') }));
    } }]
  });
  const mod = require(bundle);

  function findInput(n, out = []) {
    if (!n || typeof n !== 'object') return out;
    if (Array.isArray(n)) { n.forEach((x) => findInput(x, out)); return out; }
    if (n.props && n.props['data-num-input'] === '1') out.push(n);
    if (n.props && n.props.children) [].concat(n.props.children).forEach((c) => findInput(c, out));
    return out;
  }

  function findPicks(n, out = []) {
    if (!n || typeof n !== 'object') return out;
    if (Array.isArray(n)) { n.forEach((x) => findPicks(x, out)); return out; }
    if (n.props && n.props['data-ambiguous-pick'] !== undefined) out.push(n);
    if (n.props && n.props.children) [].concat(n.props.children).forEach((c) => findPicks(c, out));
    return out;
  }

  let seq = 0;
  /**
   * يفتح الخانة في نطاق مستقل ويرجّع `type` و`send(value)`.
   * `onEmpty: false` = الخانة زي ما هي في الشاشة (مفيهاش onEmpty)، فالفراغ بيتحول ٠
   * زي أي خانة مبلغ. الافتراضي `true` لأن أغلب الخانات المهمة بتحتاجه.
   */
  function open(props = {}, { onEmpty = true } = {}) {
    const scope = 'nf-' + ++seq;
    const render = (extra) => {
      stub.__beginRender(scope);
      const tree = mod.default({ value: 0, onChange: () => {}, ...props, ...extra });
      for (const eff of stub.__takeEffects()) { try { eff(); } catch { /* document وهمي */ } }
      return findInput(tree)[0];
    };
    const treeOf = (extra) => {
      stub.__beginRender(scope);
      const t = mod.default({ value: 0, onChange: () => {}, ...props, ...extra });
      for (const eff of stub.__takeEffects()) { try { eff(); } catch { /* document وهمي */ } }
      return t;
    };
    const hintOf = () => {
      const tree = treeOf({});
      const walk = (n, out = []) => {
        if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return out; }
        if (!n || typeof n !== 'object') return out;
        if (Array.isArray(n)) { n.forEach((x) => walk(x, out)); return out; }
        if (n.props && n.props.children) [].concat(n.props.children).forEach((c) => walk(c, out));
        else if (typeof n === 'string') out.push(n);
        return out;
      };
      return walk(tree).join(' ');
    };
    const first = render({});
    return {
      type: first && first.props.type,
      send(value) {
        const sent = [], empties = [], raws = [];
        const input = render({
          onChange: (v) => sent.push(v),
          onRawText: (r) => raws.push(r),
          ...(onEmpty ? { onEmpty: () => empties.push(1) } : {})
        });
        input.props.onChange({ target: { value } });
        // الصندوق بعد الكتابة: بنعيد الرسم في نفس النطاق ونقرا `value` الظاهر.
        const shownInput = render({
          onChange: (v) => sent.push(v),
          onRawText: (r) => raws.push(r),
          ...(onEmpty ? { onEmpty: () => empties.push(1) } : {})
        });
        const picks = findPicks(treeOf({}));
      return { sent, empties, raws, shown: shownInput && shownInput.props.value, hint: hintOf(), picks };
      },
      /** الخروج من الخانة: `onBlur` الحقيقي، وبعده الصندوق زي ما هو معروض. */
      blur() {
        const sent = [], raws = [];
        const input = render({ onChange: (v) => sent.push(v), onRawText: (r) => raws.push(r) });
        input.props.onBlur();
        const shownInput = render({ onChange: (v) => sent.push(v), onRawText: (r) => raws.push(r) });
        return { sent, raws, shown: shownInput && shownInput.props.value };
      },
      /** ضغطة على زر الحسم (data-ambiguous-pick) — ترجّع اللي اتبعت واللي ظاهر بعدها. */
      pick(value) {
        const sent = [], raws = [];
        const before = treeOf({ onChange: (v) => sent.push(v), onRawText: (r) => raws.push(r) });
        const btn = findPicks(before).find((b) => String(b.props['data-ambiguous-pick']) === String(value));
        if (!btn) throw new Error('مفيش زر حسم بالقيمة ' + value + ' — الموجود: ' + findPicks(before).map((b) => b.props['data-ambiguous-pick']).join(', '));
        btn.props.onClick();
        const shownInput = render({ onChange: (v) => sent.push(v), onRawText: (r) => raws.push(r) });
        return { sent, raws, shown: shownInput && shownInput.props.value, picks: findPicks(treeOf({})) };
      },
      /** ضغطة كيبورد على الخانة (الأسهم مثلًا) */
      key(k) {
        const sent = [], raws = [];
        const input = render({ onChange: (v) => sent.push(v), onRawText: (r) => raws.push(r) });
        let prevented = false;
        input.props.onKeyDown({ key: k, preventDefault() { prevented = true; } });
        const shownInput = render({ onChange: (v) => sent.push(v), onRawText: (r) => raws.push(r) });
        return { sent, raws, prevented, shown: shownInput && shownInput.props.value };
      }
    };
  }

  return {
    open,
    hasComponent: typeof mod.default === 'function',
    listFieldIssues: mod.listFieldIssues,
    resetFieldIssues: mod.resetFieldIssues,
    fieldIssuesMessage: mod.fieldIssuesMessage,
  };
}
