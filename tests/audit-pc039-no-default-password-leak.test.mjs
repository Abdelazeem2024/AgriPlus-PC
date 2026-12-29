/**
 * PC-039 (قرار عبدالعظيم ١٤ ديسمبر، بعد قرار ١٤:٣٧ اللي كان بيسيب 1234):
 * **مفيش كلمة سر افتراضية**.
 *  - أول فتح = تعيين إجباري بكلمة يختارها المحل + تأكيد.
 *  - مفيش كلمة بتفتح قبل التعيين (ولا 1234 ولا غيرها).
 *  - «1234» المخزَّنة من نسخة قديمة = «لسه ما اتعيّنتش» (ترحيل) — بتترفض كدخول.
 *  - الكلمة الجديدة: ٤ خانات على الأقل (قرار ٢٩ ديسمبر)، ومش 1234، والتأكيد لازم يطابق.
 *  - الرقم ما يظهرش في أي نص موجّه للعميل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
};
const files = [...walk(path.join(ROOT, 'src', 'pages')), ...walk(path.join(ROOT, 'src', 'components')), ...walk(path.join(ROOT, 'src', 'lib'))]
  .filter(f => !f.endsWith(path.join('lib', 'profitPassword.ts')) && !f.endsWith(path.join('lib', 'amounts.ts')));
const leaks = [];
for (const f of files) {
  const code = stripComments(fs.readFileSync(f, 'utf8'));
  for (const m of code.matchAll(/['"`][^'"`]*(\b1234\b|(?<![٠-٩])١٢٣٤(?![٠-٩])|1,234)[^'"`]*['"`]/g)) {
    leaks.push(`${path.relative(ROOT, f)}: ${m[0].slice(0, 80)}`);
  }
}
import esbuild from 'esbuild';
const out = path.join(ROOT, 'node_modules', '.tmp', `pc039-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/profitPassword.ts'))};`, resolveDir: ROOT, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic' });
const { checkProfitPassword, validateNewProfitPassword, isLegacyDefaultStored, LEGACY_DEFAULT_PASSWORD } = await import(out);
const firstRun = checkProfitPassword(LEGACY_DEFAULT_PASSWORD, null);
const firstRunEmpty = checkProfitPassword('', null);
const legacyStored = checkProfitPassword(LEGACY_DEFAULT_PASSWORD, LEGACY_DEFAULT_PASSWORD);
const hashedStored = checkProfitPassword('my-new-pass', 'scrypt:abcd:efgh');
const plainStored = checkProfitPassword('my-new-pass', 'my-new-pass');
const profitsSrc = fs.readFileSync(path.join(ROOT, 'src/pages/Profits.tsx'), 'utf8');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };
console.log(`  ملفات مفحوصة: ${files.length} · تسريبات: ${leaks.length}${leaks.length ? ' — ' + leaks.join(' | ') : ''}`);
eq('١) مفيش الرقم الافتراضي في أي نص موجّه للعميل', leaks.length, 0);
eq('٢) أول فتح بلا كلمة مخزَّنة: مفيش دخول + تعيين مطلوب', firstRun, { valid: false, hasPassword: false, needsSetup: true });
eq('٣) أول فتح وكلمة فاضية: مفيش دخول', firstRunEmpty.valid, false);
eq('٤) «1234» مخزَّنة = لسه ما اتعيّنتش (ترحيل) ومابتفتحش', legacyStored, { valid: false, hasPassword: false, needsSetup: true, legacyDefault: true });
eq('٥) الكلمة الجديدة (مُجزَّأة) بتفتح', hashedStored, { valid: false, hasPassword: true, needsSetup: false });
eq('٦) الكلمة الجديدة (نص) بتفتح', plainStored, { valid: true, hasPassword: true, needsSetup: false });
eq('٧) «1234» مرفوضة ككلمة جديدة', validateNewProfitPassword('1234').ok, false);
eq('٨) كلمة ٣ خانات مرفوضة وكلمة ٤ خانات مقبولة', [validateNewProfitPassword('abc').ok, validateNewProfitPassword('4321').ok], [false, true]);
eq('٩) تأكيد غير مطابق مرفوض', validateNewProfitPassword('strong-pass-9', 'strong-pass-8').ok, false);
eq('١٠) كلمة طويلة ومطابقة مقبولة', validateNewProfitPassword('strong-pass-9', 'strong-pass-9').ok, true);
eq('١١) شاشة الأرباح: التعيين الإجباري ظاهر (مفيش علم مطفّي)', /if \(needsSetup\)/.test(profitsSrc) && !/FIRST_RUN_SETUP_FORM\s*=\s*false/.test(profitsSrc), true);
eq('١٢) الرقم القديم مش كلمة مرور مخزَّنة جديدة', isLegacyDefaultStored('scrypt:abcd:efgh'), false);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
