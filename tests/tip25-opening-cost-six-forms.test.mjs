/**
 * tip25 — تكلفة سطر أول المدة: شكل واحد لكل حالة، وقارئ واحد للثلاثة (التحقق، الإجماليات، الكتابة).
 *
 * الحكم (المالك، 10 ديسمبر) بالأشكال الستة:
 *  1) فاضي/بلا تكلفة بلا وسم            → يُعتمد بتحذير، موسوم مجهول، مسمّى.
 *  2) فاضي + costUnknown:true           → نفس اللي فوق.
 *  3) رقم مكتوب (+ وسم مجهول)           → الرقم هو التكلفة، والوسم بيتشال. مفيش صفر مكان رقم مكتوب.
 *  4) صفر مكتوب                         → مرفوض ZERO_COST.
 *  5) مدى/نص مشوَّش «150-200»            → مرفوض برسالة «التكلفة لازم رقم واحد»، مش ZERO_COST.
 *  6) فاضي + costUnknown:false          → مرفوض برسالة التناقض، مش INVALID_COST المجرَّد.
 *
 * والمسار الحقيقي: المالك بيفتح أول المدة باستيراد ملف. فالتست بيبدأ من ملف CSV مكتوب على القرص
 * فيه سطر بلا تكلفة، بيدخل بـimportOpeningSpreadsheet، وبيكمّل على نفس بوابة الاعتماد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const DAY = '2026-12-09';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// الحزمة جوه مجلد المشروع عشان `xlsx` يتحلّ نسبياً (الاستيراد الحقيقي بيستدعيه).
const bundlePath = path.join(ROOT, `.tmp-tip25-six-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath, logLevel: 'silent',
  external: ['xlsx']
});
const m = await import(bundlePath);
process.on('exit', () => { try { fs.unlinkSync(bundlePath); } catch { /* ignore */ } });

function product(id, name, purchasePrice = 250) {
  return { id, name, purchasePrice, salePrice: 300, currentStock: 0, minStock: 0, unit: 'كيس', category: 'عام', createdAt: DAY };
}
const products = [product('p1', 'سكر'), product('p2', 'مبيد')];
const representatives = [];
function emptyData() {
  return {
    customers: [], representatives: [], products, invoices: [], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: DAY
  };
}
function draft(items) {
  return {
    id: 'd1', docNumber: 'OPN-T', status: 'draft', openingDate: '2026-01-01', createdBy: 'أدمن',
    entryMode: 'flat', items: items.map((it, i) => ({
      id: String(i + 1), productId: it.productId, productName: it.productName, unit: 'كيس',
      quantity: it.quantity, supplierCompany: 'غير محدد', representativeName: 'غير محدد', ...it
    })),
    groups: [], notes: ''
  };
}
const line = (productId, productName, extra) => ({ productId, productName, quantity: 10, ...extra });

// ── المسار الحقيقي: ملف CSV على القرص فيه سطر بلا تكلفة ─────────────────────
const csvPath = path.join(os.tmpdir(), `opening-${process.pid}.csv`);
const csv = [
  'اسم الصنف,الوحدة,الكمية,سعر التكلفة,الشركة,المندوب,ملاحظات',
  'سكر,كيس,10,150,غير محدد,غير محدد,',
  'مبيد,كيس,5,,غير محدد,غير محدد,'
].join('\r\n');
fs.writeFileSync(csvPath, '\uFEFF' + csv, 'utf8');
process.on('exit', () => { try { fs.unlinkSync(csvPath); } catch { /* ignore */ } });

const buf = fs.readFileSync(csvPath);
const file = new File([buf], 'opening.csv', { type: 'text/csv' });
const report = await m.importOpeningSpreadsheet(file, products, representatives);

test('استيراد CSV: سطر بتكلفة 150 وسطر بلا تكلفة — الاتنين بيدخلوا المسودة، والفاضي موسوم مجهول', () => {
  assert.equal(report.items.length, 2, 'عدد البنود المستوردة: ' + report.items.length);
  assert.equal(report.items[0].unitCost, 150);
  assert.equal(report.items[0].costUnknown, false);
  assert.equal(report.items[1].unitCost, null, 'السطر الفاضي اتخزن برقم: ' + JSON.stringify(report.items[1]));
  assert.equal(report.items[1].costUnknown, true, 'السطر الفاضي مش موسوم مجهول');
});

