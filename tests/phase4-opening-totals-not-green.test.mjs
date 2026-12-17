/**
 * ٤٢ (١١ ديسمبر) — كارت «إجمالي الكميات» مابيقولش «تمام» على مسودة هتترفض.
 *
 * القارئ B: مسودة فيها سطر بكمية سالبة كانت بتعرض إجمالي الكميات **أخضر** في خطوة المراجعة،
 * وبعدها الاعتماد يرفض «الكمية يجب أن تكون أكبر من صفر». الأخضر معناه «مفيش حاجة واقفة» — فهو
 * بيكدب على مسودة عمرها ما هتتقبل. الحالة الوحيدة اللي السالب بيوصل فيها للمراجعة بعد ٠٧ هي
 * **مسودة قديمة مستعادة**، فده لازم يبقى مقيس.
 *
 * النوع: الجزء (أ) **بيشغّل منطق المنتج** (نفس دوال التحقق والإجمالي اللي الشاشة بتناديها)،
 * والجزء (ب) **بيقرا المصدر** (إن اللون بقى مربوط بتحقق الاعتماد، مش ثابت أخضر).
 *
 * التشغيل: node phase4-opening-totals-not-green.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'oicard-'));
fs.writeFileSync(path.join(work, 'entry.js'), `export * from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'openingInventory.ts'))};\n`);
const bundle = path.join(work, 'oi.cjs');
await esbuild.build({
  entryPoints: [path.join(work, 'entry.js')], bundle: true, format: 'cjs', platform: 'node',
  outfile: bundle, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"test"' },
});
const OI = await import(pathToFileURL(bundle).href);

const PRODUCTS = [{
  id: 'p1', name: 'صنف تجربة', unit: 'عبوة', currentStock: 0, minStock: 0,
  purchasePrice: 90, salePrice: 100, category: 'عام', createdAt: '2026-12-01'
}];
const row = (id, qty, cost) => ({
  id, productId: 'p1', productName: 'صنف تجربة', unit: 'عبوة', quantity: qty,
  unitCost: cost, costUnknown: false, supplierCompany: 'شركة', representativeName: 'غير محدد'
});
function docWith(items) {
  const doc = OI.createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-12-01';
  doc.items = items;
  return doc;
}

console.log('\nأ) منطق المنتج: مسودة فيها سطر سالب مرفوضة، وإجماليها مابيتقصّش لصفر:');
test('سطر بكمية -5: الاعتماد مرفوض برسالة «أكبر من صفر»', () => {
  const v = OI.validateOpeningDocument(docWith([row('r1', -5, 90)]), PRODUCTS, {});
  assert.ok(v.errors.length > 0, 'التحقق مالقاش مشكلة في سطر -5');
  const msg = v.errors.map((e) => e.message).join(' | ');
  assert.ok(/أكبر من صفر/.test(msg), 'الرسالة: ' + msg);
});
test('إجمالي الكميات بيفضل -5 (مش صفر) — الرقم اللي الكارت بيعرضه', () => {
  const t = OI.recalcOpeningDocTotals([row('r1', -5, 90), row('r2', 2, 90)]);
  assert.equal(t.totalQuantity, -3, 'الإجمالي اتقصّ: ' + t.totalQuantity);
});
test('مسودة سليمة: مفيش أخطاء — الكارت يفضل أخضر', () => {
  const v = OI.validateOpeningDocument(docWith([row('r1', 3, 90)]), PRODUCTS, {});
  assert.deepEqual(v.errors, [], 'أخطاء في مسودة سليمة: ' + JSON.stringify(v.errors));
});

console.log('\nب) المصدر: اللون مربوط بتحقق الاعتماد، مش ثابت:');
const src = fs.readFileSync(path.join(ROOT, 'src', 'components', 'OpeningInventoryModal.tsx'), 'utf8');
test('كارت خطوة ٣: الأخضر مشروط، وفيه سطر بيقول إن الرقم مش نهائي', () => {
  const i = src.indexOf('إجمالي الكميات</p>');
  assert.notEqual(i, -1, 'مش لاقي كارت إجمالي الكميات');
  const card = src.slice(i, i + 700);
  assert.ok(/validation\.errors\.length > 0 \? 'text-amber-600' : 'text-emerald-600'/.test(card),
    'اللون مش مربوط بالتحقق: ' + card.slice(0, 300));
  assert.ok(/سطر هيمنع الاعتماد/.test(card), 'مفيش سطر بيقول إن فيه سطر هيمنع الاعتماد');
});
test('مفيش مكان بيعرض إجمالي الكميات أخضر بلا شرط', () => {
  const bare = [...src.matchAll(/text-emerald-600[^`'"]*tabular-nums[^>]*>\s*\{draftTotals\.totalQuantity\}/g)];
  assert.equal(bare.length, 0, 'أخضر ثابت على إجمالي الكميات: ' + JSON.stringify(bare.map((m) => m[0].slice(0, 60))));
});

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
if (failed) process.exit(1);
