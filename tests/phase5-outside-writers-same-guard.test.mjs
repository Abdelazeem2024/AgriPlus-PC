/**
 * الحارس: كل كاتب على القاعدة يمرّ من نفس الحارس اللي الشاشة بتمره — والرفض رسالة مسمّاة.
 *
 * المقيس على `0adeb1db`: `db-import-json` (كاتب بيوصل للمتجر من برّه الشاشة) بيحذف صنفاً
 * مستخدماً في فاتورة ⇒ بيرجع رسالة عربي مسمّاة وصفر صفوف مكتوبة وبلا استثناء. **ده صح خلاص.**
 * الفجوة اللي كانت: `db-save` كان بيمرّر `options` من الـrenderer كما هي، فأي نداء في الواجهة
 * يقدر يبعت `{fullRestore:true}` ويعدّي `describeReferencedRemoval` (db.cjs:1902) — الباب
 * اللي البند عايز يقفله كان مفتوح لأي كاتب في الواجهة.
 *
 * الحارس بيقيس الحاجتين: السلوك على قاعدة حقيقية، وإن العلم بيتشال في العملية الرئيسية.
 * الكسر: رجّع تمرير `options` كما هي في `db-save` ⇒ التأكيد التالت والأخير بيقعوا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'outsidewriters' });
db.initDatabase();
const seed = db.saveAllData(basePayload());
assert.equal(seed.success, true, 'تجهيز القاعدة فشل: ' + (seed.error || ''));
const before = db.loadAllData();
const usedProductId = before.invoices[0].items[0].productId;

function payloadWithoutUsedProduct() {
  const p = JSON.parse(JSON.stringify(basePayload()));
  p.products = p.products.filter((x) => x.id !== usedProductId);
  return p;
}

console.log('\n=== كل كاتب من برّه الشاشة على نفس الحارس ===\n');

await test('١) الاستيراد (db-import-json) بيرفض حذف صنف مستخدم: رسالة مسمّاة عربي', () => {
  const res = db.importJson(JSON.stringify(payloadWithoutUsedProduct()), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  assert.equal(res.success, false, 'الاستيراد نجح وحذف صنفاً مستخدماً: ' + JSON.stringify(res).slice(0, 200));
  const msg = String(res.error || res.message || '');
  assert.match(msg, /الحذف لم يُنفَّذ/, 'الرسالة مش مسمّاة: ' + msg.slice(0, 120));
  assert.match(msg, /مستخدم في/, 'الرسالة ما بتقولش إن الصنف مستخدم: ' + msg.slice(0, 120));
});

await test('٢) وبيتقال للمحل يعمل إيه، مش نص خام بالإنجليزي', () => {
  const res = db.importJson(JSON.stringify(payloadWithoutUsedProduct()), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  const msg = String(res.error || res.message || '');
  assert.ok(!/Error|undefined|null|SQLITE|constraint/i.test(msg), 'الرسالة فيها نص خام: ' + msg.slice(0, 120));
  assert.match(msg, /سيبه في القايمة|غيّر اسمه/, 'الرسالة ما بتقولش التصرف: ' + msg.slice(0, 160));
});

await test('٣) وصفر صفوف اتكتبت: القاعدة زي ما هي بعد الرفض', () => {
  const after = db.loadAllData();
  assert.equal(after.products.length, before.products.length, 'عدد الأصناف اتغيّر بعد رفض');
  assert.ok(after.products.some((p) => p.id === usedProductId), 'الصنف المستخدم اتشال من القاعدة');
  assert.equal(after.invoices[0].items.length, before.invoices[0].items.length, 'سطور الفاتورة اتغيّرت');
});

await test('٤) ومفيش استثناء طالع للـUI (رد منظّم، مش throw)', () => {
  let threw = null;
  try { db.importJson(JSON.stringify(payloadWithoutUsedProduct()), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }); } catch (e) { threw = e; }
  assert.equal(threw, null, 'الكاتب رمى استثناء بدل ما يرجّع رسالة: ' + (threw && threw.message));
});

await test('٥) والعلم اللي بيفتح الباب مش مقروء من الـrenderer في `db-save`', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  // AGP-157: القناة بقت تتسجل عن طريق الغلاف `handle(...)` (اللي بيتحقق من إطار المرسل)،
  // فالشكل القديم `ipcMain.handle('db-save'` مش موجود — البحث بقى يقبل الاتنين.
  const start = Math.max(src.indexOf("handle('db-save'"), src.indexOf("ipcMain.handle('db-save'"));
  assert.ok(start > 0, 'مفيش هاندلر db-save');
  const nextHandler = src.indexOf('ipcMain.handle(', start + 10);
  const block = src.slice(start, nextHandler > 0 ? nextHandler : undefined);
  assert.match(block, /delete\s+safeOptions\.fullRestore|delete\s+options\.fullRestore/,
    'db-save بيمرّر fullRestore من الحمولة — أي نداء في الواجهة يقدر يعدّي الحارس');
  assert.ok(!/saveAllData\(data,\s*options\s*\)/.test(block),
    'db-save لسه بيمرّر options كما هي');
});

await test('٦) والاستعادة الحقيقية (backupArchive) لسه بتنده القاعدة بـfullRestore مباشرةً', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron/backupArchive.cjs'), 'utf8');
  assert.match(src, /importJsonFromFile\([\s\S]{0,200}fullRestore:\s*true/,
    'مسار الاستعادة الكاملة مش بيمرّر fullRestore — الاستعادة هتبقى مستحيلة');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
