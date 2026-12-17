#!/usr/bin/env node
/**
 * التحقق من توفر أصول البناء الأساسية لـ Electron قبل تغليف نسخة Windows/Desktop.
 */
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const strictMode = process.argv.includes('--strict');

const requiredAssets = [
  'build/icon.ico',
  'public/fonts',
  'electron/main.cjs',
  'electron/preload.cjs'
];

const whisperBinaries = [
  'build/whisper-bin/whisper-cli.exe',
  'build/whisper-bin/whisper.dll',
  'build/whisper-bin/ggml.dll',
  'build/whisper-bin/ggml-base.dll'
];

let missingRequired = 0;
for (const rel of requiredAssets) {
  const full = path.join(rootDir, rel);
  if (!fs.existsSync(full)) {
    console.error(`❌ أصل مطلوب مفقود: ${rel}`);
    missingRequired++;
  } else {
    console.log(`✔ متوفر: ${rel}`);
  }
}

const missingWhisper = whisperBinaries.filter(rel => !fs.existsSync(path.join(rootDir, rel)));
if (missingWhisper.length > 0) {
  const msg = `⚠️ ملفات Whisper التنفيذية لويندوز غير موجودة حالياً (${missingWhisper.join(', ')}) — يجب نسخها إلى build/whisper-bin/ على بيئة Windows قبل التغليف النهائي لتفعيل الإدخال الصوتي.`;
  if (strictMode) {
    console.error(msg);
    process.exit(1);
  } else {
    console.warn(msg);
  }
} else {
  console.log('✔ جميع ملفات whisper-bin متوفرة.');
}

if (missingRequired > 0) {
  process.exit(1);
}
console.log('✔ تم فحص أصول البناء بنجاح.');
