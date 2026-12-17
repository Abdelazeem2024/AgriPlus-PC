/**
 * حارس التوجيه: ٢٠ سؤال محل طبيعي — كل واحد لازم يروح نيته الصح أو رفض أمين.
 *
 * **ممنوع** السقوط على نية قريبة بإجابة واثقة. «مش فاهم» و«ميزة غير مسجلة» أمينين،
 * و«قائمة مديونين» رداً على سؤال نقدية مش أمين — ده اللي الحارس بيمنعه.
 *
 * حالة الشجرة عند كتابة الحارس: **أحمر بالقصد** (٣ حالات) — البند `todo-01M9JPZQHJ94QPJG6HFZN6PVZK`.
 * الكاتب يصلّح، والحارس يخضّر، ولو رجع أي سقوط على نية قريبة يرجع أحمر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const out = path.join(os.tmpdir(), `agri-routing-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/aiEngine.ts'))};`, resolveDir: path.resolve('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out
});
const { understandAndExecute } = await import(pathToFileURL(out).href);
try { fs.unlinkSync(out); } catch { /* ignore */ }

const NOW = new Date(2026, 11, 11, 12, 0, 0);
const prod = (id, name, stock, sale) => ({
  id, name, tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
  purchasePrice: 10, salePrice: sale, minStock: 5, currentStock: stock, category: 'insecticide',
  notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const cust = (id, name, bal) => ({
  id, name, phone: '010000000' + id, address: '', region: '', notes: '', status: 'active',
  openingBalance: bal, createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const rep = { id: 'r1', name: 'مندوب الشركة', phone: '0111', region: '', notes: '', status: 'active', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const inv = (id, custId, total, date) => ({
  id, invoiceNumber: id, customerId: custId, customerName: 'أحمد محمد', representativeId: '', date,
  items: [{ id: id + '-l1', productId: 'p1', productName: 'صنف عشرين', quantity: 2, unitPrice: 20, total: 40 }],
  subtotal: total, discount: 0, total, paid: 0, remaining: total, paymentMethod: 'cash',
  createdAt: date, updatedAt: date
});
const DATA = {
  customers: [cust('1', 'أحمد محمد', 300), cust('3', 'سعيد حسن', 40)],
  representatives: [rep],
  products: [prod('p0', 'صنف صفر', 0, 20), prod('p1', 'صنف عشرين', 20, 20), prod('p2', 'صنف تمانين', 80, 20)],
  invoices: [inv('INV-1', '1', 300, '2026-12-10'), inv('INV-2', '3', 40, '2026-12-11')],
  collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};
const ask = (q) => understandAndExecute(q, DATA, { now: NOW });
const REFUSALS = ['unknown', 'unsupported_feature'];

// [السؤال, النوايا المقبولة, السبب]
const CASES = [
  ['اصناف عليها فلوس', REFUSALS, 'غامض: بضاعة اتباعت بفلوس؟ ⇒ رفض أمين مقبول'],
  ['مين عليهم فلوس', ['customers_with_debt'], 'مديونية'],
  ['العملاء اللي عليهم فلوس', ['customers_with_debt'], 'مديونية'],
  ['كام بعت النهاردة', ['sales_summary'], 'مبيعات اليوم'],
  ['مبيعات الشهر', ['sales_summary'], 'مبيعات الشهر'],
  ['ارباحي كام', ['profit_summary'], 'أرباح'],
  ['الاصناف اللي خلصت', ['low_stock'], 'نفد المخزون'],
  ['ايه اللي محتاج اطلبه', REFUSALS, 'قائمة إعادة طلب: الشاشة مش موجودة ⇒ رفض أمين مقبول، والمطلوب عدم الكذب'],
  ['مخزون صنف عشرين', ['product_stock'], 'رصيد صنف'],
  ['كام عندي من صنف تمانين', ['product_stock'], 'رصيد صنف'],
  ['المندوبين اللي عليهم فلوس', ['all_reps_balances'], 'أرصدة المندوبين'],
  ['كام تحصيل النهاردة', ['collections_summary'], 'تحصيلات'],
  ['فواتير امبارح', ['sales_summary'], 'مبيعات أمس'],
  ['مين اشترى اكتر', ['top_customers'], 'ترتيب العملاء — `top_customers` منفّذة وشغالة'],
  ['الصنف الاكثر مبيعا', ['top_selling_products'], 'ترتيب الأصناف'],
  ['كام خسارتي', ['profit_summary'], 'أرباح'],
  ['عملاء مشتروش من شهر', ['late_customers'], 'عملاء خاملون — `late_customers` منفّذة'],
  ['مرتجعات الشهر', ['returns_summary'], 'مرتجعات'],
  ['رصيد الخزنة', ['unsupported_feature'], 'مفيش دفتر خزينة ⇒ رفض أمين (ده السلوك المرجعي)'],
  ['كام فلوس في الدرج', ['unsupported_feature'], 'سؤال نقدية — نفس حكم «رصيد الخزنة» بالحرف']
];

for (const [q, ok, why] of CASES) {
  await test(`«${q}» ⇒ ${ok.join(' أو ')} — ${why}`, () => {
    const r = ask(q);
    assert.ok(ok.includes(r.intent),
      `راح لـ«${r.intent}»${r.title ? ' («' + r.title + '»)' : ''} — المتوقع ${ok.join(' أو ')}`);
  });
}

// حارس على الحارس: مفيش سقوط على نية قريبة لمجرد إن فيها «فلوس»
await test('ضابط: «فلوس» لوحدها مش دليل مديونية', () => {
  const r = ask('كام فلوس');
  assert.ok(REFUSALS.includes(r.intent),
    `«كام فلوس» ⇒ ${r.intent} («${r.title}») — كلمة «فلوس» لوحدها بترمي على مديونين`);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed ? 1 : 0);
