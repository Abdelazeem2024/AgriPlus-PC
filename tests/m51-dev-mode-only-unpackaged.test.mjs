/**
 * M-51 — وضع التطوير ما يتفعّلش بمتغير بيئة.
 *
 * المقيس قبل: `main.cjs` كان `isDev = process.env.NODE_ENV === 'development'`، وساعتها بينادي
 * `loadURL('http://localhost:5173')` و`openDevTools`. يعني النسخة المبنية اللي اشتغلت في بيئة
 * فيها `NODE_ENV=development` بتفتح localhost وdevtools. القرار: `!app.isPackaged` — حقيقة
 * التغليف، مش متغير.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const src = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('isDev معرّفة على `!app.isPackaged`', () => {
  const m = /const isDev = ([^;]+);/.exec(src);
  assert.ok(m, 'مفيش تعريف لـisDev في main.cjs');
  assert.equal(m[1].trim(), '!app.isPackaged', 'isDev معرّفة على: ' + m[1].trim());
});

test('مفيش أي فحص لمتغير بيئة بيفتح وضع التطوير', () => {
  assert.ok(!/NODE_ENV\s*===\s*['"]development['"]/.test(src),
    'main.cjs لسه بيفحص NODE_ENV === "development" — متغير بيئة بيفتح localhost/devtools');
});

test('فرع التطوير (localhost/devtools) محكوم بـisDev', () => {
  const i = src.indexOf("if (isDev) {");
  assert.ok(i > 0, 'فرع التطوير مش محكوم بـisDev');
  const block = src.slice(i, i + 400);
  assert.ok(/localhost:5173/.test(block), 'الفرع مش هو فرع localhost');
  assert.ok(/openDevTools/.test(block), 'الفرع مش هو فرع devtools');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
