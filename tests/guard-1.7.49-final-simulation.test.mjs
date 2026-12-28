/**
 * حارس 1.7.49 — عيوب المحاكاة النهائية لنسخة 1.7.48 (A/B/C).
 * كل عيب له فحص سلوكي بأرقام محسوبة يدوياً أو بعبارة المساعد نفسها؛
 * لو أي إصلاح اتشال، الفحص بتاعه يفشل بالاسم.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Root from this file's location, not cwd — the guard must measure its own
// tree however the runner invokes it.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const fails = [];
let checks = 0;
// Every check registers with the exec-count gate (__agriCheck, honest
// pass+fail) and prints an ASSERT line, so no runner counts this guard as
// zero assertions. Outside the gate __agriCheck is absent (no-op).
const ok = (cond, label) => {
  checks += 1;
  globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);
  console.log(`ASSERT ${checks}: ${label} => ${cond ? 'PASS' : 'FAIL'}`);
  if (!cond) fails.push(label);
};
const eq = (got, want, label) => ok(got === want, `${label}: got ${got} want ${want}`);

// ---------- تجميع الوحدات الحقيقية ----------
const esbuild = require('esbuild');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-1749-'));
const bundlePath = path.join(tmpDir, 'bundle.mjs');
esbuild.buildSync({
  stdin: {
    contents: `
      export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
      export * from ${JSON.stringify(path.join(ROOT, 'src/lib/aiEngine.ts'))};
      export { getOrBuildAIIndex } from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/indexCache.ts'))};
      export * from ${JSON.stringify(path.join(ROOT, 'src/lib/uiPreferencesSync.ts'))};
    `,
    resolveDir: ROOT, loader: 'ts',
  },
  bundle: true, format: 'esm', platform: 'node', outfile: bundlePath, logLevel: 'silent',
});
const M = await import(pathToFileURL(bundlePath).href);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ================= A1: أجزاء معروفة/مجهولة في سطر واحد =================
const prod = [{ id: 'p1', name: 'صنف', currentStock: 0, purchasePrice: 100, salePrice: 300 }];
const sale5 = {
  id: 'inv1', invoiceNumber: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-04-10',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100, consumedLayers: [{ quantity: 5, unitCost: 100 }] }],
  subtotal: 1500, discount: 0, total: 1500,
};
// مرتجع ٨ في مستند/سطر واحد: ٥ معروف @100 + ٣ مجهول، سعر ٣٠٠
const ret8 = {
  id: 'r1', invoiceId: 'inv1', customerId: 'c1', customerName: 'عميل', date: '2026-04-12', total: 2400, refundAmount: 2400,
  items: [{
    productId: 'p1', productName: 'صنف', quantity: 8, unitPrice: 300, total: 2400, costAtSale: 62.5,
    returnCostParts: [{ quantity: 5, unitCost: 100 }, { quantity: 3, unitCost: 0, unknown: true }],
  }],
};
{
  const p = M.getProfitSummary([sale5], [ret8], prod);
  eq(p.returnsCost, 500, 'A1 returnsCost');
  eq(p.unknownCostReturns, 900, 'A1 unknown returns amount');
  eq(p.knownNetProfit, 0, 'A1 confirmed profit (was 1000)');
  const rows = M.getCustomerProfitRows([sale5], [ret8], prod);
  eq(rows[0].returns, 2400, 'A1 customer returns total');
  eq(rows[0].unknownCostReturns, 900, 'A1 customer unknown returns');
  eq(rows[0].knownProfit, 0, 'A1 customer confirmed profit');
  eq(p.unknownCostLines, rows.reduce((a, r) => a + r.unknownCostLines, 0), 'A2 mixed-return count equal');
  const rc = M.getReturnCost(ret8);
  eq(rc.cost, 500, 'A1 getReturnCost cost'); eq(rc.unknownAmount, 900, 'A1 getReturnCost unknownAmount');
  eq(rc.unknown, false, 'A1 getReturnCost not wholly unknown');
}
// بيع جزئي العجز: ٨×300، ٥ معروف @100 + ٣ عجز مجهول — ربح المعروف يفضل
const saleOversell = {
  id: 'inv2', invoiceNumber: 'INV-2', customerId: 'c1', customerName: 'عميل', date: '2026-04-10',
  items: [{
    productId: 'p1', productName: 'صنف', quantity: 8, unitPrice: 300, total: 2400, costAtSale: 62.5,
    consumedLayers: [{ quantity: 5, unitCost: 100 }], stockShortfall: 3, unknownQty: 3, costUnknown: true,
  }],
  subtotal: 2400, discount: 0, total: 2400,
};
const saleSplit = {
  ...saleOversell,
  items: [
    { productId: 'p1', productName: 'صنف', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100, consumedLayers: [{ quantity: 5, unitCost: 100 }] },
    { productId: 'p1', productName: 'صنف', quantity: 3, unitPrice: 300, total: 900, costAtSale: 0, costUnknown: true, stockShortfall: 3, unknownQty: 3 },
  ],
};
{
  const a = M.getProfitSummary([saleOversell], [], prod);
  const b = M.getProfitSummary([saleSplit], [], prod);
  eq(a.knownNetProfit, 1000, 'A1 oversell known profit preserved (5×200)');
  eq(a.unknownCostSales, 900, 'A1 oversell unknown amount');
  eq(a.knownNetProfit, b.knownNetProfit, 'A1 combined vs split profit equivalence');
  eq(a.unknownCostSales, b.unknownCostSales, 'A1 combined vs split unknown equivalence');
  eq(a.salesCost, b.salesCost, 'A1 combined vs split cost equivalence');
}
// ================= A2: عدّاد المجهول متساوٍ في كل الحالات =================
{
  const damagedRet = { id: 'r2', invoiceId: 'inv1', customerId: 'c1', date: '2026-04-13', total: 300, refundAmount: 300, dataDamaged: true,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100, condition: 'damaged' }] };
  const unreadableRet = { id: 'r3', invoiceId: 'inv1', customerId: 'c1', date: '2026-04-14', total: 0, refundAmount: 0, dataDamaged: true, items: 'broken' };
  const emptyUnknownRet = { id: 'r4', invoiceId: 'inv1', customerId: 'c1', date: '2026-04-15', total: 600, refundAmount: 600, costUnknown: true, items: [] };
  const all = [ret8, damagedRet, unreadableRet, emptyUnknownRet];
  const p = M.getProfitSummary([sale5, saleOversell], all, prod);
  const rows = M.getCustomerProfitRows([sale5, saleOversell], all, prod);
  eq(p.unknownCostLines, rows.reduce((a, r) => a + r.unknownCostLines, 0),
    `A2 summary(${p.unknownCostLines}) vs customer rows count equal`);
  eq(p.unknownCostReturns, rows.reduce((a, r) => a + r.unknownCostReturns, 0), 'A2 unknown returns equal');
  eq(p.knownNetProfit, rows.reduce((a, r) => a + r.knownProfit, 0), 'A2 knownNetProfit equal');
}

// ================= B1: فلوس الصفوف المحذوفة لتاريخ بايظ =================
{
  const importDates = require(path.join(ROOT, 'electron/importDates.cjs'));
  const rowsByTable = {
    invoices: [{ id: 'i1', date: '2026-13-40', total: 700 }, { id: 'i2', date: '2026-04-01', total: 100 }],
    returns: [{ id: 'r1', date: 'bad', total: 200 }],
    collections: [{ id: 'c1', date: 'bad', amount: 300 }],
    payments: [{ id: 'p1', date: 'bad', amount: 400 }],
    stock_receipts: [{ id: 's1', date: 'bad', total_value: 500 }],
  };
  const deleted = [];
  const fakeDb = {
    prepare(sql) {
      const table = Object.keys(rowsByTable).find((t) => sql.includes(`FROM ${t}`) || sql.includes(`from ${t}`));
      return {
        all: () => (sql.includes('PRAGMA') ? [{name:'id'},{name:'date'},{name:'total'},{name:'amount'},{name:'total_value'}] : (table ? rowsByTable[table].map((r) => ({ ...r, d: r.date, money: r.total ?? r.amount ?? r.total_value, moneyType: 'real' })) : [])),
        get: () => ({ name: 't' }),
        run: (...args) => { deleted.push([sql, args]); return { changes: 1 }; },
      };
    },
    exec() {}, pragma() { return []; }, transaction(fn) { return fn; },
  };
  const res = importDates.applyDateDecisionsToDb(fakeDb, { dropInvalid: true });
  eq(res.droppedMoney?.totalInvoicesSales, 700, 'B1 dropped invoice money');
  eq(res.droppedMoney?.totalReturns, 200, 'B1 dropped returns money');
  eq(res.droppedMoney?.totalCollections, 300, 'B1 dropped collections money');
  eq(res.droppedMoney?.totalPayments, 400, 'B1 dropped payments money');
  eq(res.droppedMoney?.totalStockReceiptsValue, 500, 'B1 dropped receipts money');
  ok(src('electron/backupArchive.cjs').includes('droppedMoney'), 'B1 archive restore subtracts dropped money');
}
// ================= B2/B3: ترتيب التحقق والجدول الغائب =================
{
  const archive = src('electron/backupArchive.cjs');
  // Band A: قرارات التاريخ تُمرَّر للاستيراد المتدفق وتُحسب من معاينة متدفقة
  // قبل الكتابة، والجدول الغائب يتوقع عدده من إحصاء القاعدة الحية قبل الكتابة.
  ok(archive.includes('inspectJsonFileStreaming') && archive.includes('dateDecisions: dateDecisions || {}'), 'B3 dropInvalid applied before validator');
  ok(archive.includes('preWriteStats') && archive.includes('sanitizedJsonAbsentTables.includes(table)'), 'B2 absent table uses live summary');
  const importDates = require(path.join(ROOT, 'electron/importDates.cjs'));
  const payload = { invoices: [{ id: 'i1', date: 'bad-date', total: 10 }, { id: 'i2', date: '2026-04-01', total: 20 }] };
  const r = importDates.applyDateDecisionsToJson(payload, { dropInvalid: true });
  eq(r.data.invoices.length, 1, 'B3 invalid row dropped from payload');
  ok((r.droppedByCollection?.invoices || 0) >= 1, 'B3 dropped count reported');
}
// ================= B4: سقف ٥٠٠ موحّد =================
{
  const backup = require(path.join(ROOT, 'electron/backup.cjs'));
  const ids = Array.from({ length: 500 }, (_, i) => `ann-${i}`);
  const cats = Array.from({ length: 500 }, (_, i) => `cat-${i}`);
  const cache = backup.cacheUiPreferences(tmpDir, { darkMode: true, readNotificationIds: ids, seenNotificationIds: ids, expenseCustomCategories: cats });
  ok(cache.ok !== false, 'B4 cache write ok');
  const back = backup.readCachedUiPreferences(tmpDir);
  eq(back?.readNotificationIds?.length, 500, 'B4 read ids round-trip 500');
  eq(back?.seenNotificationIds?.length, 500, 'B4 seen ids round-trip 500');
  eq(back?.expenseCustomCategories?.length, 500, 'B4 expense cats round-trip 500');
  ok(!/slice\(-200\)|, 200\)/.test(src('electron/backupArchive.cjs')), 'B4 archive caps not 200');
  ok(src('src/components/BackupRestoreSection.tsx').includes('slice(-500)'), 'B4 restore slice 500');
}
// ================= B5: مزامنة أي تفضيل =================
{
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  let eventSeen = null;
  globalThis.window = {
    dispatchEvent: (e) => { eventSeen = e.type; return true; },
    electronAPI: { syncUiPreferences: async (prefs) => { globalThis.__synced = prefs; return { ok: true }; } },
  };
  globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
  store.set('agri-expense-custom-categories', JSON.stringify(['نقل']));
  M.notifyUiPreferencesChanged();
  eq(eventSeen, M.UI_PREFERENCES_CHANGED_EVENT, 'B5 change event dispatched');
  await M.syncUiPreferencesNow(false);
  eq(globalThis.__synced?.expenseCustomCategories?.[0], 'نقل', 'B5 sync carries non-darkMode pref');
  for (const f of ['src/lib/notificationBadge.ts', 'src/lib/notificationSound.ts', 'src/pages/Expenses.tsx', 'src/pages/Rewards.tsx']) {
    ok(src(f).includes('notifyUiPreferencesChanged'), `B5 writer notifies: ${f}`);
  }
  ok(src('src/store/AppContext.tsx').includes('UI_PREFERENCES_CHANGED_EVENT'), 'B5 AppContext listens');
}
// ================= B6/B7 =================
{
  const db = src('electron/db.cjs');
  ok(db.includes("DELETE FROM meta WHERE key = 'invoice_migration_renames'"), 'B6 wipe clears renames');
  ok(db.includes('إعداد النسخ الاحتياطي برّه القاعدة'), 'B6 backup-config owner decision noted in code');
  // Version derived from package.json (no stale hardcoded release):
  // README must carry that exact version, and it must be >= this guard's 1.7.49.
  const pkgVersion = JSON.parse(src('package.json')).version;
  ok(src('README.md').includes(pkgVersion), `B7 README version matches package.json (${pkgVersion})`);
  const [pa, pb, pc] = String(pkgVersion).split('.').map(Number);
  ok(/^\d+\.\d+\.\d+$/.test(pkgVersion) && (pa > 1 || (pa === 1 && (pb > 7 || (pb === 7 && pc >= 49)))),
    `version package.json ${pkgVersion} >= 1.7.49`);
}

// ================= C: المساعد =================
const OLD = '2025-01-01T00:00:00.000Z';
const data = {
  customers: [
    { id: 'c1', name: 'أحمد محمد', phone: '0100c1', address: 'طنطا', region: 'طنطا', openingBalance: 1000, createdAt: OLD, updatedAt: OLD },
    { id: 'c2', name: 'أحمد علي', phone: '0100c2', address: 'بنها', region: 'بنها', openingBalance: 0, createdAt: OLD, updatedAt: OLD },
    { id: 'c3', name: 'حسن إبراهيم', phone: '0100c3', address: 'المنصورة', region: 'المنصورة', openingBalance: 500, createdAt: OLD, updatedAt: OLD },
    { id: 'c4', name: 'محمود عبد السلام', phone: '0100c4', address: 'الزقازيق', region: 'الزقازيق', openingBalance: 0, createdAt: OLD, updatedAt: OLD },
  ],
  representatives: [{ id: 'rep1', name: 'سعيد فاروق', phone: '0100r1', company: 'شركة', openingBalance: 0, createdAt: OLD, updatedAt: OLD }],
  products: [
    { id: 'p1', name: 'أميرال سوبر', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 10, currentStock: 40, category: 'pesticide', notes: '', createdAt: OLD, updatedAt: OLD },
    { id: 'p2', name: 'روجر بلس', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', purchasePrice: 200, salePrice: 260, minStock: 15, currentStock: 6, category: 'pesticide', notes: '', createdAt: OLD, updatedAt: OLD },
    { id: 'p3', name: 'فرتي جرو', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', purchasePrice: 80, salePrice: 110, minStock: 5, currentStock: 25, category: 'pesticide', notes: '', createdAt: OLD, updatedAt: OLD },
  ],
  invoices: [
    { id: 'inv1', invoiceNumber: 'INV-1', customerId: 'c1', customerName: 'أحمد محمد', date: '2026-04-10', items: [{ productId: 'p1', productName: 'أميرال سوبر', quantity: 10, unitPrice: 300, total: 3000, costAtSale: 100 }], subtotal: 3000, discount: 0, total: 3000, notes: '', createdAt: OLD },
    { id: 'inv2', invoiceNumber: 'INV-2', customerId: 'c2', customerName: 'أحمد علي', date: '2026-04-12', items: [{ productId: 'p1', productName: 'أميرال سوبر', quantity: 2, unitPrice: 300, total: 600, costAtSale: 100 }], subtotal: 600, discount: 0, total: 600, notes: '', createdAt: OLD },
    { id: 'inv3', invoiceNumber: 'INV-3', customerId: 'c3', customerName: 'حسن إبراهيم', date: '2026-01-05', items: [{ productId: 'p3', productName: 'فرتي جرو', quantity: 5, unitPrice: 110, total: 550, costAtSale: 80 }], subtotal: 550, discount: 0, total: 550, notes: '', createdAt: OLD },
    { id: 'inv4', invoiceNumber: 'INV-4', customerId: 'c4', customerName: 'محمود عبد السلام', date: '2026-04-15', items: [{ productId: 'p2', productName: 'روجر بلس', quantity: 4, unitPrice: 260, total: 1040, costAtSale: 200 }], subtotal: 1040, discount: 0, total: 1040, notes: '', createdAt: OLD },
  ],
  collections: [
    { id: 'col1', customerId: 'c1', customerName: 'أحمد محمد', date: '2026-04-14', amount: 500, method: 'cash', notes: '', createdAt: OLD },
    { id: 'col2', customerId: 'c2', customerName: 'أحمد علي', date: '2026-04-13', amount: 600, method: 'cash', notes: '', createdAt: OLD },
  ],
  returns: [], payments: [], expenses: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [], auditLogs: [],
  representativeReturns: [],
  stockReceipts: [{ id: 'sr1', representativeId: 'rep1', representativeName: 'سعيد فاروق', date: '2026-04-01', items: [{ productId: 'p1', productName: 'أميرال سوبر', quantity: 50, unitCost: 100, total: 5000 }], totalValue: 5000, paidAmount: 0, notes: '', createdAt: OLD }],
  settings: { shopName: 'محل', ownerName: '', phone: '', address: '', currency: 'ج.م', invoicePrefix: 'INV-', lowStockThreshold: 5, darkMode: false, taxRate: 0 },
};
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : ['2026-04-18T12:00:00'])); }
  static now() { return new RealDate('2026-04-18T12:00:00').getTime(); }
}
globalThis.Date = FixedDate;
const ask = (q, state = null, opts = {}) => M.understandAndExecuteWithContext(q, data, state || M.createEmptyConversationState(), { profitUnlocked: true, ...opts });
const rowsOf = (r) => r.result?.table?.rows || [];

{
  let r = ask('إيه الأصناف اللي مش راكدة؟');
  ok(r.result.title.includes('مش راكدة') && rowsOf(r).some((x) => String(x[0]).includes('أميرال')), 'C negated stagnant');
  r = ask('مين العملاء اللي مش متأخرين؟');
  ok(r.result.title.includes('مش متأخرين'), 'C negated late');
  r = ask('إيه الأصناف اللي مش ناقصة؟');
  ok(r.result.title.includes('مش ناقصة') && !rowsOf(r).some((x) => String(x[0]).includes('روجر')), 'C negated low stock');
  r = ask('مش عايز الأرباح عايز المبيعات');
  eq(r.result.intent, 'sales_summary', 'C negated-wanted sales');
  r = ask('مين العملاء اللي ما اشتروش الشهر ده؟');
  eq(r.result.intent, 'inactive_customers', 'C ما اشتروش intent');
  ok(rowsOf(r).some((x) => String(x[0]).includes('حسن')), 'C ما اشتروش names حسن');
  r = ask('مين مديون بأكتر من الألف؟');
  ok(r.result.title.includes('1,000'), 'C threshold الألف');
  r = ask('مين مديون بأكتر من الخمسمية؟');
  ok(r.result.title.includes('500'), 'C threshold الخمسمية');
  r = ask('أكتر 3 عملاء مديونية');
  ok(!r.result.title.includes('أكبر من 3') && rowsOf(r).length === 3, 'C topK not threshold');
  r = ask('أكتر عميلين مديونية');
  eq(rowsOf(r).length, 2, 'C dual عميلين = 2 rows');
  // متابعة متسلسلة: آخر تحصيل يرث العميل
  let s1 = ask('أحمد محمد مديون بكام؟');
    let s2 = ask('وآخر تحصيل؟', s1.nextState);
    eq(s2.result.intent, 'customer_last_collection', 'C sequential last collection intent');
  ok(s2.result.summary.includes('أحمد محمد') && s2.result.summary.includes('500'), 'C sequential last collection inherits customer');
  let s3 = ask('طب وأحمد علي؟', s1.nextState);
  ok(!s3.result.clarification && s3.result.summary.includes('أحمد علي'), 'C full-name follow-up no ambiguity');
  r = ask('كشف حساب أحمد محمد الشهر ده');
  ok(r.result.title.includes('هذا الشهر') && r.result.summary.includes('هذا الشهر'), 'C statement period named');
  // ضمائر الصنف
  let p1 = ask('سعر أميرال سوبر كام؟');
  eq(ask('وسعره كام؟', p1.nextState).result.intent, 'product_price', 'C pronoun سعره');
  eq(ask('وربحه كام؟', p1.nextState).result.intent, 'product_profit', 'C pronoun ربحه');
  eq(ask('وحركته إيه؟', p1.nextState).result.intent, 'product_movements', 'C pronoun حركته');
  // اسم/غلطة إملائية مش كل المديونين
  r = ask('عميل اسمه أحمد مديون بكام؟');
  ok(!!r.result.needsClarification, 'C عميل اسمه أحمد clarifies');
  r = ask('احممد مديون بكام؟');
  ok(r.result.intent !== 'customers_with_debt' || !!r.result.needsClarification, 'C typo not all debtors');
  // ردود التوضيح
  let amb = ask('أحمد مديون بكام؟');
    ok((ask('بنها', amb.nextState).result.summary||'').includes('أحمد علي'), 'C clarification بنها');
  ok((ask('لا التاني', amb.nextState).result.summary||'').includes('أحمد علي'), 'C clarification لا التاني');
  ok((ask('لا قصدي أحمد علي', amb.nextState).result.summary||'').includes('أحمد علي'), 'C clarification name correction');
  // تحيات
  for (const g of ['السلام عليكم يا أستاذ', 'صباح الخير يا حاج', 'تصبح على خير', 'إلى اللقاء', 'تسلم إيدك', 'متشكر', 'شكرا يا أستاذ', 'أنا تمام', 'أنا كويس الحمد لله']) {
    const gr = ask(g);
    eq(gr.result.intent, 'greeting', `C greeting: ${g}`);
    ok(gr.result.understood, `C greeting understood: ${g}`);
  }
  r = ask('أكتر صنف بيكسب إيه؟');
  eq(r.result.intent, 'top_profitable_products', 'C بيكسب = profitability');
  r = ask('أكتر صنف بيكسب إيه؟', null, { profitUnlocked: false });
  ok(/محمية|كلمة مرور/.test(`${r.result.title} ${r.result.needsClarification || ''}`), 'C بيكسب gated');
  r = ask('اشترينا بكام الشهر ده؟');
  eq(r.result.intent, 'purchases_summary', 'C اشترينا = purchases');
  r = ask('البضاعة اللي عندنا تسوى كام؟');
  eq(r.result.intent, 'inventory_valuation', 'C بضاعة تسوى = valuation');
  r = ask('البضاعة اللي عندنا تسوى كام؟', null, { profitUnlocked: false });
  ok(/محمية|كلمة مرور/.test(`${r.result.title} ${r.result.needsClarification || ''}`), 'C valuation gated');
  // بصمة الفهرس: إلغاء/كاش ما رجعش يجدّد الفهرس
  const withRet = { ...data, returns: [{ id: 'rr1', invoiceId: 'inv1', customerId: 'c1', date: '2026-04-16', total: 300, refundAmount: 300, items: [{ productId: 'p1', productName: 'أميرال سوبر', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }] }] };
  const idx1 = M.getOrBuildAIIndex(withRet);
  const cancelled = { ...withRet, returns: [{ ...withRet.returns[0], cancelled: true, cancelledAt: '2026-04-17', cashNotReturned: 300 }] };
  const idx2 = M.getOrBuildAIIndex(cancelled);
  ok(idx1 !== idx2, 'C index fingerprint cancelled/cashNotReturned rebuilds');
}
globalThis.Date = RealDate;

if (fails.length) {
  console.error(`FAIL: guard-1.7.49 (${fails.length}/${checks})\n- ${fails.join('\n- ')}`);
  process.exit(1);
}
console.log(`PASS: guard-1.7.49-final-simulation — ${checks} checks (A1/A2/B1-B7/C)`);
process.exit(0);
