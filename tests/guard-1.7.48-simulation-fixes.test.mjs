/**
 * حارس 1.7.48 — عيوب المحاكاة الشاملة (محاسبة/تصدير/مساعد/بناء).
 * أرقام يدوية، لا عينات: مرتجع قبل فاتورة أحدث، بيع قبل طبقة، خزنة،
 * غائب مقابل [] صريحة، إعدادات غائبة، SVG، تواريخ قبل الاستبدال،
 * تحيات مصرية + سؤال، توضيح ينجو، عتبات بالكلمات و≥، نفي، عبدالسلام،
 * حماية ربح الصنف/سعر الشراء/تقييم المخزون، كاش بصمة، تحديث يدوي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let checks = 0;
const eq = (a, b, msg) => { checks += 1; assert.equal(a, b, `${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };
const ok = (v, msg) => { checks += 1; assert.ok(v, msg); };
// Current version is derived from package.json, never hardcoded per release.
const PKG_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const esbuild = require('esbuild');
const out = path.join(os.tmpdir(), `agri-1748-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `
      export { runAssistantQuerySync, runAssistantQueryAsync } from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/queryExecutor.ts'))};
      export { createEmptyConversationState } from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/contextManager.ts'))};
      export { lastCustomerSalePrice, allocateCustomerReturnCostParts } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
      export { futureStockShortages, futureStockWarning } from ${JSON.stringify(path.join(ROOT, 'src/lib/stockShortage.ts'))};
      export { IMPORT_DATE_FIELDS, prepareImportedData } from ${JSON.stringify(path.join(ROOT, 'src/lib/importDates.ts'))};
      export { absentTablesInImportJson, importPreview } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))};
      export { takeNewNotificationIds } from ${JSON.stringify(path.join(ROOT, 'src/lib/notificationSound.ts'))};
    `,
    resolveDir: ROOT, loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const mod = await import(out);
try { fs.unlinkSync(out); } catch { /* */ }

// ── محاسبة ١: مرتجع بتاريخ قبل فاتورة أحدث لا يأخذ سعرها ولا تكلفتها ──
const invs = [
  { id: 'i1', number: 'INV-1', customerId: 'c1', date: '2026-01-10', createdAt: '2026-01-10', items: [{ productId: 'p1', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100 }] },
  { id: 'i2', number: 'INV-2', customerId: 'c1', date: '2026-03-10', createdAt: '2026-03-10', items: [{ productId: 'p1', quantity: 5, unitPrice: 500, total: 2500, costAtSale: 200 }] }
];
eq(mod.lastCustomerSalePrice(invs, 'c1', 'p1', '2026-02-01').unitPrice, 300, 'المقترح قبل فاتورة مارس هو 300 لا 500');
eq(mod.lastCustomerSalePrice(invs, 'c1', 'p1', '2025-12-01'), null, 'مرتجع قبل أي فاتورة: لا مقترح');
const alloc = mod.allocateCustomerReturnCostParts(invs, [], 'p1', 300, 2, '2026-02-01');
eq(alloc.allocated, 2, 'تخصيص 2 قبل مارس');
eq(alloc.parts[0].unitCost, 100, 'تكلفة التخصيص 100 لا 200');
const allocNone = mod.allocateCustomerReturnCostParts(invs, [], 'p1', 300, 2, '2025-12-01');
eq(allocNone.allocated, 0, 'مرتجع قبل أي بيع: لا تخصيص مخترع');

// ── محاسبة ٢: بيع قبل طبقة + كمية أكبر من مخزون النهارده يتحذر ──
const shortages = mod.futureStockShortages(
  [{ productId: 'p1', quantity: 10 }],
  [{ id: 'p1', name: 'كالسيوم', currentStock: 6 }],
  [{ productId: 'p1', quantity: 6, date: '2026-02-01' }],
  '2026-01-15'
);
eq(shortages.length, 1, 'تحذير طبقة مستقبلية حتى لو الكمية فوق مخزون النهارده');
eq(shortages[0].short, 6, 'الكمية من المستقبل 6');
ok(/صافي الربح المؤكد/.test(mod.futureStockWarning(shortages, '2026-01-15')), 'التحذير يسمي أثر الربح');

