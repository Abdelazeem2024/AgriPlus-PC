/**
 * HWCSE — حدود القراءة في `db.cjs`: **المجهول يفضل مجهول**.
 *
 * المقيس قبل الإصلاح على قاعدة حقيقية: `NULL` في `products.purchase_price` و`customers.opening_balance`
 * كان بيرجع **0** من `loadAllData` — يعني عميل مدين رصيده مجهول بيبقى رصيده صفر (مطالبته تختفي من
 * الشاشة)، وصنف سعر شرائه مجهول بيبقى تكلفته صفر (ببلاش).
 *
 * الحارس بيشغّل `electron/db.cjs` الحقيقي على قاعدة حقيقية، وبيشوف القارئ فوقه بسمّي المجهول.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// حساب الرصيد من الشجرة الحقيقية (نفس الدالة اللي الشاشة والكشف بيقروا منها)
const out = path.join(os.tmpdir(), `nullmoney-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/lib/accounting.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error'
});
const accounting = await import(out);
const amounts = await import(path.join(ROOT, 'src/lib/amounts.ts').replace(/\.ts$/, '.ts')).catch(() => null);

const { db } = loadDbModule({ tag: 'nullmoney' });
const raw = db.initDatabase();
const seeded = db.saveAllData(basePayload());
assert.equal(seeded.success, true, 'تجهيز القاعدة فشل: ' + (seeded.error || ''));

raw.prepare("UPDATE products SET purchase_price = NULL WHERE id = (SELECT id FROM products LIMIT 1)").run();
raw.prepare("UPDATE customers SET opening_balance = NULL WHERE id = (SELECT id FROM customers LIMIT 1)").run();
const back = db.loadAllData();
const product = back.products[0];
const customer = back.customers[0];

console.log('\n=== HWCSE: المجهول يفضل مجهول عند حدّ القراءة ===\n');

await test('صنف سعر شرائه NULL ⇒ purchasePrice === null (مش صفر)', () => {
  assert.equal(product.purchasePrice, null, 'سعر الشراء اتحوّل لصفر: ' + JSON.stringify(product.purchasePrice));
});
await test('عميل رصيده الافتتاحي NULL ⇒ openingBalance === null (مش صفر)', () => {
  assert.equal(customer.openingBalance, null, 'الرصيد الافتتاحي اتحوّل لصفر: ' + JSON.stringify(customer.openingBalance));
});
// تعديل مصرَّح (١١ ديسمبر): كان الشرط هنا إن NULL افتتاحي = «مجهول». غلط: العمود افتراضي صفره،
// وNULL معناها «ما اتسجّلش» — فحارس `phase4-print-truth` (الحالة النضيفة: مدفوع ٤٠ ومتبقي ٦٠)
// كان بيقع لأن الورقة النضيفة طلعت «غير معروف». المجهول الحقيقي هو **قيمة موجودة مش بتتقري**،
// فالتسمية بتتقاس على نص خربان مخزَّن، والغياب بيفضل صفر.
raw.prepare("UPDATE customers SET opening_balance = 'خربان' WHERE id = (SELECT id FROM customers LIMIT 1)").run();
const backCorrupt = db.loadAllData();
const customerCorrupt = backCorrupt.customers[0];

await test('قيمة افتتاحية موجودة ومش بتتقري ⇒ القارئ بيسمّيها (openingBalanceUnreadable)', () => {
  const info = accounting.collectCustomerUnreadableAmounts(customerCorrupt, backCorrupt);
  assert.equal(info.openingBalanceUnreadable, true, 'الرصيد المجهول مش مسمّى — مطالبة العميل بتختفي بلا إشارة');
});
await test('والرصيد المحسوب ما بيدّعيش إنه كامل (المجهول مستبعد ومسمّى)', () => {
  const balance = accounting.getCustomerBalance(customerCorrupt, backCorrupt);
  const info = accounting.collectCustomerUnreadableAmounts(customerCorrupt, backCorrupt);
  assert.equal(typeof balance, 'number', 'الرصيد مش رقم: ' + balance);
  assert.ok(info.total > 0, 'مفيش أي مبلغ مسمّى كمجهول والرصيد مجهول');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
