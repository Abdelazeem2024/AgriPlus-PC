/**
 * «من» بعد «إلى» ⇒ تنبيه، مش أصفار.
 * المقيس على 1.7.30 (قارئ G): الفلتر بيرجّع صفر لكل صف والتقارير بتعرض أصفاراً بلا أي تنبيه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tmp = path.join(os.tmpdir(), `agri-period-${process.pid}.mjs`);
let m;
try {
  require('esbuild').buildSync({
    stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/periodRange.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile: tmp
  });
  m = await import(pathToFileURL(tmp).href);
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
} catch (e) {
  console.log('  ✗ ٠) المكتبة مش موجودة — الحارس مش قادر يقيس:', e.message.split('\n')[0]);
  console.log('\nالنتيجة: 0 ناجح · 1 فاشل\n');
  process.exit(1);
}

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) من > إلى ⇒ مقلوب', () => {
  assert.equal(m.isInvertedPeriod('2026-12-31', '2026-12-01'), true);
});

test('٢) من = إلى أو من < إلى ⇒ سليم (ضابط)', () => {
  assert.equal(m.isInvertedPeriod('2026-12-01', '2026-12-01'), false);
  assert.equal(m.isInvertedPeriod('2026-12-01', '2026-12-31'), false);
  assert.equal(m.isInvertedPeriod('', '2026-12-31'), false);
  assert.equal(m.isInvertedPeriod('2026-12-01', ''), false);
});

test('٣) الرسالة بتقول إن السبب هو الفلتر مش صفر حركة', () => {
  assert.ok(m.INVERTED_PERIOD_MESSAGE.includes('الفترة مقلوبة'), m.INVERTED_PERIOD_MESSAGE);
  assert.ok(m.INVERTED_PERIOD_MESSAGE.includes('الفلتر'), 'الرسالة لازم تسمّي السبب');
});

test('٤) الشاشتان بيعرضوا التنبيه فعلاً (الوصل مش بس المكتبة)', () => {
  for (const f of ['src/pages/Reports.tsx', 'src/pages/Profits.tsx']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(/isInvertedPeriod\(/.test(src), `${f}: مفيش فحص للفترة المقلوبة`);
    assert.ok(/INVERTED_PERIOD_MESSAGE/.test(src), `${f}: مفيش عرض للتنبيه`);
  }
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
