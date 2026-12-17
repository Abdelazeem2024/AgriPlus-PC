/**
 * البند 43 — مكوّن تنسيق العملة بيتعمل لكل خلية.
 *
 * العيب: `formatMoney` في `src/lib/utils.ts` بيعمل `new Intl.NumberFormat(...)` جوّه الدالة،
 * وبتتنادى **لكل خلية** في كل جدول وكل ورقة. إنشاء `Intl.NumberFormat` عملية غالية،
 * فتكرارها مرة لكل رقم هو مصدر البطء.
 *
 * نوع الحارس: **بيشغّل المنتج** — بيراقب منشئ `Intl.NumberFormat` الحقيقي وهو بيحزم
 * `utils.ts` نفسه وينادي `formatMoney` عدد كبير من المرات.
 * حد القياس: بيقيس **عدد مرات الإنشاء** ونص المخرجات. مش بيقيس زمن العرض على الشاشة.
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

// عدّاد على المنشئ الحقيقي — لازم يتركّب قبل تحميل الوحدة، عشان نعدّ أي إنشاء على مستوى الوحدة كمان
const RealNF = Intl.NumberFormat;
let constructed = 0;
const spy = new Proxy(RealNF, {
  construct(target, args, newTarget) { constructed++; return Reflect.construct(target, args, newTarget); },
  apply(target, thisArg, args) { constructed++; return Reflect.apply(target, thisArg, args); }
});
globalThis.Intl.NumberFormat = spy;
// نفس العيب في التواريخ — عدّاد تاني
const RealDTF = Intl.DateTimeFormat;
let dateConstructed = 0;
const dtfSpy = new Proxy(RealDTF, {
  construct(target, args, newTarget) { dateConstructed++; return Reflect.construct(target, args, newTarget); },
  apply(target, thisArg, args) { dateConstructed++; return Reflect.apply(target, thisArg, args); }
});
globalThis.Intl.DateTimeFormat = dtfSpy;

const out = path.join(os.tmpdir(), `agri-item43-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { formatMoney, formatCurrency, formatDate, formatDateTime } from ${JSON.stringify(path.resolve('src/lib/utils.ts'))};`,
    resolveDir: path.resolve('.'), loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const { formatMoney, formatDate, formatDateTime } = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }
// العدّاد يفضل مركّب طول الاختبارات — استرجاعه بدري كان بيخلّي الحارس أعمى وبيعدّ التحميل بس
const atImport = constructed;

await test('٢٠٠٠ خلية ⇒ مفيش منشئ جديد لكل خلية', () => {
  constructed = 0;
  for (let i = 0; i < 2000; i++) formatMoney(1234.5 + i, 'ج.م');
  assert.ok(constructed <= 1, `اتعمل ${constructed} منشئ لـ٢٠٠٠ خلية (المسموح ١ على الأكثر)`);
});

await test('المخرجات ما اتغيرتش بالحرف', () => {
  assert.equal(formatMoney(1234.5), '1,234.50 ج.م');
  assert.equal(formatMoney(-1234.5), '\u200E-1,234.50 ج.م');
  assert.equal(formatMoney(0), '0.00 ج.م');
  assert.equal(formatMoney(1234.5, 'ر.س'), '1,234.50 ر.س');
  assert.equal(formatMoney(Number.NaN), 'غير معروف');
  assert.equal(formatMoney(Infinity), 'غير معروف');
});

await test('ضابط: الإنشاء على مستوى الوحدة مرة واحدة على الأكثر (مش لكل نداء)', () => {
  assert.ok(atImport <= 2, `الوحدة نفسها عملت ${atImport} منشئ وقت التحميل`);
});

await test('٢٠٠٠ تاريخ ⇒ مفيش منشئ DateTimeFormat جديد لكل خلية', () => {
  dateConstructed = 0;
  for (let i = 0; i < 2000; i++) {
    formatDate('2026-12-' + String((i % 28) + 1).padStart(2, '0'));
    formatDateTime('2026-12-' + String((i % 28) + 1).padStart(2, '0') + 'T10:00:00Z');
  }
  assert.ok(dateConstructed <= 2, `اتعمل ${dateConstructed} منشئ DateTimeFormat لـ٢٠٠٠ خلية`);
});

globalThis.Intl.NumberFormat = RealNF;
globalThis.Intl.DateTimeFormat = RealDTF;

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
