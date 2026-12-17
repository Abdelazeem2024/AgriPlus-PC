/**
 * M-102 — كلمة فيها «شهر» أو «اسبوع» أو «يوم» كجزء مش تاريخ.
 * M-101 — «آخر N سنوات» و«آخر سنتين» لازم يبقوا مدى، مش null.
 *
 * العيب (M-102): مطابقة التاريخ كانت substring على النص كله، فـ«الشهرية» فيها «الشهر»
 * فاتمسكت كتاريخ ورجّعت ١–١١ ديسمبر. نفس الحاجة «الاسبوعية» و«الربع الخامس» (فيها «امس»).
 * الإصلاح حدود كلمة، مش regex أوسع: الكلمة التاريخية تتحسب بس لو مفيش حرف ملزوق بعدها،
 * والمسموح قبلها مسافة/ترقيم أو حرف جر واحد (و ف ب ل ك).
 *
 * نوع الحارس: **بيشغّل المنتج** — بينادي `extractTemporalScope` من `src/lib/ai/dateParser.ts`.
 * حد القياس: بيقيس النطاق اللي الدالة بترجّعه (أو null). مش بيقيس اللي بيتعرض على الشاشة.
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

const out = path.join(os.tmpdir(), `agri-m102-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/ai/dateParser.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const { extractTemporalScope } = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const NOW = new Date(2026, 11, 11, 12, 0, 0);
const range = (q) => extractTemporalScope(q, NOW).dateRange;
const show = (r) => (r ? `${r.from}..${r.to} (${r.label})` : 'null');

await test('M-102: «مبيعات الشهرية» ⇒ مفيش تاريخ (مش ١–١١ ديسمبر)', () => {
  const r = range('مبيعات الشهرية');
  assert.equal(r, null, 'اتقرأت كتاريخ: ' + show(r));
});

await test('M-102: «مبيعات الاسبوعية» ⇒ مفيش تاريخ', () => {
  const r = range('مبيعات الاسبوعية');
  assert.equal(r, null, 'اتقرأت كتاريخ: ' + show(r));
});

await test('M-102: «الربع الخامس» ⇒ مفيش تاريخ (مش «أمس» جوّه «الخامس»)', () => {
  const r = range('الربع الخامس');
  assert.equal(r, null, 'اتقرأت كتاريخ: ' + show(r));
});

await test('ضوابط: الحالات اللي كانت صح تفضل صح', () => {
  for (const q of ['مبيعات يومية', 'مبيعات شهري', 'مبيعات سنوية', 'سنتين', 'مبيعات يوم الجمعة']) {
    const r = range(q);
    assert.equal(r, null, `«${q}» بقت تاريخ: ` + show(r));
  }
});

await test('ضوابط: الكلام الصح لسه بيتقرا تاريخ', () => {
  const cases = [
    ['مبيعات الشهر', '2026-12-01', '2026-12-11'],
    ['مبيعات بالشهر', '2026-12-01', '2026-12-11'],
    ['مبيعات الشهر ده', '2026-12-01', '2026-12-11'],
    ['مبيعات النهارده', '2026-12-11', '2026-12-11'],
    ['مبيعات امبارح', '2026-12-10', '2026-12-10'],
    ['مبيعات الشهر اللي فات', '2026-11-01', '2026-11-30']
  ];
  const bad = [];
  for (const [q, from, to] of cases) {
    const r = range(q);
    if (!r || r.from !== from || r.to !== to) bad.push(`«${q}» ⇒ ${show(r)} (المتوقع ${from}..${to})`);
  }
  assert.deepEqual(bad, [], bad.join(' | '));
});

await test('M-101: «اخر 3 سنوات» ⇒ مدى من أول سنة', () => {
  const r = range('اخر 3 سنوات');
  assert.ok(r, 'لسه null');
  assert.equal(r.from, '2024-01-01', 'البداية: ' + show(r));
  assert.equal(r.to, '2026-12-11');
});

await test('M-101: «اخر سنتين» ⇒ مدى سنتين', () => {
  const r = range('اخر سنتين');
  assert.ok(r, 'لسه null');
  assert.equal(r.from, '2025-01-01', 'البداية: ' + show(r));
  assert.equal(r.to, '2026-12-11');
});

await test('ضابط: «اخر 3 اعوام» زي «اخر 3 سنوات» بالحرف', () => {
  const a = range('اخر 3 سنوات');
  const b = range('اخر 3 اعوام');
  assert.ok(b, '«اعوام» كانت شغالة وبقت null');
  assert.equal(show(a), show(b), 'الاتنين مش زي بعض: ' + show(a) + ' ≠ ' + show(b));
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
