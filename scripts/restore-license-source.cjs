#!/usr/bin/env node
/**
 * يُعيد ملفات التفعيل إلى نسختها النظيفة القابلة للقراءة/الصيانة بعد أن
 * كانت قد مُوِّهت مؤقتاً بواسطة scripts/obfuscate-license.cjs للتغليف والبيع.
 *
 * tip30-فقد-الكود: السكربت ده **أداة في سلسلة البناء المحمي**، فلازم يقدر يفشل.
 * قبل: كان بيزيد عدّاد `restored` لو **أي** ملف اتنسخ، فلو `license.cjs` موجود و
 * `integrity.cjs` ضايع كان بيطبع «تم الاسترجاع بنجاح» وهو مش راجع حاجة، ويخرج ٠.
 * وكان بيفترض إن `copyFileSync` نجح من غير ما يقرا الهدف تاني.
 *
 * بعد: لكل ملف على حدة — اقرأ النسخة، اكتب الهدف، **اقرأ الهدف تاني وقارن البايتات**.
 * ناقص أو مش مطابق ⇒ فشل + اسم الملف + `exit(1)`. و«مفيش نسخ» = **فشل**، مش رسالة هادية.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// tip30-فقد-الكود (ب): النسخة الاحتياطية نفسها لازم تكون **مصدر مقروء** قبل ما تتنسخ.
// قبل: المقارنة كانت بين الهدف والنسخة — فنسخة مموّهة بتتنسخ وتتطابق، والسكربت يطبع
// «تم الاسترجاع» وهو رجّع كود مموّه (مقاس عند المدقق: `_0x4f2a` في النسختين ⇒ rc=0 و✔).
const looksObfuscatedSource = (text) => /_0x[0-9a-f]{4,}/i.test(String(text).slice(0, 4000));
function readableSourceProblem(text) {
  const s = String(text == null ? '' : text);
  if (!s.trim()) return 'الملف فاضي';
  if (looksObfuscatedSource(s)) return 'محتواه مموّه (فيه _0x...)';
  try { new vm.Script(s, { filename: 'backup' }); } catch (e) { return 'مش كود صالح: ' + ((e && e.message) || e); }
  return null;
}

// مدخل للاختبار: نفس المنطق على مجلد مؤقت بدل شجرة البرنامج
const ELECTRON_DIR = process.env.AGRI_ELECTRON_DIR || path.join(__dirname, '..', 'electron');
const BACKUP_DIR = process.env.AGRI_SECURITY_SRC_DIR || path.join(ELECTRON_DIR, '.security-src');
const TARGET_FILES = ['license.cjs', 'integrity.cjs'];

const failures = [];
let restored = 0;

for (const file of TARGET_FILES) {
  const backupPath = path.join(BACKUP_DIR, file);
  const targetPath = path.join(ELECTRON_DIR, file);
  if (!fs.existsSync(backupPath)) {
    failures.push(`${file}: مفيش نسخة احتياطية في ${BACKUP_DIR} — استرجاع المصدر النظيف مستحيل`);
    continue;
  }
  const expected = fs.readFileSync(backupPath);
  const backupProblem = readableSourceProblem(expected.toString('utf8'));
  if (backupProblem) {
    failures.push(`${file}: النسخة الاحتياطية في ${BACKUP_DIR} مش مصدر مقروء — ${backupProblem}. مش هتتنسخ على المصدر.`);
    continue;
  }
  // الكتابة صريحة (اقرأ ⇒ اكتب) مش `copyFileSync`: عشان القراءة بعدها تقيس اللي اتكتب فعلاً.
  // `copyFileSync` على هدف مش ملف عادي بترمي EINVAL، فالفرق مكانش بيتقاس أصلاً.
  try {
    fs.writeFileSync(targetPath, expected);
  } catch (e) {
    failures.push(`${file}: فشل النسخ — ${(e && e.message) || e}`);
    continue;
  }
  const actual = fs.existsSync(targetPath) ? fs.readFileSync(targetPath) : null;
  if (!actual) {
    failures.push(`${file}: الهدف مش موجود بعد النسخ`);
    continue;
  }
  if (actual.length !== expected.length || !actual.equals(expected)) {
    failures.push(`${file}: الهدف مش مطابق للنسخة (${actual.length} بايت مقابل ${expected.length})`);
    continue;
  }
  restored++;
  console.log(`✔ تم استرجاع ${file} (${expected.length} بايت، مطابق)`);
}

if (failures.length) {
  console.error('\n❌ فشل استرجاع المصدر النظيف — البناء لازم يقف:');
  for (const f of failures) console.error('   - ' + f);
  console.error('\n   يعني الشجرة فيها كود مموّه، وأي بناء بعد كده بيشحنه.\n' +
    '   الحل: رجّع النسخة النظيفة من الريبو (git checkout -- electron/license.cjs electron/integrity.cjs)\n' +
    '   أو من النسخة الاحتياطية الصحيحة، وبعدها أعد البناء.');
  process.exit(1);
}

console.log(`\nتم استرجاع ${restored} من ${TARGET_FILES.length} ملفات — الكود الأصلي القابل للقراءة موجود.`);