const doc = draft(report.items);
const val = m.validateOpeningDocument(doc, products);

test('نفس المستند المستورد: يُعتمد — المجهول تحذير مسمّى، ومفيش خطأ عليه', () => {
  assert.equal(val.valid, true, 'المستند المستورد مرفوض: ' + JSON.stringify(val.errors));
  assert.equal(val.errors.filter(e => e.code === 'UNKNOWN_COST').length, 0, 'UNKNOWN_COST لسه في الأخطاء');
  const w = val.warnings.filter(x => x.code === 'UNKNOWN_COST');
  assert.equal(w.length, 1, 'عدد تحذيرات المجهول: ' + w.length);
  assert.match(w[0].message, /غير معروفة/, 'التحذير ما بيسمّيش المجهول');
});

const res = m.applyOpeningInventoryToData(emptyData(), doc, 'أدمن');

test('الاعتماد: الرقم المكتوب بيتخزن 150 بالظبط، والفاضي طبقة موسومة مجهولة', () => {
  assert.equal(res.ok, true, 'الاعتماد فشل: ' + (res.ok ? '' : res.error));
  const layers = res.nextData.inventoryLayers;
  const sugar = layers.find(l => l.productId === 'p1');
  const pesticide = layers.find(l => l.productId === 'p2');
  // مش «مش صفر» — الرقم نفسه، لأن صفر ومية وخمسين الاتنين «مش خطأ»
  assert.equal(sugar.unitCost, 150, 'الرقم المخزَّن على طبقة السكر: ' + sugar.unitCost);
  assert.notEqual(sugar.costUnknown, true, 'طبقة السكر اتوسمت مجهولة وفيها رقم');
  assert.equal(pesticide.costUnknown, true, 'طبقة المبيد ما اتوسمتش مجهولة');
  const doc = res.approvedDoc;
  assert.equal(doc.totalValuedAmount, 1500, 'قيمة المستند: ' + doc.totalValuedAmount);
  assert.equal(doc.unknownCostCount, 1, 'عدد البنود المجهولة: ' + doc.unknownCostCount);
});

// ── الأشكال الستة، كل واحد برسالته ──────────────────────────────────────────
function shape(extra) {
  const d = draft([line('p1', 'سكر', { quantity: 10, ...extra })]);
  const v = m.validateOpeningDocument(d, products);
  const t = m.recalcOpeningDocTotals(d.items);
  const r = m.applyOpeningInventoryToData(emptyData(), d, 'أدمن');
  return { v, t, r, d };
}

// القانون اتغيّر (حكم المالك 11 ديسمبر): «الوسم غلاب في كل قارئ». الوسم معناه «التكلفة مش
// معروفة»، والرقم اللي جنبه أثر تخزين مش دليل. فالأسيرشنات القديمة (الرقم بيكسب / إجمالي 1500 /
// الطبقة 150) بقت بتقيس القانون الملغي، واتبدّلت بأسيرشنات القانون الشغّال: مجهول، مستبعد من
// القيمة، معدود 1، والقيمة المجمّعة 0 مش 1500 — **والرقم ما يضيعش من على السطر**.
test('شكل (3): 150 + costUnknown:true → مجهول؛ الرقم بيتحفظ ويُسمّى، وما يدخلش القيمة', () => {
  const { v, t, r } = shape({ unitCost: 150, costUnknown: true });
  assert.equal(v.valid, true, 'مرفوض: ' + JSON.stringify(v.errors));
  const w = v.warnings.find(x => x.code === 'COST_FLAG_IGNORED');
  assert.ok(w, 'الوسم غلاب وما اتقالش للمالك');
  assert.match(w.message, /150/, 'التحذير ما بيقولش الرقم المخزَّن: ' + w.message);
  assert.match(w.message, /امسح الوسم أو صحّح التكلفة/, 'الرسالة ما بتقولش للمالك يعمل إيه: ' + w.message);
  assert.equal(t.unknownCostCount, 1, 'السطر الموسوم ما اتحسبش مجهولاً');
  assert.equal(t.totalValuedAmount, 0, 'القيمة اتاخدت من الرقم المكتوب جنب الوسم');
  assert.equal(r.ok, true);
  const layerCost = r.nextData.inventoryLayers[0].unitCost;
  assert.equal(layerCost, 0, 'الطبقة اتقيّمت بالرقم المكتوب جنب الوسم: ' + layerCost);
  assert.equal(r.nextData.inventoryLayers[0].costUnknown, true, 'الطبقة ما اتحفظتش موسومة مجهولة');
});

