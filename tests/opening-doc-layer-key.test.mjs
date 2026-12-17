/**
 * مستند أول المدة: الحارس بيقرا طبقاته الحقيقية، مش بيعدّها مرتين.
 *
 * العيب المقيس (١٢ ديسمبر، قارئ الاستخدام): بعد اعتماد مستند أول المدة بصنفين (٤٠ و٢٥)، شاشة
 * الأصناف عرضت «صنفان رصيدهم لا يطابق مجموع كميات طبقاتهم، بفرق إجمالي -65.00»، وصنف رصيده 40
 * وطبقاته 80. الداتا سليمة: الكاتب بيسجّل الطبقة بـ`receiptId = 'opening:' + doc.id`
 * (src/lib/openingInventory.ts:558)، والقارئ كان بيدوّر على `doc.id` من غير البادئة
 * (src/lib/accounting.ts:378 و385) — فكل وحدات المستند كانت بتنضاف فوق الطبقات الحقيقية
 * (src/lib/accounting.ts:415-418)، والإنذار الكاذب بيطبع في ورقة التكلفة كمان.
 *
 * المسار المقيس هو المسار الحقيقي: `applyOpeningInventoryToData` الحقيقية، وبعدها نفس الدالتين
 * اللي الشاشتين والورقة بينادوا بيهم. التشغيل: node tests/opening-doc-layer-key.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `opening-key-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { applyOpeningInventoryToData, createEmptyOpeningDocument } from ${JSON.stringify(path.join(ROOT, 'src/lib/openingInventory.ts'))};
export { getOpeningDocUnitsWithoutLayers, getStockLayerDrift, getInventoryValuation, getInventoryValuationAsOf, getPeriodValuationBasis } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.join(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const m = await import(out);
process.on('exit', () => { try { fs.unlinkSync(out); } catch { /* ignore */ } });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}

const now = '2026-12-12T09:00:00.000Z';
const baseData = () => ({
  products: [
    { id: 'P1', name: 'صنف أ', unit: 'عبوة', currentStock: 0, purchasePrice: 0, salePrice: 15, minStock: 0, category: 'insecticide', createdAt: now, updatedAt: now },
    { id: 'P2', name: 'صنف ب', unit: 'عبوة', currentStock: 0, purchasePrice: 0, salePrice: 30, minStock: 0, category: 'insecticide', createdAt: now, updatedAt: now }
  ],
  inventoryLayers: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' }
});
const approved = () => {
  const doc = m.createEmptyOpeningDocument('مدير النظام');
  doc.openingDate = '2026-12-12';
  doc.items = [
    { id: 'i1', productId: 'P1', productName: 'صنف أ', unit: 'عبوة', quantity: 40, unitCost: 10 },
    { id: 'i2', productId: 'P2', productName: 'صنف ب', unit: 'عبوة', quantity: 25, unitCost: 20 }
  ];
  const res = m.applyOpeningInventoryToData(baseData(), doc, 'مدير النظام');
  assert.equal(res.ok, true, 'اعتماد المستند فشل: ' + (res.error || ''));
  return res.nextData;
};
const driftOf = (data) => {
  const docUnits = m.getOpeningDocUnitsWithoutLayers(data.openingInventoryDocs || [], data.inventoryLayers || []);
  return { docUnits, drift: m.getStockLayerDrift(data.products || [], data.inventoryLayers || [], { docUnitsByProduct: docUnits }) };
};
const sheetBase = {
  costOfSales: 0,
  valuation: { value: 900, unknownLayers: 0, layers: 2 },
  openingStock: { value: 900, units: 65, lines: 2, heldByRepsValue: 0, unknownLines: 0 },
  unknownSaleLines: { count: 0, names: [] }
};

// ── ١) الأرقام المخزّنة: الرصيد والطبقات والتقييم (ما تتغيّرش بأي إصلاح عرض) ──
test('١) اعتماد المستند بيكتب رصيد 40/25 وطبقات 40/25 بتكلفة 10/20 — والتقييم 900.00', () => {
  const d = approved();
  const stock = d.products.map(p => `${p.id}=${p.currentStock}`).join(' ');
  assert.equal(stock, 'P1=40 P2=25', 'الرصيد المخزَّن اتغيّر: ' + stock);
  const layers = d.inventoryLayers.map(l => `${l.productId}:${l.quantity}@${l.unitCost}:${l.receiptId}`).sort().join(' | ');
  assert.equal(layers, 'P1:40@10:opening:' + d.openingInventoryDocs[0].id + ' | P2:25@20:opening:' + d.openingInventoryDocs[0].id,
    'الطبقات المخزَّنة اتغيّرت: ' + layers);
  const val = m.getInventoryValuation(d.inventoryLayers, d.products);
  assert.equal(val.value, 900, 'تقييم المخزون اتغيّر: ' + val.value);
});

