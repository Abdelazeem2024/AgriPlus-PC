/**
 * حارس عنقود الفلوس — المساعد ما بيجمعش مبلغ كنص (قرار المالك، ١٢ ديسمبر).
 *
 * العيب (المراجع العدائي): `queryExecutor.ts:740-741` كان بيعمل `reduce((s,i)=>s+i.total,0)` على
 * قيم مخزَّنة ممكن تكون نص (استيراد/نسخة قديمة). الجمع النصّي بيلزق الأرقام: 150.50 + 200.25 + 0.75
 * كان يطلع «0150.50200.250.75» — والمساعد بيقوله للمحل كأنه مبلغ.
 *
 * الحارس بيشغّل منفّذ الاستعلامات الحقيقي، ويقرا الرقم اللي المساعد بيرد بيه.
 *
 * التشغيل: node tests/cluster-money-ai-text-sum.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `ai-sum-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/ai/queryExecutor.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const Q = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const DAY = '2026-12-10';
const customer = { id: 'c1', name: 'أحمد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY };
const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY };
const invoice = (id, total) => ({
  id, number: 'INV-' + id, customerId: 'c1', customerName: 'أحمد', date: DAY,
  subtotal: total, discount: 0, total, paidAmount: 0, notes: '',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: total, total, costAtSale: 100 }]
});
function data() {
  return {
    customers: [customer], representatives: [], products: [product],
    // المبالغ كنصوص — كما تصل من استيراد أو نسخة قديمة
    invoices: [invoice('1', '150.50'), invoice('2', '200.25'), invoice('3', 0.75)],
    collections: [{ id: 'col1', customerId: 'c1', date: DAY, amount: '50.50' }, { id: 'col2', customerId: 'c1', date: DAY, amount: 0.25 }],
    returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [],
    stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
    settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '' }, trialStart: DAY
  };
}
const ask = (q) => Q.runAssistantQuerySync(q, data(), { now: new Date('2026-12-10T12:00:00Z'), bypassProfitLock: true }).result;

console.log('\n=== عنقود الفلوس: المساعد ما بيجمعش مبلغ كنص ===\n');

test('فواتير الفترة: 150.50 + 200.25 + 0.75 = 351.50 (مش نص ملزوق)', () => {
  const r = ask('كشف حساب أحمد');
  const stat = (r.stats || []).find(s => String(s.label).includes('فواتير الفترة'));
  console.log(`      إجابة المساعد: ${stat ? stat.value : '(مفيش)'}`);
  assert.ok(stat, 'المساعد ما رجّعش إحصائية «فواتير الفترة»: ' + JSON.stringify(r.stats || []));
  const value = String(stat.value);
  assert.ok(!/[0-9]\.[0-9]{2}[0-9]/.test(value.replace(/[,\s]/g, '')) && !value.includes('0150'), 'الرقم ملزوق كنص: ' + value);
  assert.match(value.replace(/,/g, ''), /351\.50/, 'الجمع مش 351.50: ' + value);
});

test('تحصيلات الفترة: 50.50 + 0.25 = 50.75', () => {
  const r = ask('كشف حساب أحمد');
  const stat = (r.stats || []).find(s => String(s.label).includes('تحصيلات الفترة'));
  console.log(`      إجابة المساعد: ${stat ? stat.value : '(مفيش)'}`);
  assert.ok(stat, 'مافيش إحصائية تحصيلات');
  assert.match(String(stat.value).replace(/,/g, ''), /50\.75/, 'الجمع مش 50.75: ' + stat.value);
});

test('ضابط: مبالغ أرقام زي ما هي — 1,000 + 500 = 1,500', () => {
  const d = data();
  d.invoices = [invoice('1', 1000), invoice('2', 500)];
  const r = Q.runAssistantQuerySync('كشف حساب أحمد', d, { now: new Date('2026-12-10T12:00:00Z'), bypassProfitLock: true }).result;
  const stat = (r.stats || []).find(s => String(s.label).includes('فواتير الفترة'));
  assert.match(String(stat.value).replace(/,/g, ''), /1500\.00/, 'الضابط اتغيّر: ' + stat.value);
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed ? 1 : 0);
