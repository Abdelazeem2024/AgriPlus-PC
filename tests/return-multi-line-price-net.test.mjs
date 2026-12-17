/**
 * الصنف على سطرين بسعرين + مرتجع سطر واحد بكمية بتغطي السطرين.
 *
 * المقيس قبل: `consumeLines` في `src/lib/discount.ts` كان بيطابق السعر بس، فالسطر التاني من نفس
 * الصنف (بسعر مختلف) بيتحسب بصفر ⇒ صافي المرتجع ناقص والمحل يخسر. والحالة دي **ممكنة من الشاشة**:
 * `CustomerReturns.tsx` بتختار الصنف من كل الأصناف (مش من سطور الفاتورة)، وبتسمح بتعديل السعر
 * والكمية، والحد الأعلى للكمية = مجموع المباع للصنف على كل سطوره.
 *
 * الصح: صافي كل وحدة من سطرها. فاتورة (2×100 + 2×200) ومرتجع 4 وحدات ⇒ 600 مش 400.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `discount-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/discount.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { netReturnTotalForInvoice } = await import(out);

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const invoiceItems = [
  { productId: 'p1', unitPrice: 100, quantity: 2, total: 200 },
  { productId: 'p1', unitPrice: 200, quantity: 2, total: 400 }
];

test('مرتجع ٤ وحدات بسعر واحد ⇒ صافي كل وحدة من سطرها (600 مش 400)', () => {
  const { netPi } = netReturnTotalForInvoice(invoiceItems, 0, [{ productId: 'p1', unitPrice: 100, quantity: 4 }], {});
  assert.equal(netPi, 60000, 'الصافي طلع ' + (netPi / 100).toFixed(2));
});

test('مرتجع وحدة بسعر السطر الأول ⇒ 100', () => {
  const { netPi } = netReturnTotalForInvoice(invoiceItems, 0, [{ productId: 'p1', unitPrice: 100, quantity: 1 }], {});
  assert.equal(netPi, 10000);
});

test('مرتجع وحدتين بسعر السطر التاني ⇒ 400 (مطابقة السعر الأولوية)', () => {
  const { netPi } = netReturnTotalForInvoice(invoiceItems, 0, [{ productId: 'p1', unitPrice: 200, quantity: 2 }], {});
  assert.equal(netPi, 40000);
});

test('مرتجع بكمية أكبر من المباع ⇒ ما بيخترعش فلوس (سقف السطور)', () => {
  const { netPi } = netReturnTotalForInvoice(invoiceItems, 0, [{ productId: 'p1', unitPrice: 100, quantity: 9 }], {});
  assert.equal(netPi, 60000, 'الصافي طلع ' + (netPi / 100).toFixed(2));
});

test('على فاتورة بخصم: الحصة بتتوزّع على السطرين برضه', () => {
  // خصم 60 على إجمالي 600 (10%): صافي السطرين 180 + 360 = 540
  const { netPi } = netReturnTotalForInvoice(invoiceItems, 60, [{ productId: 'p1', unitPrice: 100, quantity: 4 }], {});
  assert.equal(netPi, 54000, 'الصافي طلع ' + (netPi / 100).toFixed(2));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
