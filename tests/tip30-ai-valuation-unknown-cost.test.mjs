/**
 * tip30-`|| 0` — تقييم المخزون في تقرير المساعد: بضاعة بلا طبقة وبلا سعر شراء مسجّل
 * كانت بتتحسب **صفر جنيه** في الإجمالي، فالمحل يقرا مخزونه بصفر وهو عنده بضاعة.
 * المطلوب: تُعدّ وتُسمّى وتُستبعد من القيمة المعروفة، والإجمالي يتقال إنه «المعروف».
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundle = path.join(os.tmpdir(), `ai-val-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/ai/queryExecutor.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  external: ['react', 'react-dom'],
  define: { 'process.env.NODE_ENV': '"production"' }
});
const AI = await import(bundle);
process.on('exit', () => { try { fs.unlinkSync(bundle); } catch { /* ignore */ } });

const product = (id, name, stock, purchasePrice, salePrice = 200) => ({
  id, name, unit: 'عبوة', purchasePrice, salePrice, currentStock: stock, minStock: 0, category: 'insecticide'
});

const dataWith = (products, layers) => ({
  products, inventoryLayers: layers,
  customers: [], invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  representatives: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }
});

function ask(data, text) {
  const out = AI.runAssistantQuerySync(text, data, { bypassProfitLock: true });
  return out.result;
}

test('بضاعة بلا طبقة وبلا سعر شراء مسجّل: التكلفة مجهولة ومسمّاة، مش صفر', () => {
  const r = ask(dataWith([product('p1', 'مبيد', 10, 0)], []), 'تقييم المخزون');
  console.log('      summary =', r.summary);
  console.log('      stats =', JSON.stringify((r.stats || []).map((s) => s.label + ' = ' + s.value)));
  assert.equal(r.intent, 'inventory_valuation', 'السؤال ما اتوجهش لتقييم المخزون');
  assert.match(r.summary, /غير معروفة/, 'الإجمالي ما سمّاش المجهول: ' + r.summary);
  assert.match(r.summary, /مبيد/, 'الصنف المجهول مش مسمّى');
  assert.ok(!/بالكلفة هي 0\.00/.test(r.summary), 'الإجمالي طلع صفر كأنه مقيس');
  const cost = (r.stats || []).find((s) => s.label.includes('سعر الشراء'));
  assert.ok(cost, 'مفيش سطر قيمة بسعر الشراء');
  assert.equal(cost.value, '0.00 ج.م', 'السطر المفروض يعرض الصفر المعروف فقط: ' + cost.value);
  assert.match(cost.label, /المعروفة/, 'التسمية ما بتقولش إن الرقم معروف فقط: ' + cost.label);
  assert.match(String(r.warning || ''), /غير معروفة/, 'التحذير ما بيسمّيش الحالة');
});

test('كنترول (محدَّث ١٥ ديسمبر على قرار PC-046): بضاعة بلا طبقات بسعر شراء 100 ⇒ مجهولة مسمّاة مش 1,000', () => {
  // قرار المالك ١٤ ديسمبر (PC-046): تقييم المخزون من **الطبقات بس**. سعر شراء بطاقة الصنف مش
  // دليل تكلفة، فبضاعة بلا طبقة = كمية مجهولة التكلفة، بتتسمّى ولا تُقيَّم بسعر البطاقة.
  // الحارس ده كان لسه بيثبّت السلوك القديم (1,000.00 «معروفة») — يعني كان بيثبّت عيباً اتصلح.
  const r = ask(dataWith([product('p1', 'مبيد', 10, 100)], []), 'تقييم المخزون');
  const cost = (r.stats || []).find((s) => s.label.includes('سعر الشراء'));
  assert.equal(cost.value, '0.00 ج.م', 'القيمة ' + cost.value + ' — المفروض صفر لأن مفيش طبقات');
  assert.match(r.summary, /غير معروفة/, 'الوحدات المجهولة مش مسمّاة: ' + r.summary);
});

test('مختلط: المعروف بيتحسب والمجهول بيتسمّى — الرقم مش بيغطي المجهول', () => {
  const layers = [{ id: 'L1', productId: 'p2', quantity: 5, unitCost: 50, receiptId: 'r1', date: '2026-11-01' }];
  const r = ask(dataWith([product('p1', 'مبيد', 4, 0), product('p2', 'سماد', 5, 0)], layers), 'تقييم المخزون');
  const cost = (r.stats || []).find((s) => s.label.includes('سعر الشراء'));
  assert.equal(cost.value, '250.00 ج.م', 'القيمة ' + cost.value + ' — المفروض 5×50 من الطبقة بس');
  assert.match(r.summary, /وحدة بتكلفة غير معروفة خارج التقييم/, 'الوحدات المجهولة مش مذكورة: ' + r.summary);
  assert.match(r.summary, /مبيد/, 'الصنف المجهول مش مسمّى');
  assert.ok(!/سماد/.test(r.summary.split('خارج التقييم')[1] || ''), 'الصنف المغطى بطبقة اتوسم مجهول');
});

test('تغطية جزئية: الطبقة بتقيّم المغطى، والباقي بلا سعر شراء يبقى مجهولاً مسمّى', () => {
  const layers = [{ id: 'L1', productId: 'p1', quantity: 5, unitCost: 50, receiptId: 'r1', date: '2026-11-01' }];
  const r = ask(dataWith([product('p1', 'سماد', 8, 0)], layers), 'تقييم المخزون');
  const cost = (r.stats || []).find((s) => s.label.includes('سعر الشراء'));
  assert.equal(cost.value, '250.00 ج.م', 'القيمة ' + cost.value + ' — المفروض 5×50 من الطبقة بس');
  assert.match(r.summary, /بتكلفة غير معروفة خارج التقييم/, 'النقص مش مسمّى: ' + r.summary);
  assert.match(r.summary, /سماد/, 'الصنف مش مسمّى');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