// ── A1/A3/A4 ──
ok(mod.IMPORT_DATE_FIELDS.some(f => f.collection === 'openingInventoryDocs' && f.field === 'openingDate'), 'openingDate مفحوص');
ok(mod.IMPORT_DATE_FIELDS.some(f => f.collection === 'expenses' && f.field === 'date'), 'مصروفات مفحوصة');
const prepared = mod.prepareImportedData({
  openingInventoryDocs: [{ id: 'o1', openingDate: '2026-13-40' }],
  expenses: [{ id: 'e1', date: 'bad' }, { id: 'e2', date: '2026-01-05' }]
}, { today: '2026-12-23' });
eq(prepared.data.openingInventoryDocs.length, 0, 'مستند أول مدة فاسد التاريخ يسقط');
eq(prepared.data.expenses.length, 1, 'مصروف فاسد يسقط والسليم يبقى');
const absent = mod.absentTablesInImportJson(JSON.stringify({ customers: [], products: [], invoices: [], collections: [] }));
ok(!absent.includes('collections'), '[] صريحة ليست غائبة');
ok(absent.includes('returns') && absent.includes('settings'), 'الغائب فعلاً غائب ومنه الإعدادات');
const preview = mod.importPreview(JSON.stringify({ collections: [] }), { collections: [{}, {}] });
eq(preview.find(r => r.table === 'collections').action, 'replace', 'معاينة [] = استبدال بفارغ');

// ── A2 وحدة التواريخ في العملية الرئيسية ──
const importDates = require(path.join(ROOT, 'electron/importDates.cjs'));
const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const report = importDates.dateReportFromJson({
  invoices: [{ id: 'i1', date: future }],
  expenses: [{ id: 'e1', date: '2026-02-30' }],
  openingInventoryDocs: [{ id: 'o1', openingDate: '1960-01-01' }]
});
eq(report.future.length, 1, 'تقرير مستقبلي');
eq(report.invalid.length, 1, 'تقرير مصروف فاسد');
eq(report.ancient.length, 1, 'تقرير أول مدة قديم');
assert.throws(
  () => importDates.applyDateDecisionsToJson({ invoices: [{ id: 'i1', date: future }] }, { acceptFuture: false }),
  /لم يُستبدل شيء/, 'مستقبلي بلا تأكيد يرمي قبل الكتابة'); checks += 1;

// ── مساعد: بيانات ──
const NOW = new Date(2026, 3, 18, 12, 0, 0);
const data = {
  customers: [
    { id: 'c1', name: 'أحمد محمد', phone: '0101', region: 'المنصورة', openingBalance: 1500, status: 'active' },
    { id: 'c2', name: 'أحمد علي', phone: '0102', region: 'طنطا', openingBalance: 0, status: 'active' },
    { id: 'c3', name: 'عبدالسلام حسن', phone: '0103', region: 'بنها', openingBalance: 700, status: 'active' },
    { id: 'c4', name: 'محمد سامي', phone: '0104', region: 'بنها', openingBalance: 0, status: 'active' }
  ],
  representatives: [],
  products: [
    { id: 'p1', name: 'توبسين إم', tradeName: '', unit: 'عبوة', purchasePrice: 100, salePrice: 300, currentStock: 10, minStock: 1 },
    { id: 'p2', name: 'كالسيوم', tradeName: '', unit: 'لتر', purchasePrice: 50, salePrice: 120, currentStock: 5, minStock: 1 }
  ],
  invoices: [
    { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'أحمد محمد', date: '2026-04-18', items: [{ productId: 'p1', productName: 'توبسين إم', quantity: 5, unitPrice: 300, total: 1500, costAtSale: 100 }], subtotal: 1500, discount: 0, total: 1500 },
    { id: 'i2', number: 'INV-2', customerId: 'c3', customerName: 'عبدالسلام حسن', date: '2026-04-10', items: [{ productId: 'p2', productName: 'كالسيوم', quantity: 2, unitPrice: 120, total: 240, costAtSale: 50 }], subtotal: 240, discount: 0, total: 240 }
  ],
  collections: [{ id: 'k1', customerId: 'c1', amount: 1000, date: '2026-04-18' }],
  returns: [], representativeReturns: [], payments: [{ id: 'pay1', amount: 200, date: '2026-04-18' }],
  expenses: [{ id: 'e1', category: 'إيجار', amount: 300, date: '2026-04-18' }],
  stockReceipts: [], stockMovements: [], inventoryLayers: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', currency: 'ج.م', hasProfitPassword: true, profitPassword: 'x' },
  license: { activated: true, type: 'permanent' }, trialStart: '2026-01-01'
};
const ask = (q, state, opts = {}) => mod.runAssistantQuerySync(q, data, { now: NOW, state: state || mod.createEmptyConversationState(), ...opts });

// محاسبة ٣: الخزنة
const treasury = ask('الخزنة فيها كام؟');
ok(treasury.result.understood && /خزنة/.test(treasury.result.title), 'الخزنة فيها كام = خزنة');
ok(/500/.test(treasury.result.summary), 'صافي خزنة اليوم 1000-300-200=500: ' + treasury.result.summary);

