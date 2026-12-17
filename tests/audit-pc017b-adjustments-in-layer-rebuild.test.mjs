/**
 * PC-017ب (قرار عبدالعظيم ١٤ ديسمبر): تسويات الجرد **تصحيح كمية مش شراء**.
 * - الزيادة بتدخل إعادة بناء الطبقات كطبقة كمية بتكلفة **غير معروفة** (مش صفر ومش مخترعة).
 * - النقص بيتشال من الطبقات FIFO.
 * - الطبقات تساوي المخزون دايماً، والقيمة المعروفة تبقى معروفة بس.
 *
 * مقاس: صنف مخزونه ١٠ (٥ بطبقة ٦٠ + ٥ بتسوية جرد) ⇒ الطبقات ١٠ · القيمة المعروفة ٣٠٠ · unknownQty ٥.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import esbuild from 'esbuild';
const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `pc017b-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' } });
const acc = await import(out);
assert.equal(typeof acc.reallocateProductFifo, 'function', 'reallocateProductFifo مش موجودة');

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const PID = 'p1';
const receipts = [{ id: 'rc1', date: '2026-12-01', items: [{ productId: PID, productName: 'صنف', quantity: 5, unitCost: 60 }] }];
const adjustments = [{ id: 'a1', date: '2026-12-05', adjustmentType: 'extra_batch', items: [{ productId: PID, productName: 'صنف', deltaQuantity: 5, unitCost: 0, costUnknown: true }] }];

const res = acc.reallocateProductFifo({ productId: PID, invoices: [], receipts, openingDocs: [], returns: [], repReturns: [], adjustments });
const totalQty = res.layers.reduce((s, l) => s + Number(l.quantity || 0), 0);
const knownValue = res.layers.filter(l => !l.costUnknown).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0);
const unknownQty = res.layers.filter(l => l.costUnknown).reduce((s, l) => s + Number(l.quantity || 0), 0);
console.log(`  طبقات=${totalQty} · قيمة معروفة=${knownValue} · غير معروفة=${unknownQty} · ${JSON.stringify(res.layers.map(l => ({ q: l.quantity, c: l.unitCost, u: !!l.costUnknown })))}`);
eq('١) الطبقات = المخزون ١٠', totalQty, 10);
eq('٢) القيمة المعروفة ٣٠٠', knownValue, 300);
eq('٣) والوحدات بلا تكلفة ٥', unknownQty, 5);
eq('٤) ومفيش طبقة بسعر مخترع (صفر معلوم)', res.layers.some(l => !l.costUnknown && Number(l.unitCost) === 0), false);

// تسوية نقص: ٢ وحدات بتتشال FIFO
const adjMinus = [{ id: 'a2', date: '2026-12-06', adjustmentType: 'reconciliation', items: [{ productId: PID, productName: 'صنف', deltaQuantity: -2, unitCost: 60 }] }];
const res2 = acc.reallocateProductFifo({ productId: PID, invoices: [], receipts, openingDocs: [], returns: [], repReturns: [], adjustments: [...adjustments, ...adjMinus] });
const qty2 = res2.layers.reduce((s, l) => s + Number(l.quantity || 0), 0);
const known2 = res2.layers.filter(l => !l.costUnknown).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0);
console.log(`  بعد تسوية نقص ٢: طبقات=${qty2} · معروفة=${known2}`);
eq('٥) الطبقات بقت ٨', qty2, 8);
eq('٦) والنقص اتشال من الطبقة المعروفة (٦٠×٣=١٨٠)', known2, 180);
assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
