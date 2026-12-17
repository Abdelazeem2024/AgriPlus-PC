/**
 * المدير بياخد **اتصال** قاعدة، مش موديول.
 *
 * تشغيل حقيقي على 1.7.21: شاشة الربط طلّعت «database.prepare is not a function» والربط ما
 * اشتغلش خالص. السبب: `createSyncManager({ getDb: () => getDb() })` و`getDb()` بترجّع كائن
 * موديول db.cjs (الدوال) مش اتصال sqlite، فكل `db().prepare(...)` بيقع من أول سطر.
 * الحراس ما مسكوهوش لأن الـIPC مستبدل في التستات — فالحارس ده بيقيس **نوع اللي بيتبعت**.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const main = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');

console.log('\n=== اتصال المدير ===\n');

test('١) getDb اللي بيتبعت للمدير بيفتح اتصال (`initDatabase`) مش الموديول', () => {
  const at = main.indexOf('createSyncManager({');
  assert.ok(at > 0, 'مفيش إنشاء للمدير');
  const block = main.slice(at, main.indexOf('});', at));
  const m = /getDb:\s*\(\)\s*=>\s*([^,\n]+)/.exec(block);
  assert.ok(m, 'مفيش getDb في الإعداد');
  const expr = m[1].trim();
  assert.match(expr, /initDatabase\(\)/, 'getDb بيرجّع «' + expr + '» — مش اتصال قاعدة');
});

test('٢) و`getDb()` فعلاً بترجّع الموديول (يعني `getDb: () => getDb()` كانت غلط)', () => {
  // الحارس ده بيحمي ضد الرجوع للشكل القديم: لو حد كتب `getDb: () => getDb()` تاني يفشل
  const at = main.indexOf('createSyncManager({');
  // الكومنت بيشرح الشكل القديم، فبنشيل تعليقات الأسطر قبل الفحص — وإلا الحارس بيقيس نفسه
  const block = main.slice(at, main.indexOf('});', at)).split('\n')
    .filter((ln) => !ln.trim().startsWith('//')).join('\n');
  assert.equal(/getDb:\s*\(\)\s*=>\s*getDb\(\)\s*[,}]/.test(block), false, 'رجعت للشكل اللي كسر الربط');
});

test('٣) المدير بياخد الاتصال من options وبيستخدمه في كل نداء', () => {
  const mgr = fs.readFileSync(path.join(ROOT, 'electron/sync/syncManager.cjs'), 'utf8');
  assert.match(mgr, /const getDb = options\.getDb/, 'المدير مش بياخد getDb من الإعداد');
  assert.match(mgr, /const db = \(\) => getDb\(\)/, 'المدير مش بيبني db() من الاتصال المبعوت');
  // ومفيش مسار تاني بيفتح قاعدة بنفسه — الاتصال واحد
  assert.equal(/require\(['"]\.\.\/db\.cjs['"]\)/.test(mgr), false, 'المدير بيعمل require لموديول القاعدة بدل الاتصال');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