test('شكل (1): فاضي بلا وسم خالص → مجهول يُعتمد بتحذير، ومفيش خطأ', () => {
  const { v, t } = shape({ unitCost: null });
  assert.equal(v.valid, true, 'مرفوض: ' + JSON.stringify(v.errors));
  assert.equal(v.warnings.filter(x => x.code === 'UNKNOWN_COST').length, 1);
  assert.equal(t.unknownCostCount, 1, 'الإجماليات ما عدّتش السطر مجهولاً');
  assert.equal(t.totalValuedAmount, 0);
});

test('شكل (4): صفر صريح (وسم معروف) → هدية معروفة؛ وصفر مع وسم مجهول → ZERO_COST', () => {
  // متوسط ١٤ (قرار المالك): الصفر الصريح بدليله هدية معلومة، والصفر العاري/المتناقض مرفوض.
  const gift = shape({ unitCost: 0, costUnknown: false });
  assert.equal(gift.v.valid, true, 'الهدية الصريحة اترفضت: ' + JSON.stringify(gift.v.errors));
  assert.equal(gift.t.unknownCostCount, 0);
  assert.equal(gift.t.totalValuedAmount, 0);
  const { v } = shape({ unitCost: 0, costUnknown: true });
  assert.equal(v.valid, false);
  assert.ok(v.errors.some(e => e.code === 'ZERO_COST'), 'مفيش ZERO_COST: ' + JSON.stringify(v.errors));
});

test('شكل (5): «150-200» → رسالة «التكلفة لازم رقم واحد»، وعمرها ما ترجع ZERO_COST', () => {
  const { v } = shape({ unitCost: '150-200', costUnknown: false });
  assert.equal(v.valid, false);
  assert.equal(v.errors.filter(e => e.code === 'ZERO_COST').length, 0, 'لسه بيرجع ZERO_COST: ' + JSON.stringify(v.errors));
  const err = v.errors.find(e => e.code === 'INVALID_COST_TEXT');
  assert.ok(err, 'مفيش رسالة للنص المشوَّش: ' + JSON.stringify(v.errors));
  assert.match(err.message, /لازم رقم واحد/, 'الرسالة ما بتسمّيش المشكلة: ' + err.message);
  assert.match(err.message, /150-200/, 'الرسالة ما بتقولش اللي المالك كتبه: ' + err.message);
});

test('شكل (6): فاضي + costUnknown:false → رسالة التناقض، مش INVALID_COST المجرَّد', () => {
  const { v } = shape({ unitCost: null, costUnknown: false });
  assert.equal(v.valid, false);
  assert.equal(v.errors.filter(e => e.code === 'INVALID_COST').length, 0, 'لسه INVALID_COST مجرَّد');
  const err = v.errors.find(e => e.code === 'COST_FLAG_CONTRADICTION');
  assert.ok(err, 'مفيش رسالة تناقض: ' + JSON.stringify(v.errors));
  assert.match(err.message, /متوسّم إن تكلفته معروفة ومفيش تكلفة/, err.message);
});

// كان بيقول «قارئ واحد» وبيعدّي على نفس الفرع تلات مرات بنفس الشرط. بعد التعديل: كل شكل
// بيتقاس لوحده، وبيتأكد إن الإجماليات والتحقق بيتفقوا على نفس الحكم في الحالة دي بالذات.
const unknownShapes = [
  ['فاضي بلا وسم', { unitCost: null }, 1],
  ['نص فاضي', { unitCost: '' }, 1],
  ['فاضي + وسم مجهول', { unitCost: null, costUnknown: true }, 1],
  ['نص غير مقروء', { unitCost: '150-200' }, 1]
];
for (const [label, extra, expectedUnknown] of unknownShapes) {
  test(`قارئ واحد — ${label}: الإجماليات بتعدّه مجهولاً والتحقق مش بيرفضه كخطأ`, () => {
    const { v, t } = shape(extra);
    assert.equal(t.unknownCostCount, expectedUnknown, `${label}: الإجماليات عدّت ${t.unknownCostCount} مجهول: ` + JSON.stringify(t));
    assert.equal(t.totalValuedAmount, 0, `${label}: الإجماليات حسبت قيمة لسطر مجهول: ` + JSON.stringify(t));
    assert.equal(v.errors.filter(e => e.code === 'INVALID_COST' || e.code === 'COST_FLAG_CONTRADICTION').length, 0,
      `${label}: التحقق بيرفضه كخطأ: ` + JSON.stringify(v.errors));
  });
}

