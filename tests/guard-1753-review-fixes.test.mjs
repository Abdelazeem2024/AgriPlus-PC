/** حراس دائمة 1.7.53 — عيوب مراجعة 1.7.52 المستقلة D1–D8 + M33 + CRLF/CI.
 * كل بند سلوكي بأرقام يدوية: المعاينة = المطبَّق، الاستيراد يرحّل ويسمّي،
 * علم الاختلاف بكل سطح، نسبة الهامش 67% والصافي منفصل، مقاسة/تقديرية،
 * وسوم الجداول الناقصة، ورفض إجمالي مرتجع مرسل مختلف بالاسم. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadDbModule } from './helpers/db-harness.mjs';
import { buildAll } from './super/build.mjs';
await buildAll();
const { mount, emptyData, L } = await import('./super/common.mjs');

const fail = [];
const check = (c, m) => { if (globalThis.__agriCheck) globalThis.__agriCheck(!!c, !c); if (!c) fail.push(m); };
const eq = (a, b, m) => check(Math.abs(Number(a) - Number(b)) < 0.005, `${m}: ${a} != ${b}`);
const src = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const OLD = '2026-10-01T09:00:00.000Z';

// ── D1: معاينة إعادة التسعير عند جهل جزئي = المطبَّق بالقرش ──────────────
{
  const before = [{ id: 'i1', number: 'INV-1', total: 900, discount: 0, items: [
    { productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 300, total: 900, costAtSale: 100,
      consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 3, unitCost: 100, receiptId: 's1', date: '2026-12-10', seq: 1 }] }
  ] }];
  const after = [{ id: 'i1', number: 'INV-1', total: 900, discount: 0, items: [
    { productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 300, total: 900, costAtSale: 100,
      costUnknown: true, unknownQty: 2, stockShortfall: 2,
      consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 1, unitCost: 100, receiptId: 's1', date: '2026-12-10', seq: 1 }] }
  ] }];
  const moves = L.repricedInvoiceMoves(before, after);
  check(moves.length === 1, 'D1: move missing');
  if (moves.length) {
    eq(moves[0].beforeCost, 300, 'D1 beforeCost');
    eq(moves[0].afterCost, 100, 'D1 afterCost (known part kept, not 0)');
    eq(moves[0].profitBefore, 600, 'D1 profitBefore');
    eq(moves[0].profitAfter, 200, 'D1 profitAfter (not 0)');
    eq(moves[0].unknownSalesBefore, 0, 'D1 unknownSalesBefore');
    eq(moves[0].unknownSalesAfter, 600, 'D1 unknownSalesAfter (not 900)');
    eq(moves[0].unknownQtyAfter, 2, 'D1 unknownQtyAfter');
  }
  // المطبَّق فعليًا من ملخص الربح نفسه — نفس الأرقام
  const ps = L.getProfitSummary(after, [], [], 0);
  eq(ps.cost, 100, 'D1 applied cost');
  eq(ps.knownNetProfit, 200, 'D1 applied confirmed profit');
  eq(ps.unknownCostSales, 600, 'D1 applied unknown sales');
}

// D1 متجر حقيقي: نص المعاينة والتدقيق بالأرقام المطبَّقة نفسها
{
  const m = await mount({ tag: 'g1753-d1', initialData: emptyData({
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: 'ش', region: '', notes: '', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 2, createdAt: OLD, updatedAt: OLD }],
    stockReceipts: [{ id: 's1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', notes: '', totalValue: 500, paidAmount: 0, createdAt: OLD, items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }] }],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 2, unitCost: 100, receiptId: 's1', date: '2026-12-10', seq: 1, createdAt: OLD }],
    invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-15', subtotal: 900, discount: 0, total: 900, notes: '', createdAt: OLD, updatedAt: OLD,
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 300, total: 900, costAtSale: 100, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 3, unitCost: 100, costUnknown: false, date: '2026-12-10', seq: 1, receiptId: 's1' }] }] }]
  }) });
  const dialogs = [];
  m.ctx().setDialogSeam({ confirm: (x) => { dialogs.push(String(x)); return true; }, alert: (x) => dialogs.push('ALERT:' + x) });
  const ok = await m.ctx().updateStockReceipt('s1', { representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitCost: 100 }], paidAmount: 0 });
  await m.settle(50);
  const d = m.saved();
  const preview = dialogs.join('\n');
  check(ok === true, 'D1 store edit failed: ' + preview);
  check(preview.includes('التكلفة المعروفة 300 ← 100'), 'D1 preview cost text: ' + preview);
  check(preview.includes('الربح المعروف 600 ← 200'), 'D1 preview profit text: ' + preview);
  check(preview.includes('مبيعات بلا تكلفة معروفة 0 ← 600'), 'D1 preview unknown text: ' + preview);
  const ps = L.getProfitSummary(d.invoices, d.returns, d.products, 0);
  eq(ps.cost, 100, 'D1 store applied cost');
  eq(ps.knownNetProfit, 200, 'D1 store applied profit');
  eq(ps.unknownCostSales, 600, 'D1 store applied unknown sales');
  const auditText = (d.auditLogs || []).map((a) => String(a.details || '')).join('\n');
  check(auditText.includes('التكلفة المعروفة 300 ← 100') && auditText.includes('الربح المعروف 600 ← 200'),
    'D1 audit does not carry preview numbers: ' + auditText.slice(-400));
  m.ctx().setDialogSeam(null);
}

// ── D2/D5: علم اختلاف الإجمالي والسطر بكل سطح ───────────────────────────
{
  const data = {
    invoices: [{ id: 'i1', number: 'INV-9', customerId: 'c1', total: 9999, discount: 0,
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 1500 }] },
      { id: 'i2', number: 'INV-10', customerId: 'c1', total: 500, discount: 0,
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 500 }] }],
    returns: [], stockReceipts: [], representativeReturns: []
  };
  const mm = L.documentTotalMismatches(data);
  check(mm.length === 2, `D2/D5 mismatch count ${mm.length} != 2`);
  const lineOnly = mm.find((x) => x.id === 'i2');
  check(!!lineOnly && (lineOnly.lineMismatches || []).length === 1, 'D5 line-only mismatch not flagged');
  if (lineOnly) {
    eq(lineOnly.lineMismatches[0].stored, 500, 'D5 line stored');
    eq(lineOnly.lineMismatches[0].expected, 1500, 'D5 line expected qty*price');
  }
  const note = L.documentMismatchNoteText(mm);
  check(note.includes('9999') && note.includes('1500') && note.includes('كمية×سعر 1500'), 'D2/D5 note text: ' + note);
  for (const [page, marker] of [['Dashboard', 'dashboard'], ['Customers', 'customers'],
    ['CustomerStatement', 'customer-statement'], ['Profits', 'profits'], ['Reports', 'reports']]) {
    const pageSrc = src(`src/pages/${page}.tsx`);
    check(pageSrc.includes(`data-document-mismatch="${marker}"`), `D2 surface ${page} has no mismatch flag`);
    check(pageSrc.includes('documentMismatch'), `D2 surface ${page} does not use shared mismatch source`);
  }
}

// ── D3: استيراد قديم paidAmount بلا صف دفعة يرحّل ويسمّي ─────────────────
{
  const { db } = loadDbModule({ tag: 'g1753-d3' });
  const now = new Date().toISOString();
  const legacy = {
    customers: [], representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: 'ش', region: '', notes: '', openingBalance: 0, createdAt: now, updatedAt: now }],
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 10, createdAt: now, updatedAt: now }],
    invoices: [], collections: [], returns: [],
    stockReceipts: [
      { id: 's1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', notes: '', totalValue: 1000, paidAmount: 400, createdAt: now,
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100 }] },
      { id: 's2', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-11', notes: '', totalValue: 500, paidAmount: 400, createdAt: now,
        items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100 }] }
    ],
    representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-12', notes: '', totalValue: 100, paidAmount: 70, createdAt: now,
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 }] }],
    payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب', amount: 250, stockReceiptId: 's2', date: '2026-12-11', notes: 'سداد', createdAt: now }],
    expenses: [], stockMovements: [], inventoryLayers: [], auditLogs: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', logo: '' }
  };
  const res = db.importJson(JSON.stringify(legacy), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  check(res.success === true, 'D3 import failed: ' + (res.error || res.message || ''));
  const warningsText = (res.warnings || []).join('\n');
  check(warningsText.includes('اترحّلت') && warningsText.includes('400'), 'D3 migration warning unnamed: ' + warningsText);
  check(warningsText.includes('مرتجع مندوب') && warningsText.includes('70'), 'D3 rep-return paidAmount not named: ' + warningsText);
  const after = db.loadAllData();
  const bal = L.getRepresentativeBalance('r1', after);
  // دين: استلامات 1500 − مرتجع 100 − دفعات (250 + مرحّل 400 + مرحّل 150) = 600
  eq(bal.balance, 600, 'D3 delegate balance after migration');
  eq(bal.paid, 800, 'D3 paid total');
  const legacyRows = (after.payments || []).filter((p) => String(p.id).startsWith('legacy-paid-'));
  check(legacyRows.length === 2, `D3 legacy payment rows ${legacyRows.length} != 2`);
  // إعادة استيراد نفس الملف: لا تكرار ولا تضاعف
  const res2 = db.importJson(JSON.stringify(legacy), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  check(res2.success === true, 'D3 reimport failed');
  const after2 = db.loadAllData();
  eq(L.getRepresentativeBalance('r1', after2).balance, 600, 'D3 balance after reimport (no double)');
  check((after2.payments || []).filter((p) => String(p.id).startsWith('legacy-paid-')).length === 2, 'D3 reimport duplicated legacy rows');
  // ذهاب وعودة كامل: لا ترحيل جديد ولا تحذير ترحيل
  const full = db.exportJson({ mode: 'full' });
  const res3 = db.importJson(full, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  check(res3.success === true, 'D3 full roundtrip failed: ' + (res3.error || ''));
  check(!(res3.warnings || []).join('\n').includes('اترحّلت'), 'D3 full roundtrip re-migrated');
  eq(L.getRepresentativeBalance('r1', db.loadAllData()).balance, 600, 'D3 balance after full roundtrip');
}

// D3-class: تعديل استلام عليه دفعتان مربوطتان لا يضاعف المدفوع
{
  const m = await mount({ tag: 'g1753-d3edit', initialData: emptyData({
    representatives: [{ id: 'r1', name: 'مندوب', phone: '', company: 'ش', region: '', notes: '', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 10, createdAt: OLD, updatedAt: OLD }],
    stockReceipts: [{ id: 's1', representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', notes: '', totalValue: 1000, paidAmount: 400, createdAt: OLD, items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100 }] }],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 's1', date: '2026-12-10', seq: 1, createdAt: OLD }],
    payments: [
      { id: 'pay1', representativeId: 'r1', representativeName: 'مندوب', amount: 250, stockReceiptId: 's1', date: '2026-12-10', notes: 'سداد', createdAt: OLD },
      { id: 'pay2', representativeId: 'r1', representativeName: 'مندوب', amount: 150, stockReceiptId: 's1', date: '2026-12-10', notes: 'سداد', createdAt: OLD }
    ]
  }) });
  const dialogs = [];
  m.ctx().setDialogSeam({ confirm: (x) => { dialogs.push(String(x)); return true; }, alert: (x) => dialogs.push('ALERT:' + x) });
  const ok = await m.ctx().updateStockReceipt('s1', { representativeId: 'r1', representativeName: 'مندوب', date: '2026-12-10', notes: '', items: [{ productId: 'p1', productName: 'مبيد', quantity: 10, unitCost: 100 }], paidAmount: 400 });
  await m.settle(50);
  const d = m.saved();
  check(ok === true, 'D3 edit failed: ' + dialogs.join(' | '));
  check(dialogs.join('\n').includes('دفعات مربوطة'), 'D3 edit consolidation not named in preview');
  const linked = (d.payments || []).filter((p) => p.stockReceiptId === 's1');
  check(linked.length === 1 && Math.abs(linked[0].amount - 400) < 0.005,
    `D3 edit linked payments ${JSON.stringify(linked)} != one row of 400`);
  eq(L.getRepresentativeBalance('r1', d).balance, 600, 'D3 edit delegate balance (no double count)');
  m.ctx().setDialogSeam(null);
}

// ── D4: مثال الشيت — هامش إجمالي 67% وصافي 500 ونسبته منفصلة ───────────
{
  const invoices = [{ id: 'i1', number: 'INV-1', customerId: 'c1', total: 1500, discount: 0,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100 }] }];
  const returns = [{ id: 'rt1', invoiceId: 'i1', customerId: 'c1', total: 600, discount: 0, totalCost: 200,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100 }] }];
  const ps = L.getProfitSummary(invoices, returns, [], 100);
  eq(ps.knownNetSales, 900, 'D4 known net sales');
  eq(ps.knownNetProfit, 500, 'D4 net profit after expenses');
  const cards = L.profitCards({
    sales: ps.sales, cost: ps.cost, knownSales: ps.knownNetSales,
    knownNetProfit: ps.knownNetProfit, knownGrossProfit: ps.knownNetProfit + ps.expenses,
    expenses: ps.expenses, unknownCostLines: ps.unknownCostLines, unknownCostSales: ps.unknownCostSales
  });
  check(cards.ratio.value === '67%', `D4 gross margin ${cards.ratio.value} != 67%`);
  check(cards.ratio.label.includes('الإجمالي') && cards.ratio.label.includes('قبل المصروفات'),
    'D4 ratio label does not name gross/before-expenses: ' + cards.ratio.label);
  check(cards.ratio.note.includes('بعد المصروفات') && cards.ratio.note.includes('56%'),
    'D4 net ratio not named separately: ' + cards.ratio.note);
  check(src('src/pages/Profits.tsx').includes('knownGrossProfit'), 'D4 Profits page does not pass gross profit');
}

// ── D6: مقاسة/تقديرية منفصلتان بيعًا ومرتجعات ────────────────────────────
{
  const invoices = [{ id: 'i1', number: 'INV-1', customerId: 'c1', total: 900, discount: 0, items: [
    { productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100,
      consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 2, unitCost: 100, receiptId: 's1', date: '2026-12-10', seq: 1 }] },
    { productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 300, total: 300, costAtSale: 150, costEstimated: true }
  ] }];
  const returns = [{ id: 'rt1', invoiceId: '', customerId: 'c1', total: 300, discount: 0, totalCost: 150, items: [
    { productId: 'p2', productName: 'سماد', quantity: 1, unitPrice: 300, total: 300, costAtSale: 150,
      returnCostParts: [{ quantity: 1, unitCost: 150, estimated: true }] }
  ] }];
  const ps = L.getProfitSummary(invoices, returns, [], 0);
  eq(ps.cost, 350, 'D6 sales cost total');
  eq(ps.measuredCost, 200, 'D6 measured sales cost');
  eq(ps.estimatedCostSalesValue, 150, 'D6 estimated sales cost');
  eq(ps.returnsCost, 150, 'D6 returns cost total');
  eq(ps.measuredReturnsCost, 0, 'D6 measured returns cost');
  eq(ps.estimatedCostReturnsValue, 150, 'D6 estimated returns cost');
  const profitsSrc = src('src/pages/Profits.tsx');
  check(profitsSrc.includes('measuredCost') && profitsSrc.includes('measuredReturnsCost'),
    'D6 Profits cards do not show measured split');
}

// ── D7: وسوم الجداول الناقصة تعدّها اللوحة ───────────────────────────────
{
  const marks = L.allMoneyMarks({
    representatives: [{ id: 'r1', openingBalance: 'كلام' }],
    expenses: [{ id: 'e1', amount: 'كلام' }],
    stockReceipts: [{ id: 's1', totalValue: 'كلام', items: [] }],
    representativeReturns: [{ id: 'rr1', totalValue: 'كلام', items: [] }],
    collections: [{ id: 'k1', amount: 'كلام' }]
  });
  const tables = marks.map((m) => m.table).sort();
  check(JSON.stringify(tables) === JSON.stringify(['collections', 'expenses', 'representativeReturns', 'representatives', 'stockReceipts']),
    'D7 marked tables: ' + tables.join(','));
  const fields = marks.flatMap((m) => m.fields.map((f) => m.table + '.' + f.field)).sort();
  check(fields.includes('representatives.openingBalance') && fields.includes('expenses.amount')
    && fields.includes('stockReceipts.totalValue') && fields.includes('representativeReturns.totalValue'),
    'D7 marked fields: ' + fields.join(','));
}

// ── D8: إجمالي/خصم مرتجع مرسل مختلف يُرفض بالاسم، والمزامنة تمرّ ─────────
{
  const seedReturn = (invoice) => emptyData({
    customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
    products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 5, createdAt: OLD, updatedAt: OLD }],
    inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 's0', date: '2026-12-01', seq: 1, createdAt: OLD }],
    invoices: [invoice]
  });
  const plainInvoice = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-10', subtotal: 1500, discount: 0, total: 1500, notes: '', createdAt: OLD, updatedAt: OLD,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100 }] };
  const m = await mount({ tag: 'g1753-d8', initialData: seedReturn(plainInvoice) });
  const dialogs = [];
  m.ctx().setDialogSeam({ confirm: (x) => { dialogs.push(String(x)); return true; }, alert: (x) => dialogs.push('ALERT:' + x) });
  const ok = await m.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: '',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 }],
    total: 90, discount: 10, refundAmount: 0, notes: '', date: '2026-12-20' });
  await m.settle(40);
  check(ok === false, 'D8 manual-discount return was saved');
  check(dialogs.join('\n').includes('لا يطابق المحسوب'), 'D8 rejection unnamed: ' + dialogs.join(' | '));
  check((m.saved().returns || []).length === 0, 'D8 rejected return still written');
  eq(L.getCustomerBalance(m.saved().customers[0], m.saved()), 1500, 'D8 balance unchanged after rejection');
  m.ctx().setDialogSeam(null);

  // اتفاقية المزامنة: الإجمالي الخام مرسل وخصم المصدر يصل للصافي
  const discountedInvoice = { ...plainInvoice, discount: 300, total: 1200,
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100, discountSharePi: 30000 }] };
  const m2 = await mount({ tag: 'g1753-d8sync', initialData: seedReturn(discountedInvoice) });
  const dialogs2 = [];
  m2.ctx().setDialogSeam({ confirm: (x) => { dialogs2.push(String(x)); return true; }, alert: (x) => dialogs2.push('ALERT:' + x) });
  const ok2 = await m2.ctx().addReturn({ customerId: 'c1', customerName: 'عميل', invoiceId: '',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 300, total: 300 }],
    total: 300, refundAmount: 0, notes: '', date: '2026-12-20' });
  await m2.settle(40);
  check(ok2 === true, 'D8 sync-gross return rejected: ' + dialogs2.join(' | '));
  const savedRet = (m2.saved().returns || [])[0];
  check(!!savedRet, 'D8 sync return not saved');
  if (savedRet) { eq(savedRet.total, 240, 'D8 sync net total'); eq(savedRet.discount, 60, 'D8 sync discount stamp'); }
  m2.ctx().setDialogSeam(null);
}

// ── بناء: .gitattributes + ختم CRLF=LF + سجل M33 ──────────────────────────
{
  const attrs = fs.existsSync(path.join(process.cwd(), '.gitattributes')) ? src('.gitattributes') : '';
  check(attrs.length > 0, '.gitattributes missing from repo root — upload the hidden file at path .gitattributes');
  check(/\* text=auto eol=lf/.test(attrs), '.gitattributes does not pin LF');
  check(/\*\.cmd text eol=crlf/.test(attrs), '.gitattributes does not keep cmd CRLF');
  check(/\*\.png binary/.test(attrs) && /\*\.dll binary/.test(attrs), '.gitattributes binaries unmarked');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-stamp-'));
  try {
    fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'scripts/build-stamp.cjs'), path.join(tmp, 'scripts/build-stamp.cjs'));
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '1.7.53' }));
    for (const dir of ['src', 'electron', 'tests']) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    const hashOf = () => execFileSync(process.execPath,
      ['-e', `console.log(require(${JSON.stringify(path.join(tmp, 'scripts/build-stamp.cjs'))}).srcHash())`],
      { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(tmp, 'src/a.ts'), 'line1\nline2\n');
    const lfHash = hashOf();
    fs.writeFileSync(path.join(tmp, 'src/a.ts'), 'line1\r\nline2\r\n');
    check(hashOf() === lfHash, 'CRLF checkout changes build stamp identity');
    fs.writeFileSync(path.join(tmp, 'src/a.ts'), 'line1\nline3\n');
    check(hashOf() !== lfHash, 'stamp does not change with real content change');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const log = JSON.parse(src('release-versions.json'));
  const e52 = log.delivered.find((r) => r.version === '1.7.52');
  check(!!e52 && /^[0-9a-f]{64}$/.test(e52.sha256) && Number(e52.bytes) > 0,
    'M33 1.7.52 entry still pending/unknown: ' + JSON.stringify(e52));
  const pkg = JSON.parse(src('package.json'));
  const current = log.delivered.find((r) => r.version === pkg.version);
  check(!!current && current.status === 'pending-packaging'
    && String(current.sha256).startsWith('unknown-pending-packaging'),
    'M33 current entry not explicit pending-packaging: ' + JSON.stringify(current));
}

if (fail.length) { console.error('FAIL guard-1753: ' + fail.join(' · ')); process.exit(1); }
console.log('PASS guard-1753: D1-D8 + M33 + CRLF stamp');
process.exit(0);
