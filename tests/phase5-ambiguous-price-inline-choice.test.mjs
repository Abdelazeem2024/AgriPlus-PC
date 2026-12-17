/**
 * «الرقم اللي على الشاشة هو الرقم اللي هيتحفظ» — الحسم على السطر نفسه.
 *
 * تشغيل حقيقي (١١ ديسمبر): سعر مكتوب «1.500» ظهر عليه «يحتمل قراءتين: 1.5 أو 1,500 — يتحدد عند
 * الحفظ»، وإجمالي السطر فضل 110.00. يعني الشاشة بتقول رقم والقاعدة بتاخد رقم تاني، والفرق ما
 * بيبانش غير بعد الحفظ — على فلوس.
 *
 * الحكم: حسم **على السطر** باختيار صغير جنب الخانة (مش حوار منبثق)، وإجمالي السطر يتحدّث فورًا
 * من السعر المختار × الكمية، ومفيش تلميح بيتعلّم.
 *
 * المقاس: `NumberInput` الحقيقي بيركّب، بنكتب «1.500»، بنشوف الاختيارين، بندوس واحد، ونتأكد إن
 * اللي رجع للمستدعي هو الرقم المختار نفسه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, 'x.js'));
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// الحزمة بتتكتب **جوه الشجرة** عشان `require('react')` يلاقي node_modules — في /tmp كان بيفشل
const out = path.join(ROOT, `.tmp-ambig-${process.pid}.cjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/components/NumberInput.tsx')],
  bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'error',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], jsx: 'automatic',
  loader: { '.ttf': 'empty', '.png': 'empty', '.svg': 'text' },
  nodePaths: [path.join(ROOT, 'node_modules')],
  alias: { '@': path.join(ROOT, 'src') }
});

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const W = dom.window;
global.window = W; global.document = W.document;
global.HTMLElement = W.HTMLElement; global.HTMLInputElement = W.HTMLInputElement;
global.Event = W.Event; global.MouseEvent = W.MouseEvent; global.Node = W.Node;
global.IS_REACT_ACT_ENVIRONMENT = true;
try { Object.defineProperty(global, 'navigator', { value: W.navigator, configurable: true }); } catch { /* ignore */ }

const React = require('react');
const { createRoot } = require('react-dom/client');
const act = React.act;
const NumberInput = require(out).default;

/** يركّب الخانة، بيكتب النص، وبيرجّع النداءات + الـDOM. */
async function mountWith(text) {
  const calls = [];
  const root = createRoot(W.document.getElementById('root'));
  const el = React.createElement(NumberInput, {
    value: 0, showStored: true, fieldLabel: 'سعر الوحدة',
    onChange: (v) => calls.push(v), initialText: text
  });
  await act(async () => { root.render(el); });
  return { calls, root, el };
}

console.log('\n=== السعر الغامض: حسم على السطر ===\n');

await test('١) «1.500» ⇒ اختيارين ظاهرين على السطر، ومفيش «يتحدد عند الحفظ»', async () => {
  const { root } = await mountWith('1.500');
  const txt = (W.document.getElementById('root').textContent || '');
  const box = W.document.querySelector('[data-ambiguous-choice="1"]');
  assert.ok(box, 'مفيش اختيار على السطر: ' + txt);
  const picks = [...W.document.querySelectorAll('[data-ambiguous-pick]')].map((b) => b.getAttribute('data-ambiguous-pick'));
  assert.equal(picks.length, 2, 'عدد الاختيارات: ' + JSON.stringify(picks));
  assert.equal(txt.includes('يتحدد عند الحفظ'), false, 'لسه بتقول «يتحدد عند الحفظ»');
  await act(async () => { root.unmount(); });
});

await test('٢) الضغط على «1500» بيرجّع 1500 للمستدعي (والسطر بيتحدّث)', async () => {
  const { calls, root } = await mountWith('1.500');
  const btn = W.document.querySelector('[data-ambiguous-pick="1500"]');
  assert.ok(btn, 'مفيش اختيار ١٥٠٠');
  await act(async () => { btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  assert.deepEqual(calls, [1500], 'اللي رجع للمستدعي: ' + JSON.stringify(calls));
  await act(async () => { root.unmount(); });
});

await test('٣) والضغط على «1.5» بيرجّع 1.5 — القراءة التانية متاحة بنفس الوضوح', async () => {
  const { calls, root } = await mountWith('1.500');
  const btn = W.document.querySelector('[data-ambiguous-pick="1.5"]');
  assert.ok(btn, 'مفيش اختيار ١٫٥');
  await act(async () => { btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  assert.deepEqual(calls, [1.5], 'اللي رجع للمستدعي: ' + JSON.stringify(calls));
  await act(async () => { root.unmount(); });
});

await test('٤) بعد الاختيار الاختيارات بتختفي (السطر بقى محسوم)', async () => {
  const { root } = await mountWith('1.500');
  const btn = W.document.querySelector('[data-ambiguous-pick="1500"]');
  await act(async () => { btn.dispatchEvent(new W.MouseEvent('click', { bubbles: true })); });
  const box = W.document.querySelector('[data-ambiguous-choice="1"]');
  assert.equal(box, null, 'الاختيارات لسه ظاهرة بعد الحسم');
  await act(async () => { root.unmount(); });
});

await test('٥) ضابط: سعر واضح ⇒ مفيش اختيارات خالص', async () => {
  const { root } = await mountWith('1500');
  assert.equal(W.document.querySelector('[data-ambiguous-choice="1"]'), null, 'اختيارات ظهرت على سعر واضح');
  await act(async () => { root.unmount(); });
});

try { fs.unlinkSync(out); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