// B8 صافي الربح بعد المصروفات لا يخطف للمصروفات، ومحمي
const netProfitLocked = ask('صافي الربح بعد المصروفات كام؟');
eq(netProfitLocked.result.intent, 'profit_summary', 'صافي الربح بعد المصروفات = ربح');
ok(netProfitLocked.result.requiresProfitUnlock, 'الربح محمي');
const netProfit = ask('صافي الربح بعد المصروفات كام؟', null, { profitUnlocked: true });
ok(/المصروفات/.test(netProfit.result.calculationNote || ''), 'حساب الربح يسمي المصروفات المخصومة');

// B1/B2/B3 تحيات
for (const g of ['يا صباح الخير يا معلم', 'سلام عليكم ورحمة الله', 'أهلاً بيك يا باشا', 'ازيك يا غالي', 'عامل ايه النهارده', 'ايه الدنيا', 'منور', 'حمد الله على السلامة']) {
  const r = ask(g);
  ok(r.result.understood && r.result.summary, `تحية مصرية تُرد: ${g}`);
}
const asyncGreeting = await mod.runAssistantQueryAsync('صباح الخير يا معلم', data, { now: NOW, state: mod.createEmptyConversationState() });
ok(asyncGreeting.result.understood && /صباح|أهلاً/.test(asyncGreeting.result.summary || ''), 'تحية في المسار غير المتزامن');
const greetingQuestion = ask('صباح الخير، بعت كام النهارده؟');
ok(/صباح النور/.test(greetingQuestion.result.summary || ''), 'تحية+سؤال: التحية تُرد');
ok(/1,500|1500/.test(greetingQuestion.result.summary || ''), 'تحية+سؤال: السؤال يُجاب: ' + greetingQuestion.result.summary);

// B4 توضيح ينجو من تحية ومجهول، والمنطقة تحسم
const amb = ask('أحمد عليه كام؟');
ok(amb.nextState.pendingClarification, 'أحمد الغامض يطلب توضيحًا');
const afterGreeting = ask('صباح الخير', amb.nextState);
ok(afterGreeting.nextState.pendingClarification, 'التوضيح ينجو من التحية');
const afterUnknown = ask('كلام مش مفهوم خالص ززز', afterGreeting.nextState);
ok(afterUnknown.nextState.pendingClarification, 'التوضيح ينجو من المجهول');
const byRegion = ask('المنصورة', afterUnknown.nextState);
ok(byRegion.result.understood && /أحمد محمد/.test(JSON.stringify(byRegion.result)), 'المنطقة تحسم التوضيح: ' + JSON.stringify(byRegion.result).slice(0, 200));

// B5 سياق متتابع: فترة ثم كيان ثم مقياس
let seq = ask('أحمد محمد عليه كام؟');
ok(seq.result.understood, 'بداية التسلسل');
seq = ask('طب ومحمد سامي؟', seq.nextState);
ok(/محمد سامي/.test(JSON.stringify(seq.result)), 'تبديل كيان بنفس النية: ' + JSON.stringify(seq.result).slice(0, 160));

// B6 عتبات كلمات و≥ ونفي
const gte = ask('العملاء اللي عليهم ألف أو أكتر');
ok(gte.result.understood && /أحمد محمد/.test(JSON.stringify(gte.result)), 'ألف أو أكتر يشمل 1500');
ok(/يساوي/.test(JSON.stringify(gte.result)), 'وصف ≥ يقول يساوي');
const gteWords = ask('العملاء اللي عليهم مش أقل من خمسمية');
ok(/عبدالسلام|أحمد محمد/.test(JSON.stringify(gteWords.result)), 'مش أقل من خمسمية بالكلمات');
const negated = ask('اللي مش عليهم فلوس مين؟');
ok(negated.result.understood && /مش عليهم/.test(negated.result.title), 'نفي المديونية عنوانه صحيح');
ok(/أحمد علي|محمد سامي/.test(JSON.stringify(negated.result)), 'النفي يعرض بلا دين');

// B7 عبدالسلام لا يطابق عبد وحده، والمركب المفصول يطابق، وجزئي صنف
const abdOnly = ask('عبد عليه كام؟');
ok(!/عبدالسلام حسن/.test(abdOnly.result.summary || '') || !abdOnly.result.understood, 'عبد وحده لا يجيب عن عبدالسلام');
const abdFull = ask('عبد السلام حسن عليه كام؟');
ok(/عبدالسلام|700/.test(JSON.stringify(abdFull.result)), 'عبد السلام المفصول يطابق عبدالسلام: ' + JSON.stringify(abdFull.result).slice(0, 200));
const partialProduct = ask('سعر توبس كام؟', null, { profitUnlocked: true });
ok(/توبسين/.test(JSON.stringify(partialProduct.result)), 'جزئي صنف فريد يطابق: ' + JSON.stringify(partialProduct.result).slice(0, 200));

