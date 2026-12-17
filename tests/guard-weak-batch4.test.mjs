/**
 * بنود ضعيفة — دفعة ٤: 071 (سطرا استلام لنفس الصنف مع عجز غير موسوم) · 218 (عدّادات التالف بين الشاشة والمساعد)
 * التشغيل: node tests/guard-weak-batch4.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const products = [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }];
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products,
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
const lib = async (file, tag, loader = 'ts') => { const o = path.join(ROOT, 'node_modules', '.tmp', `${tag}-${process.pid}.mjs`); fs.mkdirSync(path.dirname(o), { recursive: true }); esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, file))};`, resolveDir: ROOT, loader }, bundle: true, format: 'esm', platform: 'node', outfile: o, logLevel: 'silent' }); return import(o); };
const ACC = await lib('src/lib/accounting.ts', 'acc4');
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\nAGP-071 — سطرا استلام لنفس الصنف، واحد بعجز غير موسوم');
const receipt = {
  id: 'rc1', representativeId: 'rp1', representativeName: 'مندوب', date: '2026-12-02',
  items: [
    { productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 100 },
    { productId: 'p1', productName: 'صنف', quantity: 3, unitCost: 0 }
  ],
  totalValue: 500
};
const lines = ACC.getStockReceiptUnknownCostLines([receipt], products);
const bd = ACC.getStockReceiptValueBreakdown(receipt, products);
console.log('   سطور مجهولة=' + JSON.stringify(lines).slice(0, 160) + ' · التفصيل=' + JSON.stringify(bd).slice(0, 160));
check('السطر بصفر غير موسوم اتعدّ مجهول ومسمّى', Number((lines && lines.count) || 0) >= 1, JSON.stringify(lines).slice(0, 120));
check('وقيمة الاستلام ما اتقريتش ٥٠٠ كأنها معلومة كاملة', Number(bd.value) !== 500 || (bd.unknownLines || 0) >= 1, JSON.stringify(bd).slice(0, 140));
const clean = ACC.getStockReceiptValueBreakdown({ ...receipt, items: [{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 100 }] }, products);
check('واستلام كله معروف بيتقيّم ٥٠٠ (المنع مش شامل)', Math.abs(Number(clean.value) - 500) < 0.005, JSON.stringify(clean).slice(0, 120));

console.log('\nAGP-218 — عدّاد التالف: الشاشة والمساعد بيقولوا نفس الرقم');
const damagedData = db.loadAllData();
db.saveAllData({
  ...damagedData,
  invoices: [
    { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-02', createdAt: now, updatedAt: now },
    { id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'عميل', items: [], subtotal: 1500, discount: 0, total: 1500, notes: '', date: '2026-12-03', createdAt: now, updatedAt: now, dataDamaged: true }
  ]
});
// تلف حقيقي على القرص (dataDamaged مش عمود — بيتحسب من JSON غير صالح)
{
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(db.getDbPath());
  raw.prepare('UPDATE invoices SET items_json = ? WHERE id = ?').run('[{"productId":"p1","qua', 'i2');
  raw.close();
  db.resignDbSeal(db.initDatabase());
}
const d2 = db.loadAllData();
const s = ACC.getProfitSummary(d2.invoices, d2.returns, d2.products);
console.log('   الشاشة: سطور مجهولة=' + s.unknownCostLines + ' · مبيعات مجهولة=' + s.unknownCostSales + ' · ربح معروف=' + s.netProfit);
check('الشاشة بتعدّ الفاتورة التالفة سطر مجهول', Number(s.unknownCostLines) >= 1, 'lines=' + s.unknownCostLines);
check('التكلفة استبعدت الفاتورة التالفة (١٠٠ بس)', Math.abs(Number(s.cost) - 100) < 0.005, 'cost=' + s.cost);
check('وبتسمّي مبلغها (١٥٠٠)', Math.abs(Number(s.unknownCostSales) - 1500) < 0.005, 'sales=' + s.unknownCostSales);
const AI = await lib('src/lib/ai/queryExecutor.ts', 'ai4');
let aiText = '';
try { aiText = JSON.stringify(AI.runAssistantQuerySync('الأرباح', d2, { now: new Date('2026-12-10T12:00:00'), profitUnlocked: true, bypassProfitLock: true }).result || {}); } catch (e) { aiText = 'ERR:' + String(e && e.message); }
const aiNums = (aiText.match(/-?\d[\d,]*\.\d{2}/g) || []).map((x) => Number(x.replace(/,/g, '')));
console.log('   المساعد: ' + aiText.slice(0, 160) + ' · أرقامه=' + JSON.stringify(aiNums.slice(0, 6)));
check('المساعد بيقول نفس الربح المعروف (' + Number(s.netProfit).toFixed(2) + ')', aiNums.some((n) => Math.abs(n - Number(s.netProfit)) < 0.005) || /غير معروف|مجهول/.test(aiText), 'أرقام=' + JSON.stringify(aiNums.slice(0, 6)));
check('وما بيدّعيش ربحاً كاملاً بالمبلغ التالف', !(aiNums.length === 1 && Math.abs(aiNums[0] - Number(s.netProfitIncludingUnknown)) < 0.005 && Number(s.unknownCostSales) > 0), 'أرقام=' + JSON.stringify(aiNums.slice(0, 6)));

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
