/**
 * تاريخ المستند مطلوب — والحفظ ما بيكتبش بديلاً صامتاً.
 * المقيس على 1.7.30 (قارئ F): سبع شاشات بتحفظ بلا فحص للتاريخ، و`date || saveDate` بيكتب يوم UTC،
 * وسطر بتاريخ فاضي بيوقع القوايم (`formatDate` بترمي).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tmp = path.join(os.tmpdir(), `agri-docdate-${process.pid}.mjs`);
require('esbuild').buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/documentDate.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const m = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) تاريخ فاضي ⇒ مرفوض برسالة مسمّاة', () => {
  const r = m.checkDocumentDate('', 'تاريخ الفاتورة');
  assert.equal(r.ok, false);
  assert.ok(/مطلوب/.test(r.message) && r.message.includes('تاريخ الفاتورة'), 'الرسالة: ' + r.message);
});

test('٢) تاريخ تالف أو غير موجود في التقويم ⇒ مرفوض', () => {
  assert.equal(m.checkDocumentDate('2026-13-01').ok, false);
  assert.equal(m.checkDocumentDate('2026-02-30').ok, false);
  assert.equal(m.checkDocumentDate('abc').ok, false);
});

test('٣) ضابط: تاريخ صحيح ⇒ مقبول زي ما هو', () => {
  const r = m.checkDocumentDate('2026-12-01');
  assert.equal(r.ok, true);
  assert.equal(r.value, '2026-12-01');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
