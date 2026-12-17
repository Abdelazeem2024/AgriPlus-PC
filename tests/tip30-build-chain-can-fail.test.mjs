/**
 * tip30-فقد-الكود: أدوات سلسلة البناء المحمي لازم **تقدر تفشل**.
 *
 * `restore-license-source.cjs` قبل: عدّاد `restored` بيزيد لو **أي** ملف اتنسخ، ويطبع
 * «تم الاسترجاع بنجاح» ويخرج ٠ لو النسخ مش موجودة. فبناء «محمي» بيطلع بمصدر مموّه
 * والأداة بتقول ✔ — والتمويه اللي بعده بينسخ المموّه كـ«نسخة نظيفة» فيضيع المصدر.
 *
 * القياس هنا على **السكربت نفسه** (spawn) بمجلد مؤقت، مش على دالة مساعدة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const RESTORE = path.join(ROOT, 'scripts/restore-license-source.cjs');
const OBFUSCATE = path.join(ROOT, 'scripts/obfuscate-license.cjs');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const CLEAN = "/* source */\n'use strict';\nmodule.exports = { ok: true };\n";
const OBFUSCATED = "/* OBF */var _0x1a2b=['x'];function _0x3c4d(){return _0x1a2b[0]}module.exports={ok:true};";

function sandbox(files, backups) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-secsrc-'));
  const electron = path.join(dir, 'electron');
  const backup = path.join(electron, '.security-src');
  fs.mkdirSync(electron, { recursive: true });
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(electron, name), body);
  if (backups) {
    fs.mkdirSync(backup, { recursive: true });
    for (const [name, body] of Object.entries(backups)) fs.writeFileSync(path.join(backup, name), body);
  }
  return { dir, electron, backup };
}

function runRestore(sb) {
  return spawnSync(process.execPath, [RESTORE], {
    encoding: 'utf8',
    env: { ...process.env, AGRI_ELECTRON_DIR: sb.electron, AGRI_SECURITY_SRC_DIR: sb.backup }
  });
}

test('مفيش نسخ احتياطية خالص ⇒ rc≠0 (مش رسالة هادية وrc=0)', () => {
  const sb = sandbox({ 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED }, null);
  const r = runRestore(sb);
  console.log('      rc =', r.status, '| stderr أول سطر:', String(r.stderr || '').split('\n')[0]);
  assert.notEqual(r.status, 0, 'السكربت عدّى ومفيش نسخ: ' + r.stdout);
  assert.match(String(r.stderr), /license\.cjs/, 'الفشل ما سمّاش الملف');
});

test('نسخة واحدة بس (integrity.cjs ضايع) ⇒ rc≠0، وممنوع يطبع «بنجاح»', () => {
  const sb = sandbox(
    { 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED },
    { 'license.cjs': CLEAN }
  );
  const r = runRestore(sb);
  console.log('      rc =', r.status, '| stdout:', JSON.stringify(String(r.stdout).trim().slice(0, 120)));
  assert.notEqual(r.status, 0, 'السكربت قال نجاح وفيه ملف مش راجع: ' + r.stdout);
  assert.match(String(r.stderr), /integrity\.cjs/, 'الفشل ما سمّاش الملف الناقص');
  assert.ok(!/بنجاح/.test(String(r.stdout)), 'طبع نجاح وهو فاشل: ' + r.stdout);
});

test('النسختين موجودتين ⇒ rc=0 والمصدر رجع مطابق بايت ببايت', () => {
  const sb = sandbox(
    { 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED },
    { 'license.cjs': CLEAN, 'integrity.cjs': CLEAN }
  );
  const r = runRestore(sb);
  assert.equal(r.status, 0, 'فشل وهو سليم: ' + r.stderr);
  assert.equal(fs.readFileSync(path.join(sb.electron, 'license.cjs'), 'utf8'), CLEAN);
  assert.equal(fs.readFileSync(path.join(sb.electron, 'integrity.cjs'), 'utf8'), CLEAN);
});

test('تمويه فوق ملف مموّه ومفيش نسخة نظيفة ⇒ rc≠0 ومفيش نسخة احتياطية بتتكتب', () => {
  const sb = sandbox({ 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED }, null);
  const r = spawnSync(process.execPath, [OBFUSCATE], {
    encoding: 'utf8',
    env: { ...process.env, AGRI_ELECTRON_DIR: sb.electron, AGRI_SECURITY_SRC_DIR: sb.backup }
  });
  console.log('      rc =', r.status, '| stderr أول سطر:', String(r.stderr || '').split('\n')[0]);
  assert.notEqual(r.status, 0, 'التمويه قبل ملف مموّه كأنه مصدر نظيف: ' + r.stdout);
  assert.match(String(r.stderr), /مموّه/, 'الفشل جه من سبب تاني (مش الحارس): ' + String(r.stderr).split('\n')[0]);
  assert.ok(!fs.existsSync(path.join(sb.backup, 'license.cjs')), 'كتب نسخة احتياطية من ملف مموّه — المصدر ضاع');
});

