/**
 * حارس رسالة الاستعادة: الحوار **قصير**، والتحذيرات المالية **على الشاشة** مرقّمة.
 *
 * العيب (مقاس بالقارئ D على استعادة حقيقية): `appAlert` بيطلع حوار ويندوز نصي ٩٩٧ حرف · ١٥ سطر ·
 * ١٦٣ كلمة. المحل بيقرا أول سطر «تمت الاستعادة والتحقق الكامل بنجاح ✓» ويدوس OK — وكل تحذير مالي
 * بعده مش بيتقري. يعني معلومة فلوس موجودة وبتضيع.
 *
 * نوع الحارس: (أ) **بيشغّل المنتج** — بينادي بنّاء رسالة النجاح وبنّاء سطور التحذير الحقيقيين
 * (`restoreDisclosure.ts`) ويقيس الطول والشكل والاسم. (ب) **بيقرا المصدر** — يتأكد إن الشاشة
 * بترسم السطور دي فعلاً (`data-restore-warning`) وإن الحوار ما بقاش بياخد التحذيرات.
 * حد القياس: مفيش تركيب كامل لتدفق الاستعادة (اختيار ملف ⇒ فحص ⇒ تأكيد) في الاختبار؛ اللي مقيس
 * هو نص الحوار ونص اللوحة، مش ضغطة الزرار.
 *
 * إثبات الأحمر (مقاس، ١١ ديسمبر على `e020d240`): المتحوّل: الحوار رجع ياخد `restoreWarningsNotice`
 * ⇒ النتيجة: «الحوار قصير» بيسقط. والمتحوّل: اللوحة اتشالت من الشاشة ⇒ النتيجة: «الشاشة بترسم
 * التحذيرات» بيسقط.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `restore-msg-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve(ROOT, 'src/lib/restoreDisclosure.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const WARNINGS = [
  'الصنفان «سيفين 50%» و«أوكسي كلور» سعرهم مخزَّن نص، فتكلفتهم مجهولة في أول المدة.',
  '٣ استلامات بضاعة بلا مندوب — مستبعدة من كشف المندوبين.'
];
const counters = { customers: 12, products: 40, invoices: 9, stockMovements: 77 };

test('١) الحوار قصير: «تمت الاستعادة» + العدّادات + مكان نسخة الأمان، ومفيش تحذيرات جواه', () => {
  const msg = m.restoreSuccessMessage({ counters, safetyBackupPath: 'C:\\backup\\safety.agpbackup' });
  assert.ok(msg.length <= 320, `الحوار ${msg.length} حرف — لسه طويل (كان ٩٩٧)`);
  assert.ok(msg.includes('تمت الاستعادة'), 'مفيش «تمت الاستعادة»');
  assert.ok(/عملاء 12/.test(msg) && /أصناف 40/.test(msg) && /فواتير 9/.test(msg) && /حركات 77/.test(msg), 'العدّادات ناقصة: ' + msg);
  // ١١ ديسمبر — **التوقّع ده اتغيّر عن قصد** (بند JDQ7): المسار خرج من الحوار لأنه بيقصّ في
  // حوار ويندوز، وبقى على الشاشة كنص قابل للتحديد. اللي بيتأكد هنا: الحوار **ما بيحملش** مسار،
  // وبيقول إن مكانه على الشاشة. (المسار نفسه محروس في `phase5-jdq7-safety-path-on-screen`.)
  assert.equal(msg.includes('safety.agpbackup'), false, 'المسار لسه جوّه الحوار — بيتقصّ في حوار ويندوز');
  assert.ok(msg.includes('مكان نسخة الأمان'), 'الحوار مش بيقول إن مكان نسخة الأمان على الشاشة');
  assert.ok(!msg.includes('سيفين') && !msg.includes('مستبعدة'), 'الحوار لسه شايل التحذيرات — لازم تكون على الشاشة');
  assert.ok(msg.split('\n').length <= 4, `الحوار ${msg.split('\n').length} سطر — لازم يبقى قصير`);
});

test('٢) التحذيرات مرقّمة وكل سطر فيه فعل وبيسمّي الأصناف بأسمائها', () => {
  const lines = m.restoreWarningLines(WARNINGS);
  assert.equal(lines.length, 2, 'عدد سطور التحذير ' + lines.length);
  lines.forEach((l, i) => {
    assert.ok(l.startsWith(`${i + 1}.`), 'السطر مش مرقّم: ' + l);
    assert.ok(/افتح|صحّح|احفظ/.test(l), 'السطر مفيهوش فعل: ' + l);
  });
  assert.ok(lines[0].includes('سيفين 50%') && lines[0].includes('أوكسي كلور'), 'الأصناف مش مسمّاة: ' + lines[0]);
});

test('٣) ضابط: مفيش تحذيرات ⇒ مفيش سطور ولا «تنبيهات» فاضية', () => {
  assert.deepEqual(m.restoreWarningLines([]), []);
  assert.deepEqual(m.restoreWarningLines(null), []);
});

test('٤) الشاشة بترسم التحذيرات (مصدر): لوحة `data-restore-outcome` بسطور `data-restore-warning`', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/BackupRestoreSection.tsx'), 'utf8');
  assert.ok(src.includes('data-restore-outcome'), 'مفيش لوحة نتيجة على الشاشة');
  assert.ok(src.includes('data-restore-warning'), 'اللوحة مش بترسم سطور التحذير');
  assert.ok(/restoreOutcome\.warnings\.map/.test(src), 'اللوحة مش بتلف على التحذيرات');
  const from = src.indexOf('appAlert(restoreSuccessMessage');
  assert.ok(from > 0, 'الحوار مش بينادي بنّاء الرسالة القصيرة');
  // النافذة كانت ٩٠٠ حرف ثابتة — مع قِصر نداء الحوار بعد JDQ7 بقت بتطلّ على كود تحته
  // وتقرا `restoreWarningLines` بتاع اللوحة. النافذة بقت تنتهي عند قفل النداء.
  const alertCall = src.slice(from, src.indexOf('}));', from) + 4);
  assert.ok(!/restoreWarningsNotice|restoreWarningLines/.test(alertCall), 'الحوار لسه بياخد التحذيرات');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
