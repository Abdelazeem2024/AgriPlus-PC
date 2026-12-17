/**
 * تاريخ الفاتورة بيتحسب وقت الحفظ، مش وقت ما الشاشة اتفتحت.
 *
 * المقيس على جهاز المالك (١١ ديسمبر ١١:١١ م · القاهرة): رقم الفاتورة `INV-261211-9921`
 * (اتولّد وقت الحفظ ⇒ ١١) وتاريخها المحفوظ «10 ديسمبر 2026». السبب: `date` بيتقرا مرة واحدة
 * في `useState(todayLocalDate())` وقت فتح الشاشة، والرقم بيتولّد وقت الحفظ.
 *
 * الحارس بيقيس الدالة اللي بتحسم التاريخ، بـ`now` محقون — مش بساعة الجهاز — في توقيتين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `invdatesave-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/utils.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const u = await import(out);
const src = fs.readFileSync(path.join(ROOT, 'src/pages/NewInvoice.tsx'), 'utf8');

console.log('\n=== تاريخ الفاتورة وقت الحفظ ===\n');

await test('١) الشاشة مفتوحة من إمبارح، والتاريخ ما اتلمسش ⇒ تاريخ الحفظ هو النهاردة', () => {
  // now محقون: ١١ ديسمبر ٢٠٢٦ · ٢٣:١١ القاهرة
  const now = new Date(2026, 11, 11, 23, 11, 0);
  assert.equal(u.invoiceDateOnSave('2026-12-10', false, now), '2026-12-11',
    'التاريخ المحفوظ فضل يوم فات — الرقم هيقول ١١ والتاريخ ١٠');
});

await test('٢) والموظف اللي كتب تاريخ بنفسه هو الحاكم', () => {
  const now = new Date(2026, 11, 11, 23, 11, 0);
  assert.equal(u.invoiceDateOnSave('2026-12-05', true, now), '2026-12-05', 'تاريخ الموظف اتغيّر');
});

await test('٣) ونفس السلوك في توقيتين مختلفين', () => {
  const now = new Date(2026, 11, 11, 23, 59, 0);
  assert.equal(u.invoiceDateOnSave('2026-12-01', false, now), '2026-12-11');
});

await test('٤) والشاشة بتستخدمها فعلاً وقت الحفظ، وبتعلّم «اتلمس»', () => {
  assert.match(src, /invoiceDateOnSave\(date, dateEdited\)/, 'الشاشة مش بتحسب التاريخ وقت الحفظ');
  assert.match(src, /setDateEdited\(true\)/, 'الخانة مش بتعلّم إن الموظف لمسها');
});

await test('٥) ونفس النمط في مرتجع العميل ومرتجع المندوب (مش الفاتورة بس)', () => {
  for (const f of ['src/pages/CustomerReturns.tsx', 'src/pages/RepresentativeReturns.tsx']) {
    const page = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.match(page, /invoiceDateOnSave\(date, dateEdited\)/, f + ' لسه بيحفظ تاريخ وقت الفتح');
    assert.match(page, /setDateEdited\(true\)/, f + ' مش بعلّم إن الخانة اتلمست');
  }
});

fs.rmSync(out, { force: true });
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
