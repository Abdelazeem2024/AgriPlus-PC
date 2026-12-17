/**
 * المسار المشترك على ويندوز الحقيقي: `%PROGRAMDATA%\Agri Plus` — مش جذر `%PROGRAMDATA%`.
 *
 * المقيس على 1.7.29 (مراجعة خارجية): `sharedStateDir()` كانت ترجّع `%PROGRAMDATA%` بالحرف،
 * و`licenseRecord.recordPath` بتلزق عليه اسم الملف ⇒ `C:\ProgramData\license-record.json`،
 * والمستخدم العادي ما لوش صلاحية إنشاء ملفات في الجذر ⇒ الكتابة المشتركة تفشل ⇒ رجوع لملف
 * الحساب ⇒ **بلاغ المالك (طلب كود بعد التحديث) يفضل زي ما هو**. والمثبّت بيجهّز مجلداً تانياً:
 * `%PROGRAMDATA%\Agri Plus` (`scripts/installer.nsh`).
 *
 * الحارس ده على المسار الحقيقي: من غير أي متغيّر بيئة، ومع `packaged: true` (زي النسخة المسلّمة).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const mod = require(path.join(ROOT, 'electron', 'sharedStateDir.cjs'));
const licenseRecord = require(path.join(ROOT, 'electron', 'licenseRecord.cjs'));
const trialClock = require(path.join(ROOT, 'electron', 'trialClock.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};
const norm = (p) => String(p || '').split(path.sep).join('/').replace(/\\/g, '/');
const WIN_ENV = { PROGRAMDATA: 'C:\\ProgramData', ALLUSERSPROFILE: 'C:\\ProgramData' };

test('١) ويندوز: المجلد المشترك = %PROGRAMDATA%\\Agri Plus (مش الجذر)', () => {
  const dir = mod.sharedStateDir({ platform: 'win32', env: WIN_ENV, packaged: true });
  assert.ok(dir, 'رجّع null على ويندوز');
  const n = norm(dir);
  assert.ok(n.endsWith('Agri Plus'), 'المجلد "' + dir + '" مش مجلد التطبيق');
  assert.notEqual(n.replace(/\/+$/, ''), 'C:/ProgramData', 'لسه بيرجّع جذر ProgramData');
});

test('٢) سجل الترخيص جوّه مجلد التطبيق، وعمره ما يقع في جذر ProgramData', () => {
  const dir = mod.sharedStateDir({ platform: 'win32', env: WIN_ENV, packaged: true });
  const file = licenseRecord.recordPath(dir);
  const n = norm(file);
  assert.ok(n.endsWith('Agri Plus/license-record.json'), 'مسار السجل "' + n + '" مش جوّه مجلد التطبيق');
  assert.notEqual(n, 'C:/ProgramData/license-record.json', 'السجل لسه في جذر ProgramData');
});

test('٣) نفس المجلد اللي ساعة التجربة بتكتب فيه (مسار واحد، مش نسختين)', () => {
  const dir = mod.sharedStateDir({ platform: 'win32', env: WIN_ENV, packaged: true });
  const statePath = trialClock.statePath ? trialClock.statePath(dir) : path.join(dir, 'trial-state.json');
  assert.ok(norm(statePath).startsWith(norm(dir) + '/'), 'ملف ساعة التجربة بره المجلد المشترك');
  assert.ok(norm(statePath).endsWith('Agri Plus/trial-state.json'), 'مسار ساعة التجربة "' + norm(statePath) + '"');
});

test('٤) نفس المجلد اللي المثبّت بيجهّزه (installer.nsh)', () => {
  const nsh = fs.readFileSync(path.join(ROOT, 'scripts', 'installer.nsh'), 'utf8');
  assert.ok(nsh.includes(mod.APP_DIR_NAME), 'installer.nsh مش بيجهّز مجلد "' + mod.APP_DIR_NAME + '"');
  assert.ok(/\$0\\Agri Plus|Agri Plus/.test(nsh), 'installer.nsh مش بينشئ مجلد التطبيق');
});

test('٥) متغيّر البيئة AGRI_SHARED_STATE_DIR ما بيتقراش في النسخة المسلّمة', () => {
  const env = { ...WIN_ENV, AGRI_SHARED_STATE_DIR: '/tmp/evil-shared' };
  const packaged = mod.sharedStateDir({ platform: 'win32', env, packaged: true });
  assert.ok(!norm(packaged).includes('evil-shared'), 'النسخة المسلّمة اتبعتت لمتغيّر بيئة: ' + packaged);
  assert.ok(norm(packaged).endsWith('Agri Plus'), 'المسار المسلّم "' + packaged + '"');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
