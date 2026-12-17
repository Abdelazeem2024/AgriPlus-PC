/**
 * البند ١٠ (قايمة المشرف على 365b2e68f045): مرتجع مندوب بتكلفة مجهولة ⇒
 * `value:null · source:"unknown" · excluded:true` — الكمية ترجع، والقيمة ما تتخترعش.
 * والحارس ده بيقيس الدالة اللي كل سطح بيقرأ منها، مش نص في الشاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `rep-unknown-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { getRepresentativeReturnValueBreakdown, getStockReceiptValueBreakdown } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { getRepresentativeReturnValueBreakdown } = await import(out);

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// سطر بتكلفة مجهولة: بلا unitPrice، وبلا totalValue مخزَّن
const unknown = getRepresentativeReturnValueBreakdown(
  { id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-13', totalValue: undefined,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 4, unitPrice: undefined }] },
  [{ id: 'p1', name: 'صنف', unit: 'عبوة' }]
);
console.log('  المجهول:', JSON.stringify(unknown));
eq('١) القيمة null مش صفر', unknown.value, null);
eq('٢) المصدر «unknown»', unknown.source, 'unknown');
eq('٣) السطر مستبعد ومعدود', [unknown.excluded, unknown.unknownLines], [true, 1]);
eq('٤) والاسم متسجّل', unknown.unknownNames.length, 1);

// سطر بتكلفة معروفة ⇒ القيمة محسوبة من السطور (عشان الحارس ما يبقاش أخضر على دالة بتقول unknown دايماً)
const known = getRepresentativeReturnValueBreakdown(
  { id: 'rr2', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-13', totalValue: undefined,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 4, unitPrice: 120 }] },
  [{ id: 'p1', name: 'صنف', unit: 'عبوة' }]
);
console.log('  المعروف:', JSON.stringify(known));
eq('٥) المعروف: ٤٨٠ من السطور', [known.value, known.source, known.excluded], [480, 'lines', false]);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