// ── خلية الجدول والإجمالي: دالة واحدة، مش تعبيرين متطابقين ──────────────────
// كان بيقارن الإجمالي بحاصل ضرب قيمة الصف — اتفاق بين دالتين مش قيمة متوقعة. بعد التعديل:
// كل شكل له رقم متوقع مكتوب في الجدول، والقيمة بتتقاس على الرقم ده مش على نفسها.
test('قيمة الصف (openingLineValue) والإجمالي (recalc) بيرجعوا الرقم المتوقع في السبعة أشكال', () => {
  const shapes = [
    ['رقم', { unitCost: 150 }, 150, 1500, 0],
    // القانون الجديد (11 ديسمبر): الوسم غلاب — الرقم المكتوب جنبه مش تكلفة، فالصف مجهول والقيمة 0.
    ['رقم + وسم', { unitCost: 150, costUnknown: true }, null, 0, 1],
    ['فاضي', { unitCost: null }, null, 0, 1],
    ['فاضي + وسم', { unitCost: null, costUnknown: true }, null, 0, 1],
    // الصفر المكتوب بيد المحل يفضل صفراً في العرض (زي ما هو)، والتحقق هو اللي بيرفضه ZERO_COST.
    ['صفر', { unitCost: 0, costUnknown: false }, 0, 0, 0],
    ['مدى', { unitCost: '150-200', costUnknown: false }, null, 0, 1],
    ['فاضي + «معروفة»', { unitCost: null, costUnknown: false }, null, 0, 1]
  ];
  for (const [name, extra, expectedUnit, expectedTotal, expectedUnknown] of shapes) {
    const item = { id: '1', productId: 'p1', productName: 'سكر', unit: 'كيس', quantity: 10, ...extra };
    const row = m.openingLineValue(item);
    const t = m.recalcOpeningDocTotals([item]);
    assert.equal(row.value, expectedUnit, `${name}: قيمة الصف ${row.value} بدل ${expectedUnit}`);
    assert.equal(t.totalValuedAmount, expectedTotal, `${name}: الإجمالي ${t.totalValuedAmount} بدل ${expectedTotal}`);
    assert.equal(t.unknownCostCount, expectedUnknown, `${name}: عدّ المجهول ${t.unknownCostCount} بدل ${expectedUnknown}`);
  }
});

// كان اسمه «الجدول بيعرض الرقم» وهو بينادي الدالة مش الجدول. بعد التعديل: بيقرأ صفوف الجدول
// اللي بتتطبع فعلاً (buildOpeningPrintRows) — نفس الدالة اللي زرار الطباعة والـPDF بينادوها.
// القانون اتغيّر (11 ديسمبر): الوسم غلاب، فالسطر الموسوم بيتطبع «غير معروفة» وإجماليه «غير
// معروفة»، والرقم 150 المخزَّن على السطر ما يتطبعش كتكلفة. إجمالي المستند بيبقى المعروف (0).
test('الرقم + وسم في المستند: صف الجدول المطبوع «غير معروفة»، مش 150', () => {
  const doc = {
    id: 'd1', docNumber: 'OPN-1', status: 'draft', openingDate: '2026-01-01', createdBy: 'أدمن', entryMode: 'flat',
    items: [{ id: '1', productId: 'p1', productName: 'سكر', unit: 'كيس', quantity: 10, unitCost: 150, costUnknown: true, supplierCompany: 'غير محدد', representativeName: 'غير محدد' }],
    groups: [], notes: ''
  };
  const rows = m.buildOpeningPrintRows(doc, false, 'ج.م');
  const line = rows.find(r => r[1] === 'سكر');
  assert.ok(line, 'صف الصنف مش في الجدول المطبوع: ' + JSON.stringify(rows));
  assert.equal(line[4], 'غير معروفة', 'خانة سعر التكلفة في الجدول: ' + JSON.stringify(line));
  assert.equal(line[5], 'غير معروفة', 'خانة الإجمالي في الجدول: ' + JSON.stringify(line));
  const total = rows[rows.length - 1];
  assert.ok(!/1,500\.00/.test(String(total[5])), 'الإجمالي اتاخد من رقم مخزَّن جنب الوسم: ' + JSON.stringify(total));
  // حكم المالك: الرقم بيقول المعروف في اسمه — الإجمالي وفيه بند مجهول اسمه «الإجمالي المعروف».
  assert.equal(total[1], 'الإجمالي المعروف', 'عنوان الإجمالي وفيه سطر مجهول: ' + JSON.stringify(total));
});

