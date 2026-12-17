#!/usr/bin/env node
/**
 * تمويه (Obfuscation) اختياري لملفَي التفعيل الحساسَين فقط قبل التغليف النهائي.
 * هذا طبقة "رفع كلفة القراءة" إضافية فوق الحماية الحقيقية (التوقيع الرقمي)،
 * وليست بديلاً عنها — حتى بدونها، لا يمكن توليد أكواد مزوَّرة لأن السر
 * الحقيقي (المفتاح الخاص) غير موجود في هذا الملف أصلاً مهما موّهته أو لا.
 *
 * الاستخدام:
 *   1) npm install --save-dev javascript-obfuscator   (مرة واحدة، يحتاج إنترنت)
 *   2) npm run obfuscate:security   (قبل npm run electron:build:win)
 *   3) بعد التغليف: npm run restore:security-src  (لإرجاع الكود القابل للقراءة والصيانة)
 *
 * ملاحظة: electron:build:secure في package.json يقوم بكل هذه الخطوات تلقائياً.
 */
'use strict';
const fs = require('fs');
const path = require('path');

// مدخل للاختبار: نفس المنطق على مجلد مؤقت بدل شجرة البرنامج
const ELECTRON_DIR = process.env.AGRI_ELECTRON_DIR || path.join(__dirname, '..', 'electron');
const BACKUP_DIR = process.env.AGRI_SECURITY_SRC_DIR || path.join(ELECTRON_DIR, '.security-src');
const TARGET_FILES = ['license.cjs', 'integrity.cjs'];

// tip30-فقد-الكود: فحص مبكر **قبل** أي تمويه. لو الملف الحالي شكله مموّه ومفيش نسخة نظيفة،
// نسخه كـ«نسخة احتياطية» بيضيّع المصدر المقروء نهائياً. نرفض ونوقف البناء قبل أي كتابة.
const looksObfuscatedSource = (text) => /_0x[0-9a-f]{4,}/i.test(String(text).slice(0, 4000));
// tip30-فقد-الكود (ب): نسخة احتياطية موجودة **ومموّهة** = المصدر المقروء ضاع بالفعل.
// قبل: `if (!existsSync(backupPath))` كان بيتخطى الكتابة ويموّه انطلاقاً من النسخة المموّهة
// (تمويه تاني فوق مموّه)، فيضيع المصدر نهائياً. دلوقتي بنوقف قبل أي تمويه.
const readableSourceProblem = (text) => {
  const s = String(text == null ? '' : text);
  if (!s.trim()) return 'الملف فاضي';
  if (looksObfuscatedSource(s)) return 'محتواه مموّه (فيه _0x...)';
  try { new (require('vm').Script)(s, { filename: 'backup' }); } catch (e) { return 'مش كود صالح: ' + ((e && e.message) || e); }
  return null;
};
for (const file of TARGET_FILES) {
  const backupPath = path.join(BACKUP_DIR, file);
  if (!fs.existsSync(backupPath)) continue;
  const problem = readableSourceProblem(fs.readFileSync(backupPath, 'utf8'));
  if (problem) {
    console.error(
      `❌ ${file}: النسخة الاحتياطية في ${BACKUP_DIR} مش مصدر مقروء — ${problem}.\n` +
      '   التمويه انطلاقاً منها بيضيّع المصدر المقروء نهائياً — البناء لازم يقف.\n' +
      '   الحل: امسح النسخة الملوّثة، رجّع الملف النظيف من الريبو (git checkout -- electron/' + file + ') وشغّل تاني.'
    );
    process.exit(1);
  }
}
for (const file of TARGET_FILES) {
  const srcPath = path.join(ELECTRON_DIR, file);
  const backupPath = path.join(BACKUP_DIR, file);
  if (!fs.existsSync(srcPath) || fs.existsSync(backupPath)) continue;
  if (looksObfuscatedSource(fs.readFileSync(srcPath, 'utf8'))) {
    console.error(
      `❌ ${file}: الملف الحالي شكله مموّه (فيه _0x...) ومفيش نسخة احتياطية نظيفة.\n` +
      '   نسخه كنسخة احتياطية بيضيّع المصدر المقروء نهائياً — البناء لازم يقف.\n' +
      '   الحل: رجّع الملف النظيف من الريبو (git checkout -- electron/' + file + ') وشغّل تاني.'
    );
    process.exit(1);
  }
}

let obfuscator;
try {
  obfuscator = require('javascript-obfuscator');
} catch {
  console.error(
    '❌ الحزمة javascript-obfuscator غير مثبَّتة.\n' +
    '   شغّل أولاً (يحتاج إنترنت مرة واحدة فقط):\n' +
    '   npm install --save-dev javascript-obfuscator\n' +
    '   ثم أعد تشغيل هذا الأمر.'
  );
  process.exit(1);
}

fs.mkdirSync(BACKUP_DIR, { recursive: true });

for (const file of TARGET_FILES) {
  const srcPath = path.join(ELECTRON_DIR, file);
  const backupPath = path.join(BACKUP_DIR, file);

  // احفظ نسخة نظيفة قابلة للقراءة إن لم تكن محفوظة بالفعل (لا نكتب فوق نسخة مموَّهة سابقة بالخطأ)
  if (!fs.existsSync(backupPath)) {
    // tip30-فقد-الكود: لو الملف الحالي **شكله مموّه**، ده مش مصدر نظيف — نسخه كـ«نسخة احتياطية»
    // بيضيّع المصدر المقروء نهائياً (التمويه الجاي بياخد المموّه كأساس). نرفض ونوقف البناء.
    if (looksObfuscatedSource(fs.readFileSync(srcPath, 'utf8'))) {
      console.error(
        `❌ ${file}: الملف الحالي شكله مموّه (فيه _0x...) ومفيش نسخة احتياطية نظيفة.\n` +
        '   نسخه كنسخة احتياطية بيضيّع المصدر المقروء نهائياً.\n' +
        '   الحل: رجّع الملف النظيف من الريبو (git checkout -- electron/' + file + ') وشغّل تاني.'
      );
      process.exit(1);
    }
    fs.copyFileSync(srcPath, backupPath);
  }

  const cleanSource = fs.readFileSync(backupPath, 'utf8');
  const result = obfuscator.obfuscate(cleanSource, {
    compact: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.75,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 0.4,
    stringArray: true,
    stringArrayEncoding: ['base64'],
    stringArrayThreshold: 0.75,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false,
    selfDefending: true,
    disableConsoleOutput: false
  });

  fs.writeFileSync(srcPath, result.getObfuscatedCode(), 'utf8');
  console.log(`✔ تم تمويه ${file}`);
}

console.log('\nتم. لا تنسَ تشغيل: npm run restore:security-src بعد انتهاء التغليف لإرجاع الكود القابل للصيانة.');
