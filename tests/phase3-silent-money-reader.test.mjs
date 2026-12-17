/**
 * المرحلة ٣ · عيلة الفلوس الصامتة — القارئ ما بيكذبش: `ok:false` ⇒ `value:null`.
 *
 * المقيس قبل: `readMoney('1.500')` و`readMoney('abc')` و`readMoney('1.0055')` بترجّع
 * `{ ok:false, value:0 }`. الحارس في المستدعي بيمنع الكتابة، لكن **القيمة نفسها بتقول صفر**،
 * فأي مستدعي جديد يقرا `.value` لوحده بيكتب صفر معلوم في خانة مجهولة.
 *
 * المقاس هنا: `readMoney` و`readUnitRate` و`moneyAfterGuard` من `src/lib/amounts.ts`،
 * وحارس نصي على `src` يمنع رجوع `.value` على نتيجة قراءة.
 * **مش مقاس:** الشاشة نفسها (رسم/ضغطة) ولا التشغيل الكامل — محتاجة شاشة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function bundleOf(entry, tag) {
  const out = path.join(os.tmpdir(), `${tag}-${process.pid}.mjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }
  });
  return import(out);
}

const A = await bundleOf('src/lib/amounts.ts', 'p3-amounts');

console.log('\n=== القارئ ما بيكذبش: الفشل قيمة غايبة، مش صفر ===\n');

test('«1.500» الغامضة: value = null (كانت صفر)', () => {
  const r = A.readMoney('1.500');
  assert.equal(r.ok, false);
  assert.equal(r.value, null);
  assert.ok(Array.isArray(r.ambiguous) && r.ambiguous.length === 2, 'القراءتان لازم يفضلوا');
});

test('نص مش رقم: value = null (كانت صفر)', () => {
  const r = A.readMoney('abc');
  assert.equal(r.ok, false);
  assert.equal(r.value, null);
});

test('أكتر من قرشين (1.0055): value = null (كانت صفر)', () => {
  const r = A.readMoney('1.0055');
  assert.equal(r.ok, false);
  assert.equal(r.value, null);
  assert.equal(r.reason, 'decimals');
});

test('الصفر الشرعي باقي: خانة فاضية = 0 وok:true', () => {
  assert.deepEqual([A.readMoney('').ok, A.readMoney('').value], [true, 0]);
  assert.deepEqual([A.readMoney('0').ok, A.readMoney('0').value], [true, 0]);
});

test('القراءة الصحيحة ما اتغيّرتش: «1,500» = 1500 و«1.500,50» = 1500.5', () => {
  assert.equal(A.readMoney('1,500').value, 1500);
  assert.equal(A.readMoney('1.500,50').value, 1500.5);
});

test('readUnitRate: «1.500» الغامضة value = null', () => {
  const r = A.readUnitRate('1.500');
  assert.equal(r.ok, false);
  assert.equal(r.value, null);
});

// تعديل معلَّن (١١ ديسمبر، tip31): العقد اتغيّر بحكم المالك — الحارس بيرجّع **رفضاً مسمّى**
// (`{ok:false,reason,message}`) بدل ما يرمي، ومش بيرجّع صفر. التأكيد القديم كان بيثبت الرمي،
// والرمي هو اللي اتشال. الحارس الجديد على نفس الخصيصة: قراءة فاشلة ⇒ `ok:false` + رسالة مسمّاة.
test('moneyAfterGuard: قراءة فاشلة ⇒ رفض مسمّى، مش صفر ومش استثناء', () => {
  for (const raw of ['1.500', 'abc']) {
    let r;
    assert.doesNotThrow(() => { r = A.moneyAfterGuard(A.readMoney(raw)); }, 'لسه بيرمي على ' + raw);
    assert.equal(r.ok, false, 'قراءة فاشلة (' + raw + ') رجعت قيمة');
    assert.match(String(r.message), /قراءة غير مقروءة/, 'الرسالة مش مسمّاة');
  }
});

test('moneyAfterGuard: بيرجّع الرقم على قراءة سليمة', () => {
  const okRead = A.moneyAfterGuard(A.readMoney('150.50'));
  assert.equal(okRead.ok, true);
  assert.equal(okRead.value, 150.5);
  const emptyRead = A.moneyAfterGuard(A.readMoney(''));
  assert.equal(emptyRead.ok, true);
  assert.equal(emptyRead.value, 0);
});

// حارس المصدر اللي كان هنا (regex على `.value`) اتشال: ما بيفرّقش بين قراءة محروسة
// (`if (!r.ok) return; … r.value`) وقراءة مش محروسة، فكان بيعدّي العيب اللي المفروض يمنعه.
// الحماية الحقيقية: النوع `value: number | null` + `moneyAfterGuard`.
// ١١ ديسمبر: `tsc -b` كان مكتوب هنا كأنه بيتنفّذ في الملف — وهو ما بيتناداش خالص. اتشال من
// الكومنت بدل ما يبقى ادّعاء حماية مش موجودة؛ والفحص الحقيقي بقى في `build` نفسها
// (`npm run typecheck` قبل `vite build`) ومحروس في `phase5-typecheck-actually-checks`.
test('حارس على المصدر: ولا `ok: false` بيرجّع رقم في amounts.ts', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/amounts.ts'), 'utf8');
  const bad = src.match(/ok:\s*false[^}]*value:\s*-?[0-9]/g) || [];
  assert.deepEqual(bad, [], 'قراءة فاشلة بترجّع رقمًا');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
process.exit(failed === 0 ? 0 : 1);
