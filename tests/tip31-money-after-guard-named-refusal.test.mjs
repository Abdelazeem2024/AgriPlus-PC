/**
 * tip31 — الحارس بيرجّع رفضاً مسمّى، مش `throw` ومش `null`.
 *
 * القياس قبل: `moneyAfterGuard` كانت بترمي. والرمي معناه إن كل مستدعي (٢١) غير جاهز للرفض —
 * `tsc` أثبت ده: تحويل التوقيع لنتيجة بنوع ولّد ٢١ خطأ `GuardedMoney is not assignable to number`.
 * و`null` ممنوع: `null * كمية = 0`، فالقيمة الغلط بتتولد بصامت في أول عملية حسابية.
 *
 * التشغيل: node tip31-money-after-guard-named-refusal.test.mjs <مسار الشجرة>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.argv[2] || process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

fs.mkdirSync(path.join(ROOT, 'node_modules', '.tmp'), { recursive: true });
const out = path.join(ROOT, 'node_modules', '.tmp', `tip31-guard-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { moneyAfterGuard, readMoney, readUnitRate } from ${JSON.stringify(path.join(ROOT, 'src/lib/amounts.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const A = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

test('قراءة غير مقروءة ⇒ نتيجة مسمّاة، مش استثناء', () => {
  const read = A.readMoney('غير محدد');
  let threw = null;
  let result = null;
  try { result = A.moneyAfterGuard(read, 'الخصم'); } catch (e) { threw = e; }
  assert.equal(threw, null, 'لسه بيرمي: ' + (threw && threw.message));
  assert.equal(result.ok, false, 'رجع قيمة كأن القراءة نجحت');
  assert.equal(result.reason, 'unreadable');
  assert.match(result.message, /غير مقروءة/, 'الرسالة مش مسمّاة: ' + result.message);
  assert.match(result.message, /الخصم/, 'الرسالة مش بتسمّي الخانة');
});

test('قراءة سليمة ⇒ قيمة مقروءة', () => {
  const r = A.moneyAfterGuard(A.readMoney('1500'), 'الخصم');
  assert.equal(r.ok, true);
  assert.equal(r.value, 1500);
});

test('مفيش `throw` جوه الحارس (الحارس ما بيرميش)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/amounts.ts'), 'utf8');
  const at = src.indexOf('export function moneyAfterGuard');
  assert.ok(at > 0, 'الحارس مش موجود');
  const body = src.slice(at, src.indexOf('\n}', at));
  assert.doesNotMatch(body, /throw /, 'الحارس لسه بيرمي');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
