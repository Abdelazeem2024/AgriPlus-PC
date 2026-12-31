/**
 * حارس: تحويل عملية الموبايل لمدخلات دوال البرنامج — الحساب والخصم والتاريخ.
 * كسره: خلّي الإجمالي = الإجمالي اللي جاي من الموبايل بدل ما يتحسب من البنود.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
};

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-apply-'));
const outfile = path.join(outDir, 'syncApply.cjs');
await esbuild.build({
  entryPoints: [path.join(process.cwd(), 'src', 'lib', 'syncApply.ts')],
  bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent'
});
const { syncInvoiceInput, syncReturnInput, syncCollectionInput, syncFailureMessage } = require(outfile);

await test('الإجمالي بيتحسب من البنود مش من رقم الموبايل', () => {
  const input = syncInvoiceInput({
    opId: 'x', kind: 'invoice.create', at: '2026-12-11T10:00:00.000Z',
    payload: { customerId: 'c1', items: [{ productId: 'p1', quantity: 3, unitPrice: 12.5 }], total: 1, discount: 0 }
  });
  assert.equal(input.invoice.items[0].total, 37.5);
  assert.equal(input.invoice.subtotal, 37.5);
  assert.equal(input.invoice.total, 37.5);
});

await test('الخصم الأكبر من البنود يُقيَّد بها مع تحذير مقروء (متوسط ٣١ دمج 1.7.67)', () => {
  const input = syncInvoiceInput({
    opId: 'x', kind: 'invoice.create', at: '2026-12-11T10:00:00.000Z',
    payload: { customerId: 'c1', items: [{ productId: 'p1', quantity: 1, unitPrice: 10 }], discount: 50 }
  });
  // الحقل المحفوظ لا يتجاوز البنود، والفرق مسمّى بالأرقام في تحذير يعرضه المتجر.
  assert.equal(input.invoice.discount, 10);
  assert.equal(input.invoice.total, 0);
  assert.match(input.discountWarning || '', /50/);
  assert.match(input.discountWarning || '', /10/);
});

await test('التاريخ بيتقرأ من العملية ويفضل يوم محلي', () => {
  const input = syncInvoiceInput({
    opId: 'x', kind: 'invoice.create', at: '2026-12-11T10:00:00.000Z',
    payload: { customerId: 'c1', items: [], date: '2026-12-05' }
  });
  assert.equal(input.invoice.date, '2026-12-05');
});

await test('مرتجع وتحصيل: نفس الشكل المتوقع', () => {
  const ret = syncReturnInput({ opId: 'x', kind: 'return.create', at: '2026-12-11T10:00:00.000Z', payload: { customerId: 'c1', items: [{ productId: 'p1', quantity: 2, unitPrice: 5 }], refundAmount: 0 } });
  assert.equal(ret.total, 10);
  assert.equal(ret.customerId, 'c1');
  const col = syncCollectionInput({ opId: 'x', kind: 'collection.create', at: '2026-12-11T10:00:00.000Z', payload: { customerId: 'c1', amount: 40 } });
  assert.equal(col.amount, 40);
  assert.equal(col.date, '2026-12-11');
});

await test('رسالة الفشل بتقول إن العملية لسه في الطابور', () => {
  const msg = syncFailureMessage('invoice.create');
  assert.match(msg, /في الطابور/);
  assert.match(msg, /فاتورة/);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل — تحويل مدخلات الموبايل\n`);
process.exit(failed ? 1 : 0);
