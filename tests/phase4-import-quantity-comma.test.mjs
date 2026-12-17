/**
 * بند «الفاصلة» — خانة الكمية في استيراد أول المدة (`openingInventory.ts:927`).
 *
 * قبل الإصلاح: `parseNumberCell` كان بيشيل الفاصلة قبل أي قراءة، فـ:
 *   «1,5»   ⇒ 15      (جنب ونص كيلو بيدخل المخزون ١٥)
 *   «1.500» ⇒ 1.5     (تخمين صامت)
 *   «1.500,50» ⇒ 1.5005
 * والقيمة الغلط دي بتقوّم أول المدة وبتمشي في المخزون والتكلفة.
 *
 * بعد الإصلاح: نفس قانون الخانة — آلاف صريحة ⇒ رقم · نقطة+٣ ⇒ صف مرفوض بقراءتيه ·
 * غير مقروء ⇒ صف مرفوض بسبب مسمّى. مفيش صفر ومفيش تخمين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-oi-qty-${process.pid}.mjs`);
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
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const NOW = '2026-01-01T00:00:00.000Z';
const product = {
  id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة',
  unit: 'كيلو', purchasePrice: 0, salePrice: 200, minStock: 0, currentStock: 0, category: 'insecticide',
  notes: '', createdAt: NOW, updatedAt: NOW
};
const products = [product];
// العمود الثالث هو الكمية — التكلفة ثابتة 100 عشان أي فشل يبان إنه من الكمية.
// TSV عشان الفاصلة في الخلية تفضل في الخلية (زي تصدير إكسل).
const csv = (qty) => 'اسم الصنف\tالوحدة\tالكمية\tسعر التكلفة\tالشركة\n' + `مبيد\tكيلو\t${qty}\t100\tشركة\n`;
const run = (qty) => oi.parseCsvOrTsvText(csv(qty), products, []);

console.log('\n=== خانة الكمية: الفاصلة ما بتتحوّلش رقم غلط ===\n');

test('«1,5» = 1.5 (كانت بتتحوّل 15)', () => {
  const rep = run('1,5');
  assert.equal(rep.invalidRows.length, 0, JSON.stringify(rep.invalidRows));
  assert.equal(rep.items[0].quantity, 1.5);
});

test('«1.500» غامضة: صف مرفوض بقراءتيها (كانت 1.5 بصامت)', () => {
  const rep = run('1.500');
  assert.equal(rep.items.length, 0, 'اتعمل صنف من خلية غامضة');
  assert.equal(rep.invalidRows.length, 1);
  const reason = rep.invalidRows[0].reason;
  assert.match(reason.replace(/,/g, ''), /1500/, reason);
  assert.match(reason, /1\.5(?!\d)/, reason);
  assert.ok(!/NaN/.test(reason), reason);
});

test('«1,500» آلاف صريحة = 1500 بلا سؤال', () => {
  const rep = run('1,500');
  assert.equal(rep.invalidRows.length, 0, JSON.stringify(rep.invalidRows));
  assert.equal(rep.items[0].quantity, 1500);
});

test('«1.500,50» = 1500.5 (كانت 1.5005)', () => {
  const rep = run('1.500,50');
  assert.equal(rep.invalidRows.length, 0, JSON.stringify(rep.invalidRows));
  assert.equal(rep.items[0].quantity, 1500.5);
});

test('«١٫٥» عربي = 1.5', () => {
  const rep = run('١٫٥');
  assert.equal(rep.items[0].quantity, 1.5);
});

test('«١٬٥٠٠» فاصلة آلاف عربية = 1500', () => {
  const rep = run('١٬٥٠٠');
  assert.equal(rep.items[0].quantity, 1500);
});

test('«2.75» كسر عادي محفوظ زي ما هو', () => {
  const rep = run('2.75');
  assert.equal(rep.items[0].quantity, 2.75);
});

test('«خمسة» نص: صف مرفوض بسبب مسمّى', () => {
  const rep = run('خمسة');
  assert.equal(rep.items.length, 0);
  assert.match(rep.invalidRows[0].reason, /مش رقم/, rep.invalidRows[0].reason);
});

test('«150-200» رقمين ملزوقين: مرفوض', () => {
  const rep = run('150-200');
  assert.equal(rep.items.length, 0);
  assert.match(rep.invalidRows[0].reason, /مش رقم/, rep.invalidRows[0].reason);
});

test('«1 500» مسافة جوه الرقم: مرفوض ومسمّى السبب', () => {
  const rep = run('1 500');
  assert.equal(rep.items.length, 0);
  assert.match(rep.invalidRows[0].reason, /مسافة/, rep.invalidRows[0].reason);
});

test('الفاضي و«0» و«-3»: نفس رسالة الكمية القديمة، صف مرفوض', () => {
  for (const v of ['', '0', '-3']) {
    const rep = run(v);
    assert.equal(rep.items.length, 0, `قيمة «${v}» اتعملها صنف`);
    assert.equal(rep.invalidRows.length, 1, `قيمة «${v}» ما اتبلغش عنها`);
    assert.match(rep.invalidRows[0].reason, /الكمية مفقودة أو أقل من أو تساوي صفر/, rep.invalidRows[0].reason);
  }
});

test('القيمة الغامضة ما بتوصلش للمستند: مجموع المستند مش بيتقوّم برقم مخمَّن', () => {
  const rep = run('1.500');
  assert.equal(rep.items.length, 0);
  const doc = oi.createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = rep.items;
  const totals = oi.recalcOpeningDocTotals(rep.items);
  assert.equal(totals.totalValuedAmount, 0, JSON.stringify(totals));
});

test('مسار التكلفة ما اتلمسش (`readOpeningLineCost` زي ما هو)', () => {
  const src = fs.readFileSync(path.join('src/lib/openingInventory.ts'), 'utf8');
  assert.ok(/readOpeningLineCost/.test(src), 'قارئ التكلفة اختفى');
  assert.ok(!/function parseNumberCell/.test(src), 'القارئ القديم اللي بيشيل الفاصلة لسه موجود');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل\n`);
if (failed > 0) process.exit(1);
