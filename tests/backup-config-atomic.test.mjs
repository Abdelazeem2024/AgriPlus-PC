/**
 * إعداد النسخ: كتابة ذرّية، وملف مقطوع ما بيتكتبش فوقه الافتراضي.
 * المقيس على 1.7.30 (قارئ H): `saveConfig` بيكتب في مكانه (انقطاع = JSON مقطوع)، و`loadConfig`
 * بيرجّع الافتراضي على أي خطأ — فأول حفظ بعده بيمسح مسار النسخ وكلمة السر بلا إشعار.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const backup = require(path.resolve('electron/backup.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agri-bkcfg-'));
const cfgPath = (dir) => {
  const f = fs.readdirSync(dir).filter(n => /config.*\.json$/i.test(n));
  assert.equal(f.length >= 1, true, 'ملف الإعداد مش موجود في ' + dir);
  return path.join(dir, f[0]);
};

test('١) مفيش ملف ⇒ افتراضي عادي بلا علامة عدم قراءة (ضابط)', () => {
  const dir = mkdir();
  const cfg = backup.loadConfig(dir);
  assert.equal(cfg.__configUnreadable, undefined);
  assert.equal(typeof cfg, 'object');
});

test('٢) ملف مقطوع ⇒ ما بيرجعش «افتراضي نظيف» كأنه إعداد المحل', () => {
  const dir = mkdir();
  backup.saveConfig({ lastBackupFile: 'backup-2026-12-01.zip' }, dir);
  const file = cfgPath(dir);
  fs.writeFileSync(file, '{"lastBackupFile": "backup-2026-12', 'utf8'); // انقطاع في نص الكتابة
  const cfg = backup.loadConfig(dir);
  assert.equal(cfg.__configUnreadable, true, 'ملف مقطوع اتعامل كأنه أول تشغيل');
});

test('٣) الحفظ على إعداد غير مقروء بيرفض ويكتبش فوقه', () => {
  const dir = mkdir();
  backup.saveConfig({ lastBackupFile: 'backup-2026-12-01.zip' }, dir);
  const file = cfgPath(dir);
  const broken = '{"lastBackupFile": "backup-2026-12';
  fs.writeFileSync(file, broken, 'utf8');
  const cfg = backup.loadConfig(dir);
  assert.throws(() => backup.saveConfig(cfg, dir), /غير مقروء/);
  assert.equal(fs.readFileSync(file, 'utf8'), broken, 'الملف اتغيّر — الإعدادات ضاعت');
});

test('٤) الحفظ السليم ذرّي: ما بيسيبش ملفات مؤقتة والقيمة بتترجع زي ما هي', () => {
  const dir = mkdir();
  backup.saveConfig({ lastBackupFile: 'backup-2026-12-01.zip' }, dir);
  const leftovers = fs.readdirSync(dir).filter(n => n.includes('.tmp-'));
  assert.deepEqual(leftovers, [], 'ملفات مؤقتة سايبة: ' + leftovers.join(','));
  const back = backup.loadConfig(dir);
  assert.equal(back.lastBackupFile, 'backup-2026-12-01.zip');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
