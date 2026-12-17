/**
 * تاريخ فاضي/تالف في البيانات ما بيوقعش الشاشة.
 *
 * المقيس على 1.7.30 (قارئ F): `formatDate('')` بترمي `RangeError` من `Intl.format`،
 * و`ErrorBoundary` بيستبدل البرنامج بشاشة «حدث خطأ في الواجهة». والحفظ بيكتب `date || saveDate`
 * فسطر بتاريخ فاضي بيوصل للعرض وبيقفل كل القوايم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-fmt-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/utils.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const u = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) تاريخ فاضي أو تالف بيرجّع «—» بدل ما يرمي', () => {
  for (const bad of ['', '   ', 'not-a-date', null, undefined]) {
    assert.equal(u.formatDate(bad), '—', 'formatDate(' + JSON.stringify(bad) + ')');
    assert.equal(u.formatDateTime(bad), '—', 'formatDateTime(' + JSON.stringify(bad) + ')');
  }
});

test('٢) ضابط: التاريخ الصحيح لسه بيتعرض زي ما هو', () => {
  const out = u.formatDate('2026-12-01');
  assert.ok(/\d/.test(out) && out !== '—', 'التاريخ الصحيح اتغيّر: ' + out);
  assert.equal(u.formatDate(new Date(2026, 11, 1)), out, 'Date والـYYYY-MM-DD ادّوا نتيجتين');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
