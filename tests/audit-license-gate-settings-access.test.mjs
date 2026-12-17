/**
 * بوابة الترخيص وشاشة الإعدادات — **معاد كتابته على الواجهة الحالية** (كان بيقيس `L.locksWorkNow`
 * اللي اتشال؛ البديل `nextStartupLockDecision` في `src/lib/licenseUi.ts`).
 *
 * القاعدة اللي بيقيسها: القفل بيتقرر **مرة واحدة** في عمر التشغيل. العميل اللي فتح البرنامج بعد
 * انتهاء التجربة وفعّل من الإعدادات **ما بيتقفلش** على صفحة تانية أثناء الشغل، والفتح بعد التفعيل
 * بيحصل فورًا — يعني شاشة الإعدادات (وفيها خانة كود التفعيل) تفضل متاحة.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `licenseui-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/licenseUi.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('أول قرار في عمر التشغيل = حالة القفل الحالية', () => {
  assert.equal(m.nextStartupLockDecision(null, true), true, 'برنامج مقفول ما قفلش من أول لحظة');
  assert.equal(m.nextStartupLockDecision(null, false), false, 'برنامج مفتوح اتقفل من أول لحظة');
});

test('تفعيل أثناء التشغيل ⇒ القفل ما بيبتديش والفتح فوري', () => {
  assert.equal(m.nextStartupLockDecision(true, false), false, 'البرنامج فضل مقفول بعد التفعيل — العميل لازم يقفله ويفتحه');
});

test('القفل ما بيرجعش لوحده في نص الشغل', () => {
  assert.equal(m.nextStartupLockDecision(false, true), false, 'القفل ابتدى أثناء التشغيل — الموظف بيتقفل وهو بيكتب فاتورة');
});

test('القفل المستمر بيفضل مقفول', () => {
  assert.equal(m.nextStartupLockDecision(true, true), true, 'قفل مستمر انفتح لوحده');
});

test('شريط نهاية التجربة بيقول الحقيقة: الحفظ متوقف والبيانات محفوظة والتفعيل من الإعدادات', () => {
  const text = String(m.TRIAL_ENDED_BAR_TEXT || '');
  assert.match(text, /الحفظ متوقف/, 'الشريط مش بيقول إن الحفظ متوقف: ' + text);
  assert.match(text, /بياناتك محفوظة/, 'الشريط مش بيطمّن على البيانات: ' + text);
  assert.match(text, /الإعدادات/, 'الشريط مش بيدلّ على التفعيل من الإعدادات: ' + text);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