// ── الاستيراد: نفس الستة أشكال، مفيش قانون تاني ─────────────────────────────
async function importCsv(rows) {
  const p = path.join(os.tmpdir(), `opening-x-${process.pid}-${Math.random().toString(36).slice(2, 7)}.csv`);
  fs.writeFileSync(p, '\uFEFF' + ['اسم الصنف,الوحدة,الكمية,سعر التكلفة,غير معروفة,الشركة,المندوب,ملاحظات', ...rows].join('\r\n'), 'utf8');
  const f = new File([fs.readFileSync(p)], 'x.csv', { type: 'text/csv' });
  const rep = await m.importOpeningSpreadsheet(f, products, representatives);
  try { fs.unlinkSync(p); } catch { /* ignore */ }
  return rep;
}

const withNumberAndFlag = await importCsv(['سكر,كيس,10,150,نعم,غير محدد,غير محدد,']);
// القانون الجديد (11 ديسمبر): الوسم غلاب. الرقم 150 المخزَّن في الخلية **ما يترماش** (يتحفظ على
// السطر ويرجع أول ما الوسم يتمسح)، لكن الطبقة تتبني مجهولة — مش بسعر مخزَّن جنب وسم.
test('استيراد: خلية فيها 150 وعمود «غير معروفة» = نعم → الرقم يتحفظ، والطبقة مجهولة', () => {
  assert.equal(withNumberAndFlag.items.length, 1, 'الصف اتشال: ' + JSON.stringify(withNumberAndFlag.invalidRows));
  const it = withNumberAndFlag.items[0];
  assert.equal(it.unitCost, 150, 'الرقم اترمي: ' + JSON.stringify(it));
  const d = draft(withNumberAndFlag.items);
  const v = m.validateOpeningDocument(d, products);
  assert.equal(v.valid, true, 'المستند مرفوض: ' + JSON.stringify(v.errors));
  const w = v.warnings.find(x => x.code === 'COST_FLAG_IGNORED');
  assert.ok(w, 'الوسم اتشال من غير ما يُقال للمالك');
  const r = m.applyOpeningInventoryToData(emptyData(), d, 'أدمن');
  assert.equal(r.nextData.inventoryLayers[0].unitCost, 0, 'الطبقة اتقيّمت بالرقم المخزَّن جنب الوسم: ' + r.nextData.inventoryLayers[0].unitCost);
  assert.equal(r.nextData.inventoryLayers[0].costUnknown, true, 'الطبقة ما اتحفظتش مجهولة');
});

const zeroRow = await importCsv(['سكر,كيس,10,0,,غير محدد,غير محدد,']);
test('استيراد: صفر مكتوب في الخلية → هدية صريحة معروفة (متوسط ١٤)، مش مجهول', () => {
  assert.equal(zeroRow.invalidRows.length, 0, JSON.stringify(zeroRow.invalidRows));
  assert.equal(zeroRow.items.length, 1, 'الصف الصريح اترفض');
  assert.equal(zeroRow.items[0].unitCost, 0);
  assert.notEqual(zeroRow.items[0].costUnknown, true, 'الهدية الصريحة اتوسمت مجهولة');
});

const garbledRow = await importCsv(['سكر,كيس,10,150-200,,غير محدد,غير محدد,']);
test('استيراد: «150-200» → صف مرفوض برسالة «لازم رقم واحد»، مش صفر', () => {
  assert.equal(garbledRow.items.length, 0, 'المدى اتقبل');
  assert.equal(garbledRow.invalidRows.length, 1);
  // ١١ ديسمبر (٠٦): الرسالة بقت بتسمّي الخانة («تكلفة السطر») والنص بقى «مش رقم — اكتب رقم واحد»
  // بدل «لازم رقم واحد» اللي كان بيقول «التكلفة» في أي خانة. الحارس هو هو: رفض مسمّى، مش صفر.
  assert.match(garbledRow.invalidRows[0].reason, /تكلفة السطر: «150-200» مش رقم/, garbledRow.invalidRows[0].reason);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
