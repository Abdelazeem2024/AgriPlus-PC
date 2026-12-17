/**
 * tip25-د7 / البند 2 — قارئ واحد لسطور أول المدة وطبقاتها.
 *
 * على نفس البيانات كان السطحان يعطيان جوابين: `getOpeningStockSummary` يقول unknownLines 0
 * لسطر تكلفته صفر، و`getInventoryValuation` يقول unknownLayers 1 ويسمّي الصنف. سطر يُعدّ
 * معلوماً في ملخّص أول المدة ومجهولاً في تقييم المخزون هو عطل «قراءتين لرقم واحد» في أنقى صوره.
 * الحل المطلوب ليس أن يتفقا يدوياً بل أن يقرأ الاثنان تعريفاً واحداً (`isKnownUnitCost`).
 *
 * الاختبار يبني الحالات الخمس ويقارن الحكمين، ويقارن أيضاً القيمة: السطر المجهول لا يدخل
 * القيمة كأنه صفر في أي من السطحين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `tip25one-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const acc = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

const DAY = '2026-12-09';
const line = (id, unitCost, extra = {}) => ({
  id, productId: 'p1', productName: 'مبيد', quantity: 10, unitCost, supplierCompany: 'غير محدد', representativeName: 'غير محدد', ...extra
});

/** نفس البند كسطر في المستند وكطبقة في المخزون */
function pair(lineExtra, layerExtra) {
  const doc = { id: 'doc1', docNumber: 'OP-1', openingDate: DAY, status: 'approved', items: [line('l1', lineExtra.unitCost, lineExtra)] };
  const layer = { id: 'lay1', productId: 'p1', quantity: 10, unitCost: layerExtra.unitCost, receiptId: 'opening:doc1', date: DAY, seq: 1, createdAt: DAY, ...layerExtra };
  const summary = acc.getOpeningStockSummary({ openingInventoryDocs: [doc] });
  const val = acc.getInventoryValuation([layer]);
  return { summary, val };
}

const CASES = [
  ['صفر بلا وسم', { unitCost: 0 }, { unitCost: 0 }],
  ['تكلفة معروفة', { unitCost: 100 }, { unitCost: 100 }],
  ['وسم غير معروفة', { unitCost: 0, costUnknown: true }, { unitCost: 0, costUnknown: true }],
  ['بلا تكلفة', { unitCost: null }, { unitCost: null }],
  ['نص عربي «٨٠٠»', { unitCost: '٨٠٠' }, { unitCost: '٨٠٠' }]
];

for (const [label, lineExtra, layerExtra] of CASES) {
  test(`السطر والطبقة يتفقان على «${label}»`, () => {
    const { summary, val } = pair(lineExtra, layerExtra);
    assert.equal(summary.unknownLines, val.unknownLayers,
      `اختلفا على «${label}»: الملخّص ${summary.unknownLines} والتقييم ${val.unknownLayers}`);
    assert.equal(summary.value, val.value,
      `القيمة اختلفت على «${label}»: الملخّص ${summary.value} والتقييم ${val.value}`);
  });
}

test('السطر المجهول لا يدخل القيمة كأنه صفر في أي سطح', () => {
  const zero = pair({ unitCost: 0 }, { unitCost: 0 });
  assert.equal(zero.summary.unknownLines, 1, 'ملخّص أول المدة عَدّ سطر الصفر معلوماً');
  assert.equal(zero.summary.value, 0, 'قيمة السطر المجهول اتجمعت');
  assert.equal(zero.val.unknownLayers, 1, 'التقييم عَدّ الطبقة معروفة');
});

test('تكلفة معروفة: السطحان يحسبان نفس القيمة 1000', () => {
  const known = pair({ unitCost: 100 }, { unitCost: 100 });
  assert.equal(known.summary.unknownLines, 0, 'سطر سليم اتعدّ مجهول في الملخّص');
  assert.equal(known.val.unknownLayers, 0, 'طبقة سليمة اتعدّت مجهولة في التقييم');
  assert.equal(known.summary.value, 1000, 'قيمة الملخّص غلط');
  assert.equal(known.val.value, 1000, 'قيمة التقييم غلط');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
