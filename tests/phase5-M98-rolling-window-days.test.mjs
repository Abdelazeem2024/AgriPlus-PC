/**
 * M-98 — «آخر شهر» و«آخر سنة» لازم يكونوا نافذة أيام ثابتة.
 *
 * العيب: الكود كان `setMonth(now.getMonth() - 1)` ثم `+1 يوم`. في نهاية الشهر الطويل
 * (٣١ مارس مثلاً) الطرح بيطيح لشهر أقصر فيتزحلق: ٣١ مارس − شهر = ٣ مارس، فالنافذة تبقى
 * ٢٨ يوم والعنوان بيقول «آخر ٣٠ يوماً». وفي يناير/أغسطس بتطلع ٣١ يوم.
 *
 * نوع الحارس: **بيشغّل المنتج** — بيستورد `extractTemporalScope` من `src/lib/ai/dateParser.ts`
 * ويحسب عدد أيام النافذة اللي رجعت فعلاً.
 * حد القياس: بيقيس `from`/`to` اللي الدالة بترجّعها، مش اللي بيتعرض على الشاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `agri-m98-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/ai/dateParser.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const { extractTemporalScope } = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysInclusive = (from, to) =>
  Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1;

const MONTH_ENDS = [
  [2026, 0, 31], [2026, 1, 28], [2026, 2, 31], [2026, 2, 30], [2026, 4, 31],
  [2026, 6, 31], [2026, 7, 31], [2026, 9, 31], [2026, 11, 31], [2028, 1, 29]
];

await test('«آخر شهر» = ٣٠ يوم بالظبط في كل نهايات الشهور', () => {
  const bad = [];
  for (const [y, m, d] of MONTH_ENDS) {
    const now = new Date(y, m, d, 12, 0, 0);
    const r = extractTemporalScope('تقرير اخر شهر', now);
    assert.ok(r.dateRange, `مفيش نطاق لـ${ymd(now)}`);
    assert.equal(r.dateRange.to, ymd(now), `النهاية غلط لـ${ymd(now)}`);
    const n = daysInclusive(r.dateRange.from, r.dateRange.to);
    if (n !== 30) bad.push(`${ymd(now)} ⇒ ${r.dateRange.from}..${r.dateRange.to} = ${n} يوم`);
  }
  assert.deepEqual(bad, [], 'النافذة مش ٣٠ يوم:\n       ' + bad.join('\n       '));
});

await test('«آخر سنة» = ٣٦٥ يوم بالظبط (بما فيها سنة كبيسة)', () => {
  const bad = [];
  for (const [y, m, d] of [[2026, 0, 31], [2026, 2, 31], [2028, 1, 29], [2028, 2, 1], [2026, 11, 11]]) {
    const now = new Date(y, m, d, 12, 0, 0);
    const r = extractTemporalScope('مبيعات اخر سنه', now);
    assert.ok(r.dateRange, `مفيش نطاق لـ${ymd(now)}`);
    const n = daysInclusive(r.dateRange.from, r.dateRange.to);
    if (n !== 365) bad.push(`${ymd(now)} ⇒ ${r.dateRange.from}..${r.dateRange.to} = ${n} يوم`);
  }
  assert.deepEqual(bad, [], 'النافذة مش ٣٦٥ يوم:\n       ' + bad.join('\n       '));
});

await test('الوسط العادي ما اتغيرش: ١١ ديسمبر ⇒ ١٢ نوفمبر .. ١١ ديسمبر', () => {
  const r = extractTemporalScope('تقرير اخر شهر', new Date(2026, 11, 11, 12, 0, 0));
  assert.equal(r.dateRange.from, '2026-11-12');
  assert.equal(r.dateRange.to, '2026-12-11');
  assert.match(r.dateRange.label, /30/);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