// ── ٢) السطور اللي ليها طبقة ما بتتحسبش «وحدات بلا طبقات» ──────────────────
test('٢) مستند معتمد وطبقاته مكتوبة ⇒ صفر وحدات «بلا طبقات»', () => {
  const { docUnits } = driftOf(approved());
  assert.equal(docUnits.size, 0, 'وحدات محسوبة مرتين: ' + JSON.stringify([...docUnits]));
});

// ── ٣) الانحراف اللي الشاشة بتقراه = صفر (ده اللي بيطلع أحمر قبل الإصلاح) ────
test('٣) getStockLayerDrift على نفس الداتا = صفر صنف وصفر فرق', () => {
  const { drift } = driftOf(approved());
  assert.equal(drift.products, 0,
    'أصناف بفرق: ' + JSON.stringify(drift.rows.map(r => ({ name: r.name, stock: r.currentStock, layers: r.layerQuantity, diff: r.difference })))
    + ' | الإجمالي ' + drift.totalDifference);
  assert.equal(drift.totalDifference, 0, 'الفرق الإجمالي مش صفر: ' + drift.totalDifference);
});

// ── ٤) الورقة المطبوعة: مفيش سطر فرق، والجملة تقول إن كل شيء مطابق ───────────
test('٤) ورقة التكلفة ما بتطبعش سطر «فرق الرصيد» وبتقول إن كل صنف مطابق', () => {
  const { drift } = driftOf(approved());
  const sheet = m.buildCostSheet({ ...sheetBase, stockDrift: drift });
  const row = sheet.rows.find(r => String(r[0]).includes('فرق الرصيد'));
  assert.equal(row, undefined, 'الورقة طبعت سطر فرق كاذب: ' + JSON.stringify(row));
  assert.match(sheet.scope.join(' | '), /كل صنف رصيده يطابق مجموع كميات طبقاته/, 'الورقة مش بتقول إن كل شيء مطابق');
});

// ── ٥) ضابط: لما يبقى فيه فرق حقيقي، الحارس بيمسكه ويسمّيه ─────────────────
test('٥) ضابط: رصيد مش متزامن فعلاً ⇒ الحارس أحمر ويسمّي الصنف والفرق', () => {
  // الطبقة موجودة (25) والرصيد اتصفّر — ده انحراف حقيقي مش موضَّح بمستند، لازم يتقال.
  const d = approved();
  const broken = { ...d, products: d.products.map(p => (p.id === 'P2' ? { ...p, currentStock: 0 } : p)) };
  const { drift } = driftOf(broken);
  const row = drift.rows.find(r => r.productId === 'P2');
  assert.ok(row, 'الحارس ما شافش الصنف الناقص: ' + JSON.stringify(drift.rows.map(r => r.productId)));
  assert.equal(row.currentStock, 0, 'الرصيد غلط: ' + row.currentStock);
  assert.equal(row.layerQuantity, 25, 'الطبقات غلط: ' + row.layerQuantity);
  assert.equal(row.difference, -25, 'الفرق غلط: ' + row.difference);
});

// ١٤ ديسمبر: توسيع الحارس يغطي تقييم الفترة كذلك — نفس عيب بادئة `opening:` كان فيها
// (مقاس قديم: ٢٣٠٠ و١٣٠ وحدة بدل ١١٥٠ و٦٥). الحارس ده كان بيستورد ٣ دوال بس.
test('تقييم الفترة يقرا مستند أول المدة مرة واحدة (getInventoryValuationAsOf)', () => {
  const data = approved();
  const asOf = m.getInventoryValuationAsOf({
    invoices: [], products: data.products || [], receipts: [], openingDocs: data.openingInventoryDocs || [],
    returns: [], repReturns: [], layers: data.inventoryLayers || [], date: '2026-12-12', boundary: 'end'
  });
  assert.equal(Number(asOf.value), 900, 'قيمة تقييم الفترة: ' + Number(asOf.value) + ' (لازم ٩٠٠ مش ١٨٠٠)');
  assert.equal(Number(asOf.reconstructedUnits), 65, 'وحدات تقييم الفترة: ' + Number(asOf.reconstructedUnits) + ' (لازم ٦٥ مش ١٣٠)');
});
test('ومسار التقرير الموصول (getPeriodValuationBasis) بنفس الرقم', () => {
  const data = approved();
  const basis = m.getPeriodValuationBasis({
    invoices: [], products: data.products || [], receipts: [], openingDocs: data.openingInventoryDocs || [],
    returns: [], repReturns: [], layers: data.inventoryLayers || [], fromDate: '2026-12-01', toDate: '2026-12-31'
  });
  const value = Number(basis && basis.closing && basis.closing.value);
  assert.equal(value, 900, 'قيمة الأساس: ' + value + ' (لازم ٩٠٠)');
});

console.log('\nالنتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل');
process.exit(failed === 0 ? 0 : 1);
