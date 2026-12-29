/**
 * 1.7.56 بنود N1–N9: سقف تحصيل واحد، حذف تحصيل يغطي ردًا، تسعير مرتجع
 * مندوب من طبقاته، تكلفة مركّبة بسقف الكمية، Number خام، تسريب دعوة/جهاز،
 * خرائط مساعد، مرتجعات بلا جلب كل البنود، حذف منتج سالب.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

let checks = 0;
const ok = (cond, label) => { checks++; assert.ok(cond, label); };
const read = (f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

const collections = read('src/pages/Collections.tsx');
ok(collections.includes('سقف واحد وسؤال واحد'), 'N1 سؤال واحد في شاشة التحصيلات');
ok(!collections.includes("if (!invoiceId && !appConfirm(`التحصيل ده مش مربوط بفاتورة — هيتسجل دفعة على الحساب للعميل «${customer.name}». تحب تحفظ؟`)) return;\n    const overpay"),
  'N1 لا تأكيد عدم ربط قبل بوابة المستحق');

const ctx = read('src/store/AppContext.tsx');
ok(ctx.includes('يترك الردّ بلا غطاء') || ctx.includes('يسيب الردّ بلا غطاء'), 'N2 منع حذف تحصيل يغطي ردًا');
ok(ctx.includes('repKnownLayers({ ...cur, inventoryLayers: baseLayers }, r.representativeId, r.date)') && read('src/lib/repReturnPricing.ts').includes('طبقة بلا هوية استلام معروفة'), 'N3 تسعير مرتجع المندوب من طبقاته والمجهول يدوي');
ok(ctx.includes('رصيده سالب') && ctx.includes('سوِّ العجز الأول'), 'N9 منع حذف منتج برصيد سالب');

const accounting = read('src/lib/accounting.ts');
ok(accounting.includes('تكلفة السطر المركّب'), 'N4 سقف كمية السطر المركّب');

for (const f of ['src/pages/CustomerReturns.tsx', 'src/pages/CustomerStatement.tsx', 'src/pages/Dashboard.tsx',
  'src/pages/EditInvoice.tsx', 'src/pages/Expenses.tsx', 'src/pages/Reports.tsx']) {
  const src = read(f);
  ok(!/Number\([^)]*(\.total\b|\.amount\b|discount|refundAmount|subtotal)/.test(src.replace(/amountRead\.value|priceRead\.value/g, '').replace(/^\s*\/\/.*$/gm, '')),
    `N5 لا Number خام مالي في ${f}`);
}

const archive = read('electron/backupArchive.cjs');
ok(archive.includes('sanitizedShare'), 'N6 المنقّح بلا كود دعوة');
const db = read('electron/db.cjs');
ok(db.includes("'inviteCode'") && db.includes("'deviceId'"), 'N6 تجريد دعوة/جهاز في JSON المنقّح');

const ai = read('src/lib/ai/queryExecutor.ts');
ok(ai.includes('invoiceById') && !ai.includes('data.invoices.find(inv => inv.id === ret.invoiceId)'), 'N7 خريطة فواتير في المساعد');
ok(ai.includes('unreadableSet'), 'N7 مجموعة بدل includes التربيعية');

const app = read('src/App.tsx');
ok(app.includes('path="/customer-returns" element={<CustomerReturns />}'), 'N8 المرتجعات بلا بوابة كل البنود');

console.log(`guard-1756-n-items: ${checks} فحص ناجح`);
