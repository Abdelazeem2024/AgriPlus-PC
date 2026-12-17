/**
 * tip25 — قائمة بحث العميل في الأرباح: نفس حكم خلية الجدول.
 *
 * قبل (8dfc73fb): القائمة كانت بتعرض c.profit (٩٠٠٫٠٠) والخلية بتعرض c.knownProfit («غير معروف»)
 * لنفس العميل ونفس الداتا — فرق ٦٠٠ على نفس الصفحة. بعد: الدالة الواحدة customerSuggestionValue
 * بتقول «غير معروف» + عدّاد البنود المجهولة، أو الربح المعروف لما كله معروف.
 *
 * حدّ الدليل: التست بيقيس حكم القائمة (الدالة اللي القائمة بترسم بيها) وتأكيد الربط في المصدر،
 * مش الشاشة مرسومة — الصفحة محمية بكلمة مرور والهارنس مش بيكمّل الدخول.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const tmp = path.join(ROOT, `.tip25prof-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { customerSuggestionValue } from ${JSON.stringify(path.resolve(ROOT, 'src/pages/Profits.tsx'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent',
  loader: { '.png': 'empty', '.svg': 'empty' }
});
const mod = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

test('عميل عنده بند مجهول: «غير معروف» + عدّاد، مش رقم', () => {
  const r = mod.customerSuggestionValue({ knownProfit: 0, unknownCostLines: 1 });
  assert.equal(r.kind, 'unknown');
  assert.equal(r.unknownLines, 1);
});

test('عميل كله معروف: النوع known والقيمة هي الربح المعروف', () => {
  const r = mod.customerSuggestionValue({ knownProfit: 150, unknownCostLines: 0 });
  assert.equal(r.kind, 'known');
  assert.equal(r.value, 150);
});

test('العدّاد بيتعدّد: 3 بنود مجهولة = 3', () => {
  assert.equal(mod.customerSuggestionValue({ knownProfit: -50, unknownCostLines: 3 }).unknownLines, 3);
});

test('ربط: القائمة بترسم بالدالة، ومفيش c.profit في صف القائمة', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  assert.match(src, /customerSuggestionValue\(c\)\.kind === 'unknown'/);
  assert.match(src, /customerSuggestionValue\(c\)\.unknownLines\} بند تكلفته غير معروفة/);
  assert.doesNotMatch(src, /formatCurrency\(c\.profit\)/);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
