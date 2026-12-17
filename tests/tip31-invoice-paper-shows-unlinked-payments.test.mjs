/**
 * tip31 — ورق الفاتورة ما يكدبش على العميل في المدفوع.
 *
 * المقيس: عميل واحد، فاتورة 100.00، وتحصيل 40.00 متسجل من شاشة التحصيلات (بلا `invoiceId`).
 * الورق كان يقول «المدفوع 0.00 · المتبقي 100.00» وكشف العميل يقول «دفع 40 · متبقي 60».
 * السبب: `invoicePrint.ts` كان بيعدّ التحصيلات المرتبطة بالفاتورة بس.
 *
 * **تحديث معلن ١١ ديسمبر ١٧:١٥ (قرار المالك، رفعه المدقق بعد ما قاسه قارئ D):** القاعدة القديمة
 * اللي كان الملف ده بيحرسها — «المرتبط والمش مرتبط بيتجمعوا في مدفوع الفاتورة» — **هي نفسها العيب**:
 * عميل ب٣ فواتير وتحصيل واحد ٥٠٠ كان بياخد ٣ ورقات كل واحدة تقول «مدفوع ٥٠٠»، وفاتورة ١٨٠ وتحصيل
 * غير مربوط ١٠٠٠ كانت تطبع «مسددة». **القاعدة الجديدة:** «المدفوع على الفاتورة» = التحصيلات المربوطة
 * بالفاتورة دي بس، والتحصيل غير المربوط بيتقال في بلوك **حساب العميل** جنب رصيد `getCustomerBalance`.
 * البيانات ما اتغيّرتش؛ العرض بس — والأرقام في الورقين لازم يفضلوا متسقين مع كشف العميل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `tip31-invpaper-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/invoicePrint.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.png': 'empty', '.svg': 'text' }
});
globalThis.window = { electronAPI: {} };
const mod = await import(out);

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const inv = {
  id: 'i1', number: 'INV-001', customerId: 'c1', customerName: 'مزارع النور', date: '2026-12-09', createdAt: '2026-12-09',
  items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 100, total: 100 }],
  subtotal: 100, discount: 0, total: 100, notes: ''
};
const base = {
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' },
  customers: [{ id: 'c1', name: 'مزارع النور', phone: '', address: '', openingBalance: 0, createdAt: '2026-12-01' }],
  products: [], invoices: [inv], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  representatives: [], license: {}, auditLogs: [], trialStart: '2026-12-01'
};
const withCollections = (cols) => ({ ...base, collections: cols });

async function paper(data, forPrint = false) {
  const r = await mod.buildInvoiceSheetHtml(inv, data, { forPrint, pageSize: 'A4' });
  assert.equal(r.ok, true, r.message || '');
  return r.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

test('تحصيل غير مرتبط: مدفوع الفاتورة 0 والمتبقي 100، والحساب بيقول مدفوع 40 ومتبقي 60', async () => {
  const txt = await paper(withCollections([
    { id: 'c-1', receiptNumber: 'R-77', customerId: 'c1', date: '2026-12-10', amount: 40, method: 'نقدي' }
  ]));
  // على الفاتورة: مفيش تحصيل مربوط ⇒ صفر، والمتبقي إجمالي الفاتورة
  assert.ok(/المدفوع على الفاتورة 0\.00/.test(txt), 'مدفوع الفاتورة مش 0: ' + (txt.match(/المدفوع على الفاتورة[^·]{0,40}/) || [''])[0]);
  assert.ok(/المتبقي عليها 100\.00/.test(txt), 'المتبقي على الفاتورة مش 100: ' + (txt.match(/المتبقي عليها[^·]{0,40}/) || [''])[0]);
  // وعلى الحساب: التحصيل غير المربوط داخل، والرصيد من getCustomerBalance
  assert.ok(/حساب العميل: إجمالي 100\.00/.test(txt), 'بلوك الحساب مش موجود: ' + (txt.match(/حساب العميل[^·]{0,60}/) || [''])[0]);
  assert.ok(/مدفوع 40\.00/.test(txt), 'الحساب مش بيقول 40 مدفوع');
  assert.ok(/المتبقي 60\.00/.test(txt), 'الحساب مش بيقول متبقي 60');
  assert.ok(!/المدفوع على الفاتورة 40\.00/.test(txt), 'التحصيل غير المربوط اتحسب على الفاتورة');
});

test('مربوط 10 وغير مربوط 40: الفاتورة 10/90، والحساب 50/50 — كل واحد في مكانه', async () => {
  const txt = await paper(withCollections([
    { id: 'c-1', receiptNumber: 'R-10', invoiceId: 'i1', customerId: 'c1', date: '2026-12-10', amount: 10, method: 'نقدي' },
    { id: 'c-2', receiptNumber: 'R-77', customerId: 'c1', date: '2026-12-10', amount: 40, method: 'نقدي' }
  ]));
  assert.ok(/المدفوع على الفاتورة 10\.00/.test(txt), 'مدفوع الفاتورة مش 10');
  assert.ok(/المتبقي عليها 90\.00/.test(txt), 'المتبقي على الفاتورة مش 90');
  assert.ok(/مرتبط بالفاتورة: 10\.00[^()]*\(#R-10\)/.test(txt), 'سطر المرتبط مش مظبوط');
  assert.ok(/مدفوع 50\.00/.test(txt), 'الحساب مش بيجمع المربوط وغير المربوط');
  assert.ok(/المتبقي 50\.00/.test(txt), 'رصيد الحساب مش 50');
});

test('الفاتورة اللي كل مدفوعها مرتبط: مفيهاش سطر «غير مرتبطة»', async () => {
  const txt = await paper(withCollections([
    { id: 'c-1', receiptNumber: 'R-10', invoiceId: 'i1', customerId: 'c1', date: '2026-12-10', amount: 100, method: 'نقدي' }
  ]));
  assert.ok(/المدفوع على الفاتورة 100\.00/.test(txt));
  assert.ok(/المتبقي عليها 0\.00/.test(txt));
  assert.ok(/المتبقي 0\.00/.test(txt), 'رصيد الحساب مش مسدد');
});

test('تحصيل عميل تاني ما يدخلش في ورق الفاتورة', async () => {
  const txt = await paper(withCollections([
    { id: 'c-9', receiptNumber: 'R-99', customerId: 'c2', date: '2026-12-10', amount: 70, method: 'نقدي' }
  ]));
  assert.ok(/المدفوع على الفاتورة 0\.00/.test(txt), 'تحصيل عميل تاني اتحسب على الفاتورة');
  assert.ok(!/مدفوع 70\.00/.test(txt), 'تحصيل عميل تاني دخل في حساب العميل ده');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}
console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
