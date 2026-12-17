/**
 * شاشة قفل الأرباح ما تطبعش الكود الافتراضي.
 * المقيس على 1.7.30 (قارئ H): شاشة القفل بتحتوي النص «الكود الافتراضي 1234» — أي حد في المحل يقراه ويدخل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const src = fs.readFileSync(path.join('src', 'pages', 'Profits.tsx'), 'utf8');
// نشيل التعليقات قبل الفحص — المقيس هو اللي بيترسم، مش اللي مكتوب في تعليق.
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('١) لا يوجد كود افتراضي مطبوع في صفحة الأرباح', () => {
  assert.equal(code.includes('1234'), false, 'الكود الافتراضي لسه مطبوع في Profits.tsx');
});

// قرار المالك (١٤ ديسمبر): **مفيش كلمة سر افتراضية**. التست ده كان بيثبت القرار القديم
// (DEFAULT_PROFIT_PASSWORD = '1234') وبيقيس نص في الكود. بقى يقيس السلوك: الرقم القديم
// ما بيفتحش أي حاجة، والمخزَّن بيه بيتقرا «لسه ما اتعيّنتش» وبيطلب تعيين.
const { checkProfitPassword, isLegacyDefaultStored } = await import('../src/lib/profitPassword.ts').catch(() => ({}));
test('٢) الرقم القديم 1234 ما بيفتحش الأرباح وبيطلب تعيين', () => {
  const mod = checkProfitPassword;
  assert.equal(typeof mod, 'function', 'دالة فحص كلمة السر مش موجودة');
  const st = mod('1234', '1234');
  assert.equal(st.valid, false, 'الرقم القديم لسه بيفتح');
  assert.equal(st.needsSetup, true, 'المخزَّن بالرقم القديم مش بيطلب تعيين');
  assert.equal(isLegacyDefaultStored('1234'), true);
  // ومفيش كلمة سر افتراضية بتفتح من غير تعيين
  assert.equal(mod('1234', '').needsSetup, true);
});

test('٣) أول تشغيل لسه قفل (مش فورم إعداد) — قرار المالك ١٤:٣٧', () => {
  assert.ok(/needsSetup/.test(code), 'فرع أول تشغيل اتشال');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
