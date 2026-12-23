// H864: نص مبلغ غير مقروء في `totalCost` كان بيتقرا صفر «معلوم» عند حدّ القراية.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `retcost-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const acc = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const base = { id: 'r1', items: [], total: 100, costUnknown: false };
const readable = acc.getReturnCost({ ...base, totalCost: 500 }, []);
// 1.7.49 (A1): الشكل بقى بيحمل الجزء المجهول/المقدَّر صراحةً — التوقع بالشكل الكامل،
// فأي جزء مجهول أو مقدَّر يتسرّب لتكلفة مقروءة يقع هنا مش يعدّي بصمت.
assert.deepEqual(readable, { cost: 500, unknown: false, unknownAmount: 0, estimatedAmount: 0, estimatedCost: 0 }, 'التكلفة المقروءة اتغيّرت');

const text = acc.getReturnCost({ ...base, totalCost: 'غير مقروء' }, []);
assert.equal(text.unknown, true, 'نص غير مقروء اتعامل تكلفة معلومة');
assert.equal(text.cost, 0, 'المجهول ما ينفعش يطلع رقم');
assert.equal(text.unknownAmount, 100, 'مبلغ المرتجع كله لازم يتسمّى مجهولاً');

const ambiguous = acc.getReturnCost({ ...base, totalCost: '150-200' }, []);
assert.equal(ambiguous.unknown, true, 'نص غامض اتعامل تكلفة معلومة');
assert.equal(ambiguous.unknownAmount, 100, 'الغامض: مبلغ المرتجع كله مجهول');

const flagged = acc.getReturnCost({ ...base, totalCost: null }, []);
assert.equal(flagged.unknown, true, 'NULL اتعامل تكلفة معلومة');
assert.equal(flagged.unknownAmount, 100, 'NULL: مبلغ المرتجع كله مجهول');

console.log('\nالنتيجة: نجح (8 فحوص)');
