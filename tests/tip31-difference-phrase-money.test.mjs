// GC5S: نص فرق تكلفة الدفعات في حوار حارس الحذف — منزلتين وعملة، وبلا إشارة سالبة.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `diffphrase-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/layerCostPhrase.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const { differencePhrase } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const neg = differencePhrase(-1000, 'ج.م');
const pos = differencePhrase(1000, 'ج.م');
const zero = differencePhrase(0, 'ج.م');

assert.match(neg, /أقل من/, 'الفرق السالب مش بيقول «أقل من»');
assert.ok(!/-/.test(neg.replace(/[^\d-]/g, '')), 'فيه علامة سالب في النص: ' + neg);
assert.match(neg, /1,000\.00/, 'المبلغ مش بمنزلتين: ' + neg);
assert.match(neg, /ج\.م/, 'العملة مش في النص: ' + neg);

assert.match(pos, /أعلى من/, 'الفرق الموجب مش بيقول «أعلى من»');
assert.ok(!/أقل من/.test(pos), 'الموجب بيقول «أقل من»');
assert.match(pos, /1,000\.00/, 'المبلغ مش بمنزلتين: ' + pos);

assert.match(zero, /مساوية/, 'الصفر مش بيقول مساوية');

// الشاشة بتستخدم نفس الدالة (مش نسخة تانية في الملف).
const ctx = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
assert.match(ctx, /layerDifferencePhrase\(d, guardCurrency\)/, 'الحوار مش بيستخدم الدالة المقيسة');

console.log('\nالنتيجة: نجح (8 فحوص)');
