import assert from 'node:assert/strict';
/**
 * D-01 (مقاس ١٤ ديسمبر) — حارس واحد لكل الحقول: احفظ ⇒ اقفل ⇒ افتح ⇒ كل قيمة رجعت زي ما هي.
 *
 * الخلفية: `printedAt` كان بيتكتب في الواجهة ومكانش في جدول `invoices` ولا في INSERT/SELECT،
 * فكل إعادة تشغيل بتمسحه. نفس الصنف ممكن يتكرر مع أي حقل جديد. الحارس ده بيحفظ صفاً في كل جدول
 * وكل حقل فيه قيمة مميّزة، وبعد إعادة التحميل بيقارن **كل** حقل — وأي حقل ضايع بيتسمّى بالاسم.
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const D = '2026-12-13', T = '2026-12-13T09:15:00.000Z';
const data = {
  customers: [{ id: 'c1', name: 'عميل أ', phone: '01000000001', address: 'شارع ١', region: 'القاهرة', notes: 'ملاحظة عميل', status: 'active', representativeId: 'r1', openingBalance: 123.45, createdAt: D, updatedAt: D }],
  representatives: [{ id: 'r1', name: 'مندوب أ', phone: '01000000002', company: 'شركة أ', region: 'الجيزة', notes: 'ملاحظة مندوب', createdAt: D, updatedAt: D }],
  products: [{ id: 'p1', name: 'صنف أ', tradeName: 'تجاري أ', activeIngredient: 'مادة أ', concentration: '5%', company: 'شركة ب', unit: 'كيس', purchasePrice: 60.5, salePrice: 100.25, minStock: 2, currentStock: 7, category: 'insecticide', notes: 'ملاحظة صنف', createdAt: D, updatedAt: D }],
  invoices: [{ id: 'inv1', number: 'INV-1001', customerId: 'c1', customerName: 'عميل أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 100.25, total: 200.5, costAtSale: 60.5, costEstimated: false, costUnknown: false }], subtotal: 200.5, discount: 0.5, total: 200, notes: 'ملاحظة فاتورة', date: D, createdAt: D, updatedAt: T, printedAt: T }],
  collections: [{ id: 'col1', customerId: 'c1', customerName: 'عميل أ', amount: 50.75, invoiceId: 'inv1', date: D, notes: 'ملاحظة تحصيل', createdAt: D }],
  returns: [{ id: 'ret1', invoiceId: 'inv1', customerId: 'c1', customerName: 'عميل أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 100.25, total: 100.25, costAtSale: 60.5 }], total: 100.25, totalCost: 60.5, refundAmount: 40, costUnknown: false, date: D, notes: 'ملاحظة مرتجع\n[ملغي 13/12/2026] العميل غيّر رأيه\n[كاش لم يُرَد: 40.00]', createdAt: D }],
  stockReceipts: [{ id: 'rc1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 10, unitCost: 60.5, total: 605, previousPurchasePrice: 55 }], totalValue: 605, paidAmount: 200.5, date: D, notes: 'ملاحظة استلام', createdAt: D }],
  representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب أ', items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unitPrice: 60.5, total: 121 }], totalValue: 121, paidAmount: 21, date: D, notes: 'ملاحظة مرتجع مندوب', createdAt: D }],
  payments: [{ id: 'pay1', representativeId: 'r1', representativeName: 'مندوب أ', amount: 300.25, stockReceiptId: 'rc1', date: D, notes: 'سداد مع فاتورة استلام 1001', createdAt: D }],
  inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 7, unitCost: 60.5, receiptId: 'rc1', date: D }],
  stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '01000000000', address: 'عنوان', currency: 'ج.م', profitPassword: '', invoicePaperSize: 'A5' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  trialStart: D
};
const saveRes = db.saveAllData(data);
console.log(`  حفظ: success=${saveRes.success}${saveRes.success ? '' : ' — ' + JSON.stringify(saveRes.error || saveRes.refusals)}`);
const back = db.loadAllData();
// `costUnknown` استثناء مسمّى: العمود nullable و«NULL = معروفة» اصطلاح موثّق في المخطط،
// فالصفر بيرجع `undefined` — نفس المعنى. اللي بيهم إن `true` (مجهولة) بيفضل `true`، وده
// بيتقاس تحت بنص صريح.
const SKIP = new Set(['items', 'dataDamaged', 'costUnknown']);
const compare = (table, savedRows) => {
  const gotRows = back[table] || [];
  const missing = [], differ = [];
  for (const row of savedRows) {
    const got = gotRows.find(g => String(g.id) === String(row.id));
    if (!got) { missing.push(`${row.id} (الصف كله)`); continue; }
    for (const [k, v] of Object.entries(row)) {
      if (SKIP.has(k)) continue;
      const gv = got[k];
      const same = (v === undefined && (gv === undefined || gv === null || gv === ''))
        || JSON.stringify(gv) === JSON.stringify(v)
        || (typeof v === 'number' && Number(gv) === v);
      if (!same) differ.push(`${table}.${k}: محفوظ ${JSON.stringify(v)} · مقروء ${JSON.stringify(gv)}`);
    }
  }
  return { missing, differ };
};
let pass = 0, fail = 0;
const tables = ['customers', 'representatives', 'products', 'invoices', 'collections', 'returns', 'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers'];
for (const t of tables) {
  const { missing, differ } = compare(t, data[t]);
  const ok = missing.length === 0 && differ.length === 0;
  globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${t}: ${data[t].length} صف · ${ok ? 'كل الحقول رجعت' : [...missing, ...differ].join(' | ')}`);
}
// حقل بعينه: ختم الطبع + وسم الإلغاء + الكاش اللي ما اتردّش (بيتحفظوا في notes/printedAt)
const inv = (back.invoices || [])[0] || {};
const ret = (back.returns || [])[0] || {};
const printedOk = inv.printedAt === T;
const cancelOk = String(ret.notes || '').includes('[ملغي 13/12/2026]') && String(ret.notes || '').includes('[كاش لم يُرَد: 40.00]');
globalThis.__agriCheck?.(printedOk ? 1 : 0, printedOk ? 0 : 1); printedOk ? pass++ : fail++;
console.log(`  ${printedOk ? '✓' : '✗'} invoices.printedAt رجع ${JSON.stringify(inv.printedAt)}`);
globalThis.__agriCheck?.(cancelOk ? 1 : 0, cancelOk ? 0 : 1); cancelOk ? pass++ : fail++;
console.log(`  ${cancelOk ? '✓' : '✗'} وسم الإلغاء + الكاش غير المردود رجعوا في notes`);
// اتجاه المجهول: مرتجع بتكلفة مجهولة لازم يرجع `true` (مش صفر ولا undefined)
db.saveAllData({ ...data, returns: [{ ...data.returns[0], id: 'ret2', costUnknown: true, notes: 'مرتجع مجهول' }] });
const ret2 = (db.loadAllData().returns || []).find(r => r.id === 'ret2') || {};
const unknownOk = ret2.costUnknown === true;
globalThis.__agriCheck?.(unknownOk ? 1 : 0, unknownOk ? 0 : 1); unknownOk ? pass++ : fail++;
console.log(`  ${unknownOk ? '✓' : '✗'} مرتجع بتكلفة مجهولة رجع costUnknown=${JSON.stringify(ret2.costUnknown)} (لازم true)`);
const paper = (back.settings || {}).invoicePaperSize;
const paperOk = paper === 'A5';
globalThis.__agriCheck?.(paperOk ? 1 : 0, paperOk ? 0 : 1); paperOk ? pass++ : fail++;
console.log(`  ${paperOk ? '✓' : '✗'} PC-073: settings.invoicePaperSize رجع ${JSON.stringify(paper)} (لازم A5)`);
assert.equal(fail, 0, 'في فحوصات فاشلة في الحارس ده');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
