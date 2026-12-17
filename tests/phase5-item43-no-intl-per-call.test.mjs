/**
 * البند 43 (تكملة) — ممنوع `new Intl` جوّه دالة في `src/`.
 *
 * القاعدة اللي أمر بيها القائد: منشئ واحد على مستوى الوحدة لكل تنسيق، مش جوّه الدالة.
 * العيب ده مش في ملف واحد: كان ١٣ موضع في `src/`، سبعة منهم جوّه دوال
 * (`NumberInput.tsx` · `customerDelete.ts` · `restoreDisclosure.ts` · `restoreBackupNotice.ts` ·
 * `AppContext.tsx` ×٣)، فكل خلية كانت بتعمل منشئ جديد.
 *
 * نوع الحارس: **بيقرا نص المصدر** (مش بيشغّل المنتج) — لأنه الوحيد اللي يغطي الـ١٣ موضع كلهم.
 * حد القياس: بيقيس مكان السطر: أي `new Intl` لازم يكون سطر وحدة على المستوى الأعلى
 * (يبدأ بـ`const ` من غير مسافة بادئة). السلوك نفسه مقيس في `phase5-item43-currency-formatter-reuse`.
 *
 * استثناء واحد مقصود: `src/store/AppContext.tsx` — الملف مِلك المنفّذ (كاتب واحد لكل ملف)،
 * وفيه ٣ منشآت جوّه دوال (`:372` · `:929` · `:2050`) متسجّلة عليه. الحارس بيستثنيه لحد ما ياخدها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(full, out); }
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

await test('مفيش `new Intl` جوّه دالة في src/', () => {
  const offenders = [];
  const EXEMPT = new Set(['src/store/AppContext.tsx'].map(p => path.normalize(p)));
  for (const file of walk('src')) {
    if (EXEMPT.has(path.normalize(file))) continue;
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!line.includes('new Intl')) return;
      if (/^\s*const [A-Z0-9_]+\s*=\s*new Intl/.test(line) && !/^\s/.test(line)) return; // مستوى الوحدة
      offenders.push(`${file}:${i + 1} ⇒ ${line.trim().slice(0, 80)}`);
    });
  }
  assert.deepEqual(offenders, [], 'منشئ جوّه دالة:\n       ' + offenders.join('\n       '));
});

await test('ضابط: المنشآت على مستوى الوحدة لسه موجودة (الحارس مش بيحمّر الصح)', () => {
  const found = [];
  for (const file of walk('src')) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (/^const [A-Z0-9_]+\s*=\s*new Intl/.test(line)) found.push(`${file}: ${line.trim().slice(0, 60)}`);
    }
  }
  assert.ok(found.length >= 10, 'المفروض ١٠ منشآت على مستوى الوحدة (بعد استثناء AppContext)، لقيت ' + found.length);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
