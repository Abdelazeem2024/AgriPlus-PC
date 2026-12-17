#!/usr/bin/env node
/**
 * يُشغَّل تلقائياً كجزء من عملية البناء النهائية (قبل electron-builder) لحساب
 * بصمات SHA-256 لملفات التفعيل الحساسة وحفظها في electron/integrity-manifest.json.
 * هذا الملف يُقارَن به عند تشغيل البرنامج لدى العميل لاكتشاف أي تعديل لاحق
 * على ملفات التفعيل نفسها (راجع electron/integrity.cjs للتفاصيل).
 *
 * لا حاجة لتشغيله يدوياً — مربوط تلقائياً بأمر: npm run electron:build
 */
const fs = require('fs');
const path = require('path');
const { generateManifest } = require('../electron/integrity.cjs');

// معرّف البناء بيتكتب بره البيان: نسخة الحزمة + ختم البناء. إعادة توليد البيان لوحدها
// ما بتغيّرش معرّف البناء، فالتلاعب بإعادة التوليد بيتكشف.
// قرار الفريق — السبب: الختم بقى مشتق من محتوى الشجرة (`scripts/build-stamp.cjs`)، فإعادة توليد
// البيان بنفس المحتوى بتطلّع نفس المعرّف — وده اللي بند ٣٦-ج٣ (حكم المالك 23:00) بيطلبه:
// «نفس المعرّف ببصمة مختلفة = تلاعب». المولّد محتوى-مشتق، فمش ساعة: المحتوى يتغيّر ⇒ الختم يتغيّر.
// قايمة الملفات المراقبة **إجبارية**: `generateManifest` بيتخطى الملف المفقود بصامت، فالبيان
// كان بيطلع «✔ ٧ ملفات» وملف ناقص من غير ما حد يعرف — وده بيسيب الزيب برنامج قارئ فقط.
const { WATCHED_FILES } = require('../electron/integrity.cjs');
const missingWatched = WATCHED_FILES.filter((rel) => !fs.existsSync(path.join(__dirname, '..', 'electron', rel)));
if (missingWatched.length > 0) {
  console.error('✖ البيان متوقف: ملفات مراقبة مفقودة — ' + missingWatched.join(', '));
  console.error('  البيان من غيرها بيدّعي إن البرنامج سليم وهو ناقص. رجّع الملفات قبل توليد البيان.');
  process.exit(1);
}

const { writeBuildId } = require('./build-stamp.cjs');
const buildId = writeBuildId();
const manifest = generateManifest({ buildId });
const count = Object.keys(manifest).length;
console.log(`✔ integrity-manifest.json: تم حساب بصمات ${count} ملفات (${Object.keys(manifest).join(', ')})`);