// ── tip30-فقد-الكود (ب): النسخة الاحتياطية الملوّثة + مقارنة البايتات المحروسة ──

test('نسختين موجودين ومحتواهم مموّه (باك اب ملوّث) ⇒ rc≠0 وممنوع «تم استرجاع»', () => {
  const sb = sandbox(
    { 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED },
    { 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED }
  );
  const r = runRestore(sb);
  console.log('      rc =', r.status, '| stderr أول سطر:', String(r.stderr || '').split('\n')[1] || '');
  assert.notEqual(r.status, 0, 'رجّع مموّه وقال نجاح: ' + r.stdout);
  assert.match(String(r.stdout) + String(r.stderr), /license\.cjs/, 'الفشل ما سمّاش الملف');
  assert.match(String(r.stderr), /مموّه/, 'الفشل جه من سبب تاني (مش فحص النسخة): ' + String(r.stderr).split('\n')[1]);
  assert.ok(!/تم استرجاع/.test(String(r.stdout)), 'طبع «تم استرجاع» على نسخة مموّهة: ' + r.stdout);
});

test('نسخة احتياطية مقطوعة (كود غير صالح) ⇒ rc≠0 وممنوع يطبع نجاح', () => {
  const sb = sandbox(
    { 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED },
    { 'license.cjs': "/* source */\n'use strict';\nmodule.exports = {", 'integrity.cjs': CLEAN }
  );
  const r = runRestore(sb);
  console.log('      rc =', r.status, '| stderr:', String(r.stderr || '').split('\n')[1] || '');
  assert.notEqual(r.status, 0, 'نسخة مقطوعة عدّت: ' + r.stdout);
  assert.ok(!/تم استرجاع license/.test(String(r.stdout)), 'طبع نجاح على نسخة مقطوعة: ' + r.stdout);
});

test('الهدف مش ملف عادي (symlink لـ/dev/null): النسخ «بينجح» والبايتات مختلفة ⇒ rc≠0', () => {
  // الحالة الوحيدة اللي بتخلي المقارنة نفسها تفشل: الكتابة تنجح والقراءة ترجع مختلف.
  // من غير المقارنة السكربت بيقول نجاح وهدف فاضي — والتست ده بيحمر لما المقارنة تتشال.
  const sb = sandbox({ 'integrity.cjs': OBFUSCATED }, { 'license.cjs': CLEAN, 'integrity.cjs': CLEAN });
  fs.symlinkSync('/dev/null', path.join(sb.electron, 'license.cjs'));
  const r = runRestore(sb);
  console.log('      rc =', r.status, '| stderr:', String(r.stderr || '').split('\n')[1] || '');
  assert.notEqual(r.status, 0, 'عدّى والهدف فاضي: ' + r.stdout);
  assert.match(String(r.stderr), /license\.cjs/, 'الفشل ما سمّاش الملف');
  assert.match(String(r.stderr), /مطابق/, 'الفشل جه من سبب تاني (مش المقارنة): ' + String(r.stderr).split('\n')[1]);
});

test('باك اب ملوّث موجود + المصدر مموّه ⇒ التمويه يقف وميكتبش نسخة فوق الملوّثة', () => {
  const sb = sandbox(
    { 'license.cjs': OBFUSCATED, 'integrity.cjs': OBFUSCATED },
    { 'license.cjs': OBFUSCATED, 'integrity.cjs': CLEAN }
  );
  const before = fs.readFileSync(path.join(sb.backup, 'license.cjs'), 'utf8');
  const r = spawnSync(process.execPath, [OBFUSCATE], {
    encoding: 'utf8',
    env: { ...process.env, AGRI_ELECTRON_DIR: sb.electron, AGRI_SECURITY_SRC_DIR: sb.backup }
  });
  console.log('      rc =', r.status, '| stderr أول سطر:', String(r.stderr || '').split('\n')[0]);
  assert.notEqual(r.status, 0, 'موّه انطلاقاً من نسخة مموّهة: ' + r.stdout);
  assert.match(String(r.stderr), /مموّه|مقروء/, 'الفشل جه من سبب تاني: ' + String(r.stderr).split('\n')[0]);
  assert.equal(fs.readFileSync(path.join(sb.backup, 'license.cjs'), 'utf8'), before, 'غيّر النسخة الاحتياطية');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
