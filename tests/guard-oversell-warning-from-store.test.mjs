/**
 * تحذير «البيع أكتر من المخزون» من الستور لكل المسارات (قرار المشرف ١٥ ديسمبر).
 *
 * المقاس قبل الإصلاح: التحذير كان في `NewInvoice.tsx` بس، فأي مسار تاني (المزامنة · المساعد)
 * بيبيع بالسالب **في صمت**. الحساب بقى في `addInvoice` — مصدر واحد.
 * القياس هنا على الستور مباشرة **بلا بوابة شاشة**، وبنفس نص التحذير (المتاح/المطلوب/الفرق).
 *
 * + وسم `costUnknown` على استلام تكلفته صفر (كان بيتخزن بلا وسم، والقارئ يقول «غير معروف»).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
const libOut = path.join(ROOT, 'node_modules', '.tmp', `oversell-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(libOut), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { getStockReceiptValueBreakdown } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: libOut, logLevel: 'silent'
});
const LIB = await import(libOut);

const D = '2026-12-01';
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const seed = {
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: D, updatedAt: D }],
  representatives: [{ id: 'rep1', name: 'مندوب أ', phone: '', region: '', createdAt: D, updatedAt: D }],
  products: [
    { id: 'p1', name: 'مبيد', unit: 'كجم', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 3, createdAt: D, updatedAt: D },
    { id: 'p2', name: 'سماد بلا سعر', unit: 'كجم', minStock: 0, currentStock: 0, createdAt: D, updatedAt: D }
  ],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [
    { id: 'l1', productId: 'p1', quantity: 3, unitCost: 100, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: D },
    { id: 'l2', productId: 'p2', quantity: 5, unitCost: 0, receiptId: 'r1', date: '2026-11-01', seq: 2, createdAt: D }
  ],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};

const m = await mountAppProvider({ initialData: seed });
await m.settle(120);
m.alerts.length = 0;

// ١) بيع ٥ من متاح ٣ — **بلا بوابة شاشة** (مسار المزامنة/المساعد)
const okSale = await m.ctx().addInvoice({
  customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 150, total: 750 }],
  subtotal: 750, discount: 0, total: 750, date: D, notes: ''
}, 0);
await m.settle(150);

const alertText = m.alerts.join(' \n ');
const stockAfter = Number((m.ctx().data.products || []).find((p) => p.id === 'p1')?.currentStock || 0);

eq('١) البيع الزيادة مسموح (قرار المالك)', !!okSale, true);
eq('٢) والمخزون بقى سالب ٢', stockAfter, -2);
eq('٣) والتحذير ظهر على المسار غير الشاشي', m.alerts.length > 0, true);
eq('٤) والتحذير بيسمّي المتاح', /المتاح/.test(alertText), true);
eq('٥) وبيسمّي الفرق', /الفرق/.test(alertText), true);

// ٢) استلام بـunitCost صفر
m.alerts.length = 0;
const okReceipt = await m.ctx().addStockReceipt({
  representativeId: '', representativeName: '', supplierName: 'مورد', date: D,
  items: [{ productId: 'p2', productName: 'سماد بلا سعر', quantity: 5, unitCost: 0 }],
  paidAmount: 0
});
await m.settle(150);

const data = m.ctx().data;
const rec = (data.stockReceipts || []).slice(-1)[0] || {};
const recItem = (rec.items || [])[0] || {};
const breakdown = LIB.getStockReceiptValueBreakdown(rec, data.products || []);

eq('٦) الاستلام اتسجل', !!okReceipt, true);
// متوسط ١٤ (قرار المالك): الصفر الصريح هدية معروفة، والصفر العاري/الفراغ مجهول.
eq('٧) والمستند مش موسوم مجهول (هدية صريحة)', { costUnknown: rec.costUnknown === true }, { costUnknown: false });
eq('٨) والسطر موسوم صفر معروف', recItem.costKnownZero === true && recItem.costUnknown !== true, true);
eq('٩) والقيمة الرسمية صفر معروف (مش مجهولة)', breakdown.value, 0);


// ٣) بوابة الفاتورة (سقف ٥٠٬٠٠٠) من مسار غير شاشي — كانت في الشاشة بس
m.alerts.length = 0;
const okBig = await m.ctx().addInvoice({
  customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 400, unitPrice: 150, total: 60000 }],
  subtotal: 60000, discount: 0, total: 60000, date: D, notes: ''
}, 0);
await m.settle(150);
const bigAlerts = m.alerts.join(' \n ');
eq('١٠) فاتورة ٦٠٬٠٠٠ من المزامنة: التنبيه ظهر (مش صفر)', m.alerts.length > 0, true);
eq('١١) والتنبيه بيتكلم عن السقف', /أكبر من/.test(bigAlerts), true);
eq('١٢) والفاتورة اتحفظت (تحذير واستمرار زي قرار المالك)', !!okBig, true);

// ٤) ومدفوع أكبر من الإجمالي من نفس المسار
m.alerts.length = 0;
await m.ctx().addInvoice({
  customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 150, total: 150 }],
  subtotal: 150, discount: 0, total: 150, date: D, notes: ''
}, 300);
await m.settle(150);
eq('١٣) مدفوع ٣٠٠ على فاتورة ١٥٠: تنبيه ظهر', m.alerts.length > 0, true);

console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل\n`);
process.exit(fail > 0 ? 1 : 0);
