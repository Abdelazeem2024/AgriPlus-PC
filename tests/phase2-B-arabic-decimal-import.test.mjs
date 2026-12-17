/**
 * المرحلة 2 — B: الفاصلة العشرية العربية في الاستيراد.
 *
 * parseNumberCell كان يحوّل أشكال الأرقام العربية فقط، لا الفاصلة U+066B، فخلية «١٫٥٠٠» تصير NaN
 * ثم صفراً بلا تحذير — فيُقوَّم أول المدة بصفر بدل قيمته. القاعدة: تُطبَّع الفاصلة، والخلية التي
 * لا تُقرأ صف غير صالح يُبلَّغ عنه، والغامضة تُرفض بقراءتيها — ولا صفر بدل أي منهما.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-oi-import-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/openingInventory.ts'))};`,
    resolveDir: path.resolve('.'),
    loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const oi = await import(pathToFileURL(tmp).href);
try { fs.unlinkSync(tmp); } catch {}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const NOW = '2026-01-01T00:00:00.000Z';
const product = {
  id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة',
  unit: 'عبوة', purchasePrice: 0, salePrice: 200, minStock: 0, currentStock: 0, category: 'insecticide',
  notes: '', createdAt: NOW, updatedAt: NOW
};
const products = [product];
const csv = (cost) => 'اسم الصنف,الوحدة,الكمية,سعر التكلفة,الشركة\n' + `مبيد,عبوة,10,${cost},شركة\n`;

console.log('\n=== B: الفاصلة العربية في الاستيراد ===\n');

await test('«١٫٥٠٠» لا تصير صفراً: صف غير صالح يُبلَّغ بقراءتيه', async () => {
  const rep = oi.parseCsvOrTsvText(csv('١٫٥٠٠'), products, []);
  assert.equal(rep.items.length, 0, 'أُنشئ صنف من خلية غامضة');
  assert.equal(rep.invalidRows.length, 1, 'لم يُبلَّغ عن الصف: ' + JSON.stringify(rep));
  const reason = rep.invalidRows[0].reason;
  assert.match(reason.replace(/,/g, ''), /1500/, 'لا يعرض 1500: ' + reason);
  assert.match(reason, /1\.5(?!\d)/, 'لا يعرض 1.5: ' + reason);
  assert.ok(!/NaN/.test(reason), 'رسالة تقنية: ' + reason);
});

await test('«١٬٥٠٠» (فاصلة آلاف عربية) تُقرأ 1500', async () => {
  const rep = oi.parseCsvOrTsvText(csv('١٬٥٠٠'), products, []);
  assert.equal(rep.invalidRows.length, 0, 'رُفض الصف: ' + JSON.stringify(rep.invalidRows));
  assert.equal(rep.items.length, 1);
  assert.equal(rep.items[0].unitCost, 1500, 'القيمة ' + rep.items[0].unitCost);
});

await test('«١٫٥» (فاصلة عشرية عربية) تُقرأ 1.5 معدَّلاً لا صفراً', async () => {
  const rep = oi.parseCsvOrTsvText(csv('١٫٥'), products, []);
  assert.equal(rep.invalidRows.length, 0, 'رُفض الصف: ' + JSON.stringify(rep.invalidRows));
  assert.equal(rep.items[0].unitCost, 1.5, 'القيمة ' + rep.items[0].unitCost);
});

await test('خلية نصية «خمسة»: صف غير صالح يُبلَّغ، ولا صنف بصفر', async () => {
  const rep = oi.parseCsvOrTsvText(csv('خمسة'), products, []);
  assert.equal(rep.items.length, 0, 'أُنشئ صنف بصفر من خلية غير مقروءة');
  assert.equal(rep.invalidRows.length, 1, 'لم يُبلَّغ: ' + JSON.stringify(rep));
  // الرسالة الموحّدة (tip25، 10 ديسمبر) بتقول «مش رقم» بدل «غير مقروء كرقم» — نفس المعنى،
  // ونفس الشرط: الخلية غير المقروءة صف مرفوض يُبلَّغ، مش صنف بصفر.
  assert.match(rep.invalidRows[0].reason, /مش رقم/, rep.invalidRows[0].reason);
});

await test('«٢٠٠» عربي عادي: 200 (لم يتغيّر السلوك السليم)', async () => {
  const rep = oi.parseCsvOrTsvText(csv('٢٠٠'), products, []);
  assert.equal(rep.items[0].unitCost, 200);
});

await test('الخلية الفارغة تبقى «تكلفة غير معروفة» لا صفراً ولا صفاً غير صالح', async () => {
  const rep = oi.parseCsvOrTsvText(csv(''), products, []);
  assert.equal(rep.invalidRows.length, 0, 'رُفض صف فارغ: ' + JSON.stringify(rep.invalidRows));
  assert.equal(rep.items[0].costUnknown, true, 'لم يُعلَّم كتكلفة غير معروفة');
  assert.equal(rep.items[0].unitCost, null);
});

await test('مجموع المستند لا يُقوَّم بصفر: 10 × 1500 = 15000', async () => {
  const rep = oi.parseCsvOrTsvText(csv('١٬٥٠٠'), products, []);
  const doc = oi.createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = rep.items;
  const totals = oi.recalcOpeningDocTotals(rep.items);
  assert.equal(totals.totalValuedAmount, 15000, 'الإجمالي ' + JSON.stringify(totals));
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
