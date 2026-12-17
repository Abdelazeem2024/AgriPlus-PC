/**
 * PC-107 (قرار ١٤ ديسمبر): مفيش فاتورة بلا سطور.
 *
 * العيب اللي الحارس ده بيمنعه: `invoiceItemsGate` كان بيرجّع `confirm` («هل تريد الاستمرار؟»)
 * لما فيه مبلغ مسدد وبلا أصناف — الموظف يدوس «نعم» ثم **المتجر يرفض الحفظ**. وعد بمسار مسدود.
 *
 * الحارس بيقيس من البابين: الدالة نفسها، والستور اللي بيحفظ فعلاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `inv-gate-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { invoiceItemsGate, invoiceSaveGate } from ${JSON.stringify(path.join(ROOT, 'src/lib/invoiceSaveGate.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { invoiceItemsGate, invoiceSaveGate } = await import(out);

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const paidOnly = invoiceItemsGate(0, 150);
console.log('  بلا أصناف ومسدد ١٥٠:', JSON.stringify(paidOnly));
eq('١) مفيش confirm على «بلا أصناف + مسدد»', paidOnly && paidOnly.kind, 'alert');
eq('٢) والرسالة بتقول إنها مش بتتحفظ', /مش بتتحفظ/.test(String(paidOnly && paidOnly.message)), true);

const empty = invoiceItemsGate(0, 0);
eq('٣) بلا أصناف وبلا مسدد: تنبيه مش سؤال', empty && empty.kind, 'alert');

eq('٤) فاتورة فيها سطر: البوابة ساكتة', invoiceItemsGate(1, 0), null);

const gate = invoiceSaveGate({ itemCount: 0, paidNow: 150, total: 0, currency: 'ج.م' });
eq('٥) البوابة الكاملة: alert مش confirm', gate && gate.kind, 'alert');

// ٦) سلوك مش نص: كل حالة «بلا أصناف» بترجّع تنبيه — لو رجع `confirm` في أي تركيبة، الحارس يحمر
const combos = [0, 1, 50, 150, 5000].map((paid) => invoiceItemsGate(0, paid));
eq('٦) كل تركيبات «بلا أصناف» تنبيهات (مفيش سؤال في أي واحدة)', combos.map((g) => (g && g.kind) || 'silent'), ['alert', 'alert', 'alert', 'alert', 'alert']);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
