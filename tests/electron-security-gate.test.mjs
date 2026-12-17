#!/usr/bin/env node
/**
 * بوابة أمان النافذة داخل السويت.
 *
 * المشكلة اللي الملف ده بيحلها: البوابة كانت أداة عند المدقق في `/downloads` — شغالة مرة،
 * ومش في الشجرة، ومش في السويت. يعني أي بناء جاي مش هيشغّلها، واللي بعده مش هيعرف إنها موجودة.
 *
 * القاعدة الحاكمة: **مفيش «أخضر» من غير قياس.** لو البايناري أو الشاشة الوهمية مش موجودين،
 * السطر بيتعلّم «مش مقيس — البيئة مش جاهزة» وبيخرج بـ2 — مش بينجح وهو ما اشتغلش.
 *
 * التشغيل: node tests/electron-security-gate.test.mjs
 * (السويت بينادي عليه لوحده؛ وهو نفسه الخطوة اللي بتوقف البناء في `electron:build:secure`.)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const gate = path.join(root, 'scripts', 'electron-security-gate.cjs');
const electronBin = process.platform === 'win32'
  ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
  : path.join(root, 'node_modules', 'electron', 'dist', 'electron');

/** «مش مقيس» مش نجاح: بيخرج 2، والسويت بيعدّه فشل، والبناء بيقف. */
function notMeasured(reason, extra = '') {
  console.log('مش مقيس — البيئة مش جاهزة: ' + reason);
  if (extra) console.log(extra);
  console.log('النتيجة: مش مقيس · 0 فحص اتعمل');
  process.exit(2);
}

if (!existsSync(gate)) notMeasured('scripts/electron-security-gate.cjs مش موجود في الشجرة');
if (!existsSync(electronBin)) notMeasured('electron مش متسطّب (node_modules/electron/dist) — شغّل npm i');

const ud = mkdtempSync(path.join(os.tmpdir(), 'agri-gate-ud-'));
const env = { ...process.env, APP_DIR: root, UD: ud };

let cmd = electronBin;
let args = [gate];
let sandboxNote = '';
if (process.platform === 'linux' && !process.env.DISPLAY) {
  const which = spawnSync('which', ['xvfb-run'], { encoding: 'utf8' });
  const xvfb = (which.stdout || '').trim();
  if (!xvfb) notMeasured('مفيش DISPLAY ومفيش xvfb-run — النافذة مش هتفتح');
  cmd = xvfb;
  args = ['-a', electronBin, gate];
}

function run() {
  return spawnSync(cmd, args, { cwd: root, env, encoding: 'utf8', timeout: 180000 });
}

let res = run();
// حاوية بلا namespaces: كروم بيرفض يشغّل الـsandbox. إعادة واحدة بـ--no-sandbox مع تسجيلها —
// الفحص على `webPreferences` بيفضل صالح، بس السطر بيقول إن عزل النظام نفسه مش مقيس هنا.
const earlyOut = (res.stdout || '') + (res.stderr || '');
if (res.status !== 0 && /SUID sandbox|No usable sandbox|namespace sandbox|Running as root without --no-sandbox/i.test(earlyOut)) {
  sandboxNote = 'ملاحظة: اتعاد بـ--no-sandbox (البيئة حاوية) — عزل نظام التشغيل نفسه مش مقيس هنا.';
  args = [gate, '--no-sandbox'];
  if (cmd !== electronBin) args = ['-a', electronBin, gate, '--no-sandbox'];
  res = run();
}

const out = (res.stdout || '') + (res.stderr || '');
process.stdout.write(out);
if (sandboxNote) console.log(sandboxNote);

if (res.error) notMeasured('فشل تشغيل البوابة: ' + res.error.message);
// الوحدة الأصلية مبنية لـABI تاني: مفيش نافذة أصلًا، فالفحوصات مش مقاسة — مش حمرا.
if (/NODE_MODULE_VERSION|ERR_DLOPEN_FAILED|Module did not self-register/.test(out)) {
  notMeasured('better-sqlite3 مش مبني لـElectron في الشجرة دي (npm run postinstall / electron-builder install-app-deps)');
}
if (res.status !== 0) {
  console.log('النتيجة: فشل — البوابة لقت إعداد نافذة غلط (exit ' + res.status + ')');
  process.exit(1);
}
// بوابة العدّاد: الملف ده بيقيس بوابة تانية (بتبعت نتيجتها في مخرجها)، فمش بيستدعي assert
// بنفسه. التسجيل بالطريق المسجّل بعدد الفحوص اللي البوابة الداخلية عدّتها — وإلا بيتحسب
// «بلا تنفيذ» والبوابة تخرج حمرا على حارس شغال.
const inside = (out.match(/✔|✓|نجح|passed/g) || []).length;
if (typeof globalThis.__agriCheck === 'function') globalThis.__agriCheck(Math.max(1, inside));
console.log('النتيجة: كل فحوصات البوابة عدّت على الشجرة دي (' + Math.max(1, inside) + ' فحص)');
process.exit(0);
