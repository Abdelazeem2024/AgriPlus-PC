/**
 * tip25 — قراءة رقم التكلفة (readRate): مفيش مدخل يطلع رقماً مختلفاً عن اللي المالك هيقراه.
 *
 * مقيس قبل الإصلاح على 22e9ca4e: '1,5' → 15 (والإجمالي 150 بدل 15)، '150 200' → 150200،
 * '1,500' → 1500 بلا تحذير بينما '1.500' غامض. والقيم المتوقعة هنا مكتوبة بالرقم في التست،
 * مش محسوبة من الدالة اللي بتقيسها.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-oi-rate-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/openingInventory.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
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
  unit: 'عبوة', purchasePrice: 0, salePrice: 200, minStock: 0, currentStock: 0, category: 'insecticide',
  notes: '', createdAt: NOW, updatedAt: NOW
};
// خلية التكلفة مقتبسة زي ما Excel بيصدّرها: الفاصلة جوه الخلية مش فاصل أعمدة.
const csv = (cost) => 'اسم الصنف,الوحدة,الكمية,سعر التكلفة,الشركة\n' + `مبيد,عبوة,10,"${cost}",شركة\n`;
const tsv = (cost) => 'اسم الصنف\tالوحدة\tالكمية\tسعر التكلفة\tالشركة\n' + `مبيد\tعبوة\t10\t${cost}\tشركة\n`;

console.log('\n=== readRate: الرقم اللي المالك هيقراه ===\n');

test('«1,5» → 1.5 مش 15', () => {
  const r = oi.readRate('1,5');
  assert.equal(r.ok, true);
  assert.equal(r.value, 1.5);
});

test('«150 200» مرفوض — مسافة جوه الرقم مش رقم واحد', () => {
  const r = oi.readRate('150 200');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'spaced');
  // تغيير مقصود ١١ ديسمبر (بند readRate): الرفض بيرجّع null مش صفر — «مش مقروء» ≠ «صفر».
  assert.equal(r.value, null);
});

test('«1,500» و«1.500» نفس الحكم: غامض 1.5 أو 1500', () => {
  for (const v of ['1,500', '1.500']) {
    const r = oi.readRate(v);
    assert.equal(r.ok, true, v);
    assert.deepEqual(r.ambiguous, [1.5, 1500], v);
  }
});

test('«1,500.00» و«1.500,00» → 1500 (فاصلة آلاف + عشرية)', () => {
  assert.equal(oi.readRate('1,500.00').value, 1500);
  assert.equal(oi.readRate('1.500,00').value, 1500);
  assert.equal(oi.readRate('1,500.00').ambiguous, undefined);
});

test('«1,500,000» → 1500000، و«1,50,000» مرفوض (مجموعة مش ٣ أرقام)', () => {
  assert.equal(oi.readRate('1,500,000').value, 1500000);
  assert.equal(oi.readRate('1,50,000').ok, false);
});

test('«١٬٥٠٠» فاصلة آلاف عربية → 1500، و«١٥٠» → 150، و«150٫٥» → 150.5', () => {
  assert.equal(oi.readRate('١٬٥٠٠').value, 1500);
  assert.equal(oi.readRate('١٥٠').value, 150);
  assert.equal(oi.readRate('150٫٥').value, 150.5);
});

test('«150-200» مرفوض مش رقم، و«-50» مقروء سالب (الرفض بيقول سالب)', () => {
  assert.equal(oi.readRate('150-200').ok, false);
  const neg = oi.readRate('-50');
  assert.equal(neg.ok, true);
  assert.equal(neg.value, -50);
});

test('فاصل في الآخر («150,») مرفوض، والفراغ يفضل فراغ', () => {
  assert.equal(oi.readRate('150,').ok, false);
  assert.equal(oi.readRate('150,').reason, 'trailing');
  assert.equal(oi.readRate('').ok, true);
  assert.equal(oi.readRate('').value, 0);
});

test('مسار اللصق: «1,5» بتخزّن 1.5، و«150 200» صف مرفوض بدل 150200', () => {
  const ok = oi.parseCsvOrTsvText(csv('1,5'), [product], []);
  const okItem = [...ok.items, ...ok.unmatchedRows][0];
  assert.equal(okItem.unitCost, 1.5, JSON.stringify(okItem));
  const pasted = oi.parseCsvOrTsvText(tsv('1,5'), [product], []);
  const pastedItem = [...pasted.items, ...pasted.unmatchedRows][0];
  assert.equal(pastedItem.unitCost, 1.5, 'لصق Excel (تاب): ' + JSON.stringify(pastedItem));
  const bad = oi.parseCsvOrTsvText(csv('150 200'), [product], []);
  assert.equal(bad.invalidRows.length, 1, JSON.stringify(bad.invalidRows));
  assert.match(bad.invalidRows[0].reason, /مسافة/, bad.invalidRows[0].reason);
  assert.equal([...bad.items, ...bad.unmatchedRows].length, 0);
});

test('الأثر على الإجمالي: كمية 10 بتكلفة «1,5» = 15.00 مش 150.00', () => {
  const doc = {
    id: 'd1', docNumber: 'OPN-1', status: 'draft', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat',
    items: [{ id: '1', productId: 'p1', productName: 'مبيد', unit: 'عبوة', quantity: 10, unitCost: 1.5, costUnknown: false, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }],
    groups: [], notes: ''
  };
  assert.equal(oi.recalcOpeningDocTotals(doc.items).totalValuedAmount, 15);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
