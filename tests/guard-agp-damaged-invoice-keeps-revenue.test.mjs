/**
 * حارس: الفاتورة التالفة — إيرادها يفضل في المبيعات، وتكلفتها هي اللي تخرج
 * =======================================================================
 * حكم المالك (١٠ ديسمبر، tip30-٢): مستند بنوده ما تتقراش = تكلفته **غير معروفة**، مش صفر.
 * إيراده يفضل في إجمالي المبيعات، والربح المعروف يستبعده ويسمّيه.
 *
 * المقاس: فاتورتان سليمتان/تالفة على نفس القاعدة، والفحص على أربع قيم:
 *  المبيعات = مجموع الفواتير كلها · التكلفة = الفواتير اللي تكلفتها معروفة بس ·
 *  الربح المعروف = (المبيعات − إيراد التالفة) − التكلفة · والمبلغ التالف مسمّى في unknownCostSales.
 *
 * التشغيل: node tests/guard-agp-damaged-invoice-keeps-revenue.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import path from 'node:path'; import fs from 'node:fs'; import esbuild from 'esbuild';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const inv = (id, num, total, cost, extra = {}) => ({
  id, number: num, customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'صنف أ', quantity: total / 300, unitPrice: 300, total, costAtSale: cost }],
  subtotal: total, discount: 0, total, notes: '', date: '2026-12-02', createdAt: now, updatedAt: now, ...extra
});
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [{ id: 'p1', name: 'صنف أ', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [
    inv('i1', 'INV-1', 600, 100),
    inv('i2', 'INV-2', 1500, 100),
    inv('i3', 'INV-3', 900, 150)
  ],
  collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});
// تلف حقيقي على القرص: عمود السطور بيتكتب مقصوص، والقاعدة بترجّع الصف بعلامة dataDamaged.
{
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(db.getDbPath());
  raw.prepare('UPDATE invoices SET items_json = ? WHERE id = ?').run('[{"productId":"p1","qua', 'i2');
  raw.close();
  db.resignDbSeal(db.initDatabase());
}
const accOut = path.join(ROOT, 'node_modules', '.tmp', 'guard-damaged-' + process.pid + '.mjs');
fs.mkdirSync(path.dirname(accOut), { recursive: true });
esbuild.buildSync({ stdin: { contents: 'export * from ' + JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts')) + ';', resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: accOut, logLevel: 'silent' });
const ACC = await import(accOut);
const data = db.loadAllData();
const s = ACC.getProfitSummary(data.invoices || [], data.returns || [], data.products || []);
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\nالمبيعات = ٦٠٠ + ١٥٠٠ (تالفة) + ٩٠٠ = ٣٠٠٠ · التكلفة المعروفة = ٢×١٠٠ + ٣×١٥٠ = ٦٥٠ · الربح المعروف = ٣٠٠٠−١٥٠٠−٦٥٠ = ٨٥٠');
check('إيراد التالفة فضل في المبيعات (٣٠٠٠)', Math.abs(Number(s.sales) - 3000) < 0.005, 'sales=' + s.sales);
check('التكلفة من المعروفة بس (٦٥٠)', Math.abs(Number(s.cost) - 650) < 0.005, 'cost=' + s.cost);
check('الربح المعروف ٨٥٠', Math.abs(Number(s.netProfit) - 850) < 0.005, 'netProfit=' + s.netProfit);
check('المبلغ التالف مسمّى (١٥٠٠)', Math.abs(Number(s.unknownCostSales || 0) - 1500) < 0.005, 'unknownCostSales=' + s.unknownCostSales);
check('التالفة معدودة كسطر مجهول', Number(s.unknownCostLines || 0) >= 1, 'unknownCostLines=' + s.unknownCostLines);
check('المعادلة الخام (netProfitIncludingUnknown) = ٣٠٠٠−٦٥٠ = ٢٣٥٠', Math.abs(Number(s.netProfitIncludingUnknown) - 2350) < 0.005, 'raw=' + s.netProfitIncludingUnknown);
check('الربح المعروف مش سالب', Number(s.netProfit) >= 0, 'netProfit=' + s.netProfit);
console.log(`\nالنتيجة: ${fails === 0 ? '٧ ناجح · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
