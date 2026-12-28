/**
 * tip30-٢ (حكم المالك، 10 ديسمبر): الفاتورة اللي بنودها لا تُقرأ — تكلفتها تخرج من الربح المعروف
 * زي ما إيرادها خرج، والشاشتين نفس الرقم ونفس الوسم، وممنوع سطح يطبع «لا سطور مستبعدة» إلا لو
 * العدّ صفر فعلاً ومحسوب في نفس الاستدعاء.
 *
 * خط الأساس المقيس على cc9dd942: شاشة الأرباح تكلفة ٥٠٠٫٠٠ والورق ١٠٠٠٫٠٠ لنفس الشهر (الفرق
 * ٥٠٠٫٠٠ = تكلفة الفاتورة التالفة)، وبلوك الورق بيقول «لا سطور مستبعدة (كل سطور البيع مقيّمة)»
 * رغم إن فيه مستند مستبعد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// ── الدوال ──────────────────────────────────────────────────────────────────
const tmp = path.join(ROOT, `.tip30dam-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export { getProfitSummary, getUnknownCostSaleLines, getDamagedDocumentsValue } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};
export { buildCostSheet } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/booksSheet.ts'))};`,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent'
});
const A = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

const DAY = '2026-12-09';
const product = { id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150 };
const line = (o) => ({ productId: 'p1', productName: 'سكر', quantity: 1, price: 0, total: 0, ...o });
const sound = { id: 'n1', number: 'INV-9', customerId: 'c1', customerName: 'عميل أ', total: 900, date: DAY, items: [line({ costAtSale: 500, price: 900, total: 900 })] };
const damaged = { id: 'd1', number: 'INV-10', customerId: 'c1', customerName: 'عميل أ', total: 800, date: DAY, dataDamaged: true, items: [line({ costAtSale: 500, price: 800, total: 800 })] };

// ── ١) التكلفة والربح المعروف ───────────────────────────────────────────────
test('تكلفة الفاتورة التالفة خارج التكلفة، وإيرادها مسمّى كما هو (حكم tip25)', () => {
  const r = A.getProfitSummary([sound, damaged], [], [product]);
  assert.equal(r.cost, 500, 'التكلفة لسه شاملة التالفة: ' + r.cost);
  assert.equal(r.sales, 1700, 'إيراد التالفة خرج من المبيعات (حكم tip25 بيقوله يفضل): ' + r.sales);
  // تعديل مقصود ١٢/١٢: بعد TX-04 (قرار المالك) `netProfit` هو الربح **المؤكد** (400، بلا إيراد
  // التالفة المجهولة)، والمعادلة الخام اسمها `netProfitIncludingUnknown` (1200). الشرط زي ما هو:
  // إيراد التالفة لسه في المبيعات ومسمّى، ومش بيدخل الربح المؤكد.
  assert.equal(r.netProfit, 400);
  assert.equal(r.netProfitIncludingUnknown, 1200);
  assert.equal(r.unknownCostSales, 800);
  assert.equal(r.knownNetProfit, 400, 'الربح المعروف غلط: ' + r.knownNetProfit);
});

test('المستند التالف مسمّى بعدده ومبلغه على الملخص', () => {
  const r = A.getProfitSummary([sound, damaged], [], [product]);
  assert.equal(r.damagedDocumentCount, 1);
  assert.deepEqual(r.damagedDocumentNumbers, ['INV-10']);
  assert.equal(r.damagedDocumentValue, 800);
});

test('مبلغ المستندات التالفة على شاشة الأرباح = ٨٠٠٫٠٠ (مش صفر من ملخص بيمرّر السليمة)', () => {
  assert.equal(A.getDamagedDocumentsValue([sound, damaged]), 800);
  assert.equal(A.getDamagedDocumentsValue([sound]), 0);
});

test('ضابط: بلا مستند تالف الأرقام زي ما هي', () => {
  const r = A.getProfitSummary([sound], [], [product]);
  assert.equal(r.cost, 500);
  assert.equal(r.knownNetProfit, 400);
  assert.equal(r.damagedDocumentCount, 0);
  assert.equal(r.damagedDocumentValue, 0);
});

// ── ٢) الورق: نفس الرقم ونفس الوسم ──────────────────────────────────────────
function sheetFor(invoices) {
  const s = A.getProfitSummary(invoices, [], [product]);
  return {
    s,
    sheet: A.buildCostSheet({
      fromDate: '', toDate: '', costOfSales: Number(s.cost || 0),
      valuation: { value: 0, unknownLayers: 0, layers: 0, unknownLayerProductIds: [] },
      openingStock: { value: 0, units: 0, lines: 0, heldByRepsValue: 0, heldByRepsUnits: 0, inStoreValue: 0, unknownLines: 0 },
      unknownSaleLines: A.getUnknownCostSaleLines(invoices, [], [product])
    })
  };
}

test('الورق: الرقم ٥٠٠٫٠٠ زي الشاشة، مش ١٠٠٠٫٠٠', () => {
  const { sheet } = sheetFor([sound, damaged]);
  const row = sheet.rows.find(r => String(r[0]).includes('تكلفة المبيعات'));
  assert.equal(row[1], '500.00 ج.م', 'صف الورقة: ' + JSON.stringify(row));
});

test('الورق: مستحيل يطبع «لا سطور مستبعدة» على سطر التكلفة وفيه مستند مستبعد', () => {
  const { sheet } = sheetFor([sound, damaged]);
  // السطر المقصود هو سطر تكلفة المبيعات وحده — «لا سطور مستبعدة» في سطر أول المدة أو الطبقات
  // حكمه عدّ تاني، ومش موضوع البند.
  const costLine = sheet.scope.find(l => l.startsWith('تكلفة المبيعات:')) || '';
  const scope = sheet.scope.join(' | ');
  assert.ok(!costLine.includes('لا سطور مستبعدة'), 'سطر التكلفة بينفي الاستبعاد: ' + costLine);
  assert.match(scope, /بتكلفة غير معروفة خارج التكلفة/, 'السبب مش مكتوب: ' + scope);
  assert.match(scope, /إجماليها 800\.00/, 'المبلغ مش مكتوب: ' + scope);
  assert.match(scope, /INV-10/, 'المستند مش مسمّى: ' + scope);
});

test('ضابط: بمحل نضيف «لا سطور مستبعدة» بتتطبع لأن العدّ صفر فعلاً', () => {
  const { sheet } = sheetFor([sound]);
  assert.match(sheet.scope.join(' | '), /لا سطور مستبعدة/);
});

// ── ٣) الشاشة: التقارير الحقيقية (بلا بوابة كلمة سر) ───────────────────────
{
  const { buildPagesBundle, textOf, unlockProfitGate } = await import(path.join(ROOT, 'tests/helpers/page-harness.mjs'));
  const { mountAppProvider } = await import(path.join(ROOT, 'tests/helpers/app-context-harness.mjs'));
  const bundlePath = await buildPagesBundle(['Reports']);
  const data = {
    customers: [{ id: 'c1', name: 'عميل أ', phone: '', address: '', openingBalance: 0, createdAt: DAY }],
    representatives: [], products: [product], invoices: [sound, damaged], collections: [], returns: [],
    stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: 'shop-pass-1', hasProfitPassword: true },
    license: { activated: true, type: 'yearly', machineId: 'M', state: 'valid', canRead: true, canWrite: true },
    auditLogs: [], trialStart: DAY
  };
  const m = await mountAppProvider({ bundlePath, initialData: data, dbSave: async () => ({ success: true }) });
  const renderReports = () => { m.stub.__beginRender('page:Reports'); return m.mod.ReportsPage({}); };
  await unlockProfitGate(renderReports, m.settle);
  const txt = textOf(renderReports()).replace(/\s+/g, ' ');

  test('شاشة التقارير: صف الورق ٥٠٠٫٠٠ وبلا نفي كاذب على سطر التكلفة', () => {
    assert.match(txt, /تكلفة المبيعات: 500\.00/, 'صف التكلفة على الشاشة: ' + txt.slice(txt.indexOf('ورقة تكلفة'), txt.indexOf('ورقة تكلفة') + 400));
    const start = txt.indexOf('تكلفة المبيعات: سطر') >= 0 ? txt.indexOf('تكلفة المبيعات: سطر') : txt.indexOf('تكلفة المبيعات: لا');
    const end = txt.indexOf('تقييم المخزون', start);
    const costLine = start < 0 ? '' : txt.slice(start, end > start ? end : start + 200);
    assert.ok(!costLine.includes('لا سطور مستبعدة'), 'سطر التكلفة بينفي الاستبعاد: ' + costLine);
    assert.match(costLine, /إجماليها 800\.00/);
  });

  test('نفس الوسم موجود على شاشة الأرباح (المصدر بيرسمه من نفس المبلغ)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
    assert.match(src, /إجماليها \{formatCurrency\(damagedDocumentValue\)\}/);
    assert.match(src, /getDamagedDocumentsValue\(damagedInvoices\)/);
  });
}

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
