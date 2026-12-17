/**
 * tip26 — المستند غير المقروء بيتسمّى على كل سطح، والرقم المكتوب بيكسب الوسم.
 *
 * ١. قانون تكلفة السطر: بند إذن استلام مكتوب فيه 150 وموسوم costUnknown:true = تكلفة معروفة
 *    (كان الوسم بيرمي الرقم المكتوب ويعدّ المستند مجهولاً).
 * ٢. بند بلا تكلفة فعلاً = المستند مجهول كله، وقيمته null مش صفر.
 * ٣. الكارت وشاشة المندوبين بينطقوا بالعدّاد بدل ما يعرضوا رقمهم صامتين.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const tmp = path.join(ROOT, `.tip26rec-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { getStockReceiptValueBreakdown, getStockReceiptValue, getRepresentativeBalance } from ${JSON.stringify(path.resolve(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent',
  loader: { '.png': 'empty', '.svg': 'empty' }
});
const { getStockReceiptValueBreakdown, getStockReceiptValue, getRepresentativeBalance } = await import(tmp);
process.on('exit', () => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } });

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log('\n=== tip26: المستند غير المقروء على الأسطح ===\n');

const DAY = '2026-12-10';
const products = [{ id: 'p1', name: 'سماد', unit: 'كيس', purchasePrice: 0, salePrice: 0, currentStock: 0, minStock: 0, category: 'fertilizer', createdAt: DAY, updatedAt: DAY }];
const rec = (items, extra = {}) => ({ id: 's1', number: 'S-1', date: DAY, representativeId: 'r1', items, paidAmount: 0, ...extra });

// كان: «الرقم بيكسب الوسم» — unknownLines=0 و value=1500. القانون اتغيّر (حكم المالك
// 11 ديسمبر): الوسم غلاب في كل قارئ، فالبند ده مجهول، وقيمته مستبعدة، ومسمّى. الرقم 150
// المخزَّن على السطر ما يتحولش تكلفة.
test('١. بند مكتوب 150 وموسوم مجهول: مجهول — القيمة مستبعدة والبند مسمّى', () => {
  const b = getStockReceiptValueBreakdown(rec([{ productId: 'p1', productName: 'سماد', quantity: 10, unitCost: 150, costUnknown: true }]), products);
  assert.equal(b.unknownLines, 1, 'الوسم غُلب بالرقم المكتوب: ' + JSON.stringify(b));
  assert.equal(b.value, null, 'القيمة اتاخدت من رقم مخزَّن جنب وسم: ' + JSON.stringify(b));
  assert.equal(b.excluded, true);
  assert.equal(b.unknownNames[0], 'سماد');
});

test('٢. بند بلا تكلفة فعلاً: المستند مجهول كله، وقيمته null مش صفر', () => {
  const b = getStockReceiptValueBreakdown(rec([{ productId: 'p1', productName: 'سماد', quantity: 10 }]), products);
  assert.equal(b.value, null, 'المجهول اتحوّل رقم: ' + JSON.stringify(b));
  assert.equal(b.excluded, true);
  assert.equal(b.unknownNames[0], 'سماد');
  assert.equal(getStockReceiptValue(rec([{ productId: 'p1', productName: 'سماد', quantity: 10 }]), products), null);
});

test('٣. الكارت وشاشة المندوبين بينطقوا بالعدّاد', () => {
  const stmt = fs.readFileSync(path.join(process.cwd(), 'src/pages/RepresentativeStatement.tsx'), 'utf8');
  assert.match(stmt, /data-statement-unknown-receipts="1"/);
  assert.match(stmt, /unknownRows/);
  const reps = fs.readFileSync(path.join(process.cwd(), 'src/pages/Representatives.tsx'), 'utf8');
  assert.match(reps, /data-rep-unknown-docs="1"/);
});

test('٤. رصيد المندوب بيعدّ المستندات المجهولة (استلام ومرتجع) ومش بيحسبها بصفر', () => {
  const data = {
    products,
    stockReceipts: [rec([{ productId: 'p1', productName: 'سماد', quantity: 10 }]), rec([{ productId: 'p1', productName: 'سماد', quantity: 2, unitCost: 500 }], { id: 's2' })],
    representativeReturns: [], payments: []
  };
  const bal = getRepresentativeBalance('r1', data);
  assert.equal(bal.unknownReceipts, 1, 'العدّاد غلط: ' + JSON.stringify(bal));
  assert.equal(bal.receivedValue, 1000, 'الرقم المعروف غلط: ' + JSON.stringify(bal));
});

console.log(`\nالنتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
