/**
 * المرحلة 2 — D3b: تكلفة الوحدة في أول المدة معدَّل، والنص الغامض يُرفض بقراءتيه.
 *
 * العيب المقيس عند المراجع: الاعتماد كان يرفض كل نص برسالة Number.isFinite بلا قراءتين، ويقرّب
 * الرقم 1.005 إلى 1.01 — أي يعامل تكلفة الوحدة كمبلغ. القاعدة: معدَّل بأربع خانات، والغامض يُرفض.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const tmp = path.join(os.tmpdir(), `agri-oi-money-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: {
    contents: `export * from ${JSON.stringify(path.resolve('src/lib/openingInventory.ts'))};`,
    resolveDir: path.resolve('.'),
    loader: 'ts'
  },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp
});
const oi = await import(pathToFileURL(tmp).href);
try { require('fs').unlinkSync(tmp); } catch {}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const NOW = '2026-01-01T00:00:00.000Z';
const product = { id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: 'شركة', unit: 'عبوة', purchasePrice: 0, salePrice: 200, minStock: 0, currentStock: 0, category: 'insecticide', notes: '', createdAt: NOW, updatedAt: NOW };
const baseData = (products = [product]) => ({
  customers: [], representatives: [], products, invoices: [], collections: [], returns: [], stockReceipts: [],
  inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, auditLogs: [], trialStart: NOW
});
const docWith = (unitCost) => {
  const doc = oi.createEmptyOpeningDocument('أدمن');
  doc.openingDate = '2026-01-01';
  doc.items = [{ id: 'i1', productId: 'p1', productName: 'مبيد', unit: 'عبوة', quantity: 10, unitCost, costUnknown: false, supplierCompany: 'شركة', representativeName: 'غير محدد' }];
  return doc;
};

console.log('\n=== D3b: أول المدة — تكلفة الوحدة معدَّل ===\n');

await test('نص غامض «1.500» يُرفض بقراءتيه لا برسالة تقنية', async () => {
  const res = oi.applyOpeningInventoryToData(baseData(), docWith('1.500'), 'أدمن');
  assert.equal(res.ok, false, 'الاعتماد قُبل بالنص الغامض');
  const msg = String(res.error);
  assert.ok(!/isFinite|NaN|Infinity/.test(msg), 'رسالة تقنية: ' + msg);
  assert.match(msg, /1\.5(?!\d)/, 'لا يعرض 1.5: ' + msg);
  assert.match(msg.replace(/,/g, ''), /1500/, 'لا يعرض 1500: ' + msg);
});

await test('النص «1.005» أيضاً غامض (نقطة وثلاثة أرقام): يُرفض بقراءتيه', async () => {
  const res = oi.applyOpeningInventoryToData(baseData(), docWith('1.005'), 'أدمن');
  assert.equal(res.ok, false, 'قُبل نص غامض');
  assert.match(String(res.error).replace(/,/g, ''), /1005/, 'لا يعرض 1005: ' + res.error);
});

await test('النص «1.0055» ليس شكل الغموض: معدَّل يُعتمد كما هو', async () => {
  const res = oi.applyOpeningInventoryToData(baseData(), docWith('1.0055'), 'أدمن');
  assert.equal(res.ok, true, 'رُفض: ' + res.error);
  assert.equal(res.nextData.inventoryLayers[0].unitCost, 1.0055, 'المخزَّن ' + res.nextData.inventoryLayers[0].unitCost);
});

await test('الرقم 1.005 معدَّل أيضاً: لا يُقرَّب إلى قرش', async () => {
  const res = oi.applyOpeningInventoryToData(baseData(), docWith(1.005), 'أدمن');
  assert.equal(res.ok, true, 'رُفض: ' + res.error);
  assert.equal(res.nextData.inventoryLayers[0].unitCost, 1.005, 'المخزَّن ' + res.nextData.inventoryLayers[0].unitCost);
});

await test('المبلغ المحسوب من المعدّل: 10 × 1.005 = 10.05 (قرشان كاملان)', async () => {
  const res = oi.applyOpeningInventoryToData(baseData(), docWith(1.005), 'أدمن');
  assert.equal(res.ok, true, res.error);
  const total = Number(res.approvedDoc.totalValuedAmount);
  assert.equal(Math.round(total * 100) / 100, 10.05, 'الإجمالي ' + total);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
