/**
 * PC-052 (قرار المالك ١٥ ديسمبر): «لماذا هذا الرقم؟» ما يخالفش رصيد العميل عند مبالغ غير مقروءة.
 *
 * المقيس: `getCustomerBalance` بتستبعد المستند غير المقروء وتعدّه (AG-P2)، بينما سطور
 * «لماذا هذا الرقم؟» كانت بتجمع نفس المستند بصفر/NaN — فالسطر الحسابي يقول رقماً غير اللي على
 * الشاشة عند أي بيانات قديمة فيها نص في خانة مبلغ.
 *
 * الحارس بيقارن **المجموع اللي الشاشة بتعرضه** (whyCustomerBalance) بالرقم اللي `getCustomerBalance`
 * بترجعه — الدالتين اللي الشاشة والورق بيقرأوا منهما.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : HERE;
const out = path.join(HERE, 'node_modules', '.tmp', `pc052-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export * as why from ${JSON.stringify(path.join(ROOT, 'src/lib/whyBalance.ts'))};\nexport * as acc from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  nodePaths: [path.join(HERE, 'node_modules')],
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], loader: { '.ttf': 'dataurl' }
});
const { why, acc } = await import(out);

const NOW = '2026-12-11T10:00:00.000Z';
const CUSTOMER = { id: 'c1', name: 'مزارع', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW };

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// بيانات فيها مستند غير مقروء واحد في كل جدول (نص في خانة المبلغ)
const data = {
  invoices: [
    { id: 'i1', customerId: 'c1', total: 500, date: '2026-12-01', items: [] },
    { id: 'i2', customerId: 'c1', total: 'غير مقروء', date: '2026-12-02', items: [] }
  ],
  collections: [
    { id: 'k1', customerId: 'c1', amount: 100, date: '2026-12-03' },
    { id: 'k2', customerId: 'c1', amount: '150-200', date: '2026-12-04' }
  ],
  returns: [
    { id: 'r1', customerId: 'c1', total: 50, refundAmount: 0, date: '2026-12-05', items: [] },
    { id: 'r2', customerId: 'c1', total: 'كلام', refundAmount: 0, date: '2026-12-06', items: [] }
  ]
};

const balance = acc.getCustomerBalance(CUSTOMER, data);
const whyRes = why.whyCustomerBalance(CUSTOMER, data);
console.log('  رصيد الدالة:', balance, '· مجموع السطور:', whyRes.total, '· مستبعد:', whyRes.excludedRecords);
eq('١) مجموع سطور «لماذا هذا الرقم؟» = الرصيد اللي على الشاشة', whyRes.total, balance);
eq('٢) والرقم هو المعروف بس (٥٠٠ − ١٠٠ − ٥٠)', whyRes.total, 350);
eq('٣) والمستبعد بيتعدّ (٣ مستندات)', whyRes.excludedRecords, 3);

// بلا مستندات غير مقروءة: مفيش استبعاد، والمجموع لسه مطابق
const clean = {
  invoices: [{ id: 'i1', customerId: 'c1', total: 500, date: '2026-12-01', items: [] }],
  collections: [{ id: 'k1', customerId: 'c1', amount: 100, date: '2026-12-03' }],
  returns: []
};
eq('٤) بيانات نظيفة: مفيش استبعاد', why.whyCustomerBalance(CUSTOMER, clean).excludedRecords, 0);
eq('٥) والمجموع مطابق للرصيد', why.whyCustomerBalance(CUSTOMER, clean).total, acc.getCustomerBalance(CUSTOMER, clean));

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