// B8 حماية ربح الصنف وسعر الشراء وتقييم المخزون
const prodProfitLocked = ask('ربح توبسين إم كام؟');
ok(prodProfitLocked.result.requiresProfitUnlock || prodProfitLocked.result.profitSetupRequired, 'ربح الصنف محمي');
const buyLocked = ask('سعر شراء توبسين إم كام؟');
ok(buyLocked.result.requiresProfitUnlock, 'سعر الشراء محمي');
ok(!/100\.00/.test(buyLocked.result.summary || ''), 'سعر الشراء لا يتسرب مقفولًا');
const valuationLocked = ask('قيمة المخزون كام؟');
ok(valuationLocked.result.requiresProfitUnlock || valuationLocked.result.profitSetupRequired, 'تقييم المخزون محمي');

// إشعارات: مخزن فاضي زرع صامت
const storeMap = new Map([['agri-seen-notifications-v1', '[]']]);
const fakeStore = { getItem: (k) => storeMap.get(k) ?? null, setItem: (k, v) => storeMap.set(k, v) };
eq(mod.takeNewNotificationIds(['ann:1'], fakeStore).length, 0, 'مخزن فاضي لا يعيد الصوت');
eq(mod.takeNewNotificationIds(['ann:1'], fakeStore).length, 0, 'المشاهد لا يصوت تاني');
eq(mod.takeNewNotificationIds(['ann:2'], fakeStore).length, 1, 'الجديد فعلاً يصوت مرة');

// كاش بصمة الجهاز: انتهاء وسلامة ومصدر
const hw = require(path.join(ROOT, 'electron/hardwareId.cjs'));
const cacheFile = path.join(os.tmpdir(), `hw-cache-${process.pid}.json`);
hw.configureCachePath(cacheFile);
hw.writeDiskCache({ id: 'A'.repeat(32), source: 'smbios-uuid' });
ok(hw.readDiskCache(), 'كاش سليم يُقرأ');
const rawCache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
rawCache.id = 'B'.repeat(32);
fs.writeFileSync(cacheFile, JSON.stringify(rawCache));
eq(hw.readDiskCache(), null, 'كاش معبث به يترفض');
hw.writeDiskCache({ id: 'A'.repeat(32), source: 'smbios-uuid' });
eq(hw.readDiskCache(Date.now() + hw.CACHE_TTL_MS + 1000), null, 'كاش منتهي يترفض');
hw.configureCachePath(null);
try { fs.unlinkSync(cacheFile); } catch { /* */ }

// تحديث يدوي أثناء تلقائي يظهر جاري البحث ثم النتيجة
const { createController } = require(path.join(ROOT, 'electron/updates/controller.cjs'));
const stateFile = path.join(os.tmpdir(), `upd-state-${process.pid}.json`);
let releaseFetch;
const fetchGate = new Promise((r) => { releaseFetch = r; });
// مفتاح صالح شكليًا من وحدة الثقة الحالية إن وجد، وإلا نتخطى بصدق
let controllerTested = false;
try {
  const { generateKeyPairSync } = require('node:crypto');
  const pem = generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const states = [];
  const ctrl = createController({
    appVersion: PKG_VERSION, pem, statePath: stateFile,
    send: (st) => states.push({ ...st }), online: () => true,
    prepareInstall: async () => true, makeUpdater: () => ({}),
    fetch: async () => { await fetchGate; throw new Error('HTTP_404'); }
  });
  if (ctrl.check) {
    const autoPromise = ctrl.check('startup');
    const manualPromise = ctrl.check('manual');
    ok(states.some(s => s.phase === 'checking'), 'يدوي أثناء تلقائي يظهر جاري البحث');
    releaseFetch();
    const manualResult = await manualPromise;
    await autoPromise;
    eq(manualResult.error, 'notPublished', 'نتيجة اليدوي تصل رغم بدء الفحص تلقائيًا');
    controllerTested = true;
  }
} catch (e) {
  console.log('  (تحديث يدوي: تعذر التجهيز —', e.message, ')');
}
ok(controllerTested, 'اختبار التحديث اليدوي اتنفذ فعلاً');
const controllerSrc = fs.readFileSync(path.join(ROOT, 'electron/updates/controller.cjs'), 'utf8');
ok(controllerSrc.includes('checkingManual'), 'المتحكم يحمل علم اليدوي المنضم');
try { fs.unlinkSync(stateFile); } catch { /* */ }

// نسخة: مشتقة من package.json، وحدّها الأدنى إصدار الحارس نفسه (1.7.48)
{
  const [pa, pb, pc] = PKG_VERSION.split('.').map(Number);
  ok(/^\d+\.\d+\.\d+$/.test(PKG_VERSION) && (pa > 1 || (pa === 1 && (pb > 7 || (pb === 7 && pc >= 48)))),
    `الإصدار ${PKG_VERSION} >= 1.7.48`);
}

console.log(`guard-1.7.48-simulation-fixes: PASS (${checks} checks)`);
