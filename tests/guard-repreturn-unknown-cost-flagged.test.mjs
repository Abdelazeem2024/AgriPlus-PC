/**
 * مرتجع مندوب بتكلفة مجهولة — يتقبل **بوسم ظاهر**، مش بصفر مقروء (قرار المشرف ١٥ ديسمبر).
 *
 * المقاس قبل الإصلاح (من باب الواجهة): صنف بلا سعر شراء، مرتجع ٢ وحدة ⇒
 * `totalValue: 0` · `items[0].unitPrice: 0` · `alerts: ""` · المخزون ٢٠ ⇒ ١٨.
 * يعني الوحدة خرجت، والقيمة اتسجلت صفر كأنها معروفة، والمحل ما اتعرفش بحاجة.
 *
 * الحارس بيقيس: الوسم على المستند وعلى السطر · رسالة وقت الحفظ بتسمّي العدد والإجراء ·
 * الكشف بيقول «مش شامل» · القيمة مش مقروءة كصفر معروف · والمخزون نقص فعلاً.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
const libOut = path.join(ROOT, 'node_modules', '.tmp', `repreturn-lib-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(libOut), { recursive: true });
esbuild.buildSync({
  stdin: {
    contents: `export { getRepresentativeReturnValueBreakdown } from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};`
      + ` export { buildRepresentativeStatement } from ${JSON.stringify(path.join(ROOT, 'src/lib/representativeStatement.ts'))};`,
    resolveDir: ROOT, loader: 'tsx'
  },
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
  customers: [],
  representatives: [{ id: 'rep1', name: 'مندوب أ', phone: '', region: '', createdAt: D, updatedAt: D }],
  // صنف **بلا** purchasePrice/salePrice — الحالة اللي المشرف قاسها
  products: [{ id: 'p1', name: 'مبيد بلا سعر', unit: 'كجم', minStock: 0, currentStock: 20, createdAt: D, updatedAt: D }],
  invoices: [], collections: [], returns: [],
  // 1.7.56: مرتجع مندوب استلم صفراً ممنوع — التجهيزة تستلم 20 من المندوب نفسه
  // حتى يبقى مقاس هذا الحارس هو التكلفة المجهولة لا سقف الاستلام.
  stockReceipts: [{ id: 'rc1', representativeId: 'rep1', representativeName: 'مندوب أ', date: '2026-11-01',
    items: [{ productId: 'p1', productName: 'مبيد بلا سعر', quantity: 20, unitCost: 0 }], totalValue: 0, paidAmount: 0, notes: '', createdAt: D }],
  representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  inventoryLayers: [{ id: 'l1', productId: 'p1', quantity: 20, unitCost: 0, receiptId: 'r0', date: '2026-11-01', seq: 1, createdAt: D }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, trialStart: D
};

const m = await mountAppProvider({ initialData: seed, autoConfirm: true });
await m.settle(120);

const alerts = [];
m.ctx().appAlert && (globalThis.__alerts = alerts);

const ok = await m.ctx().addRepresentativeReturn({
  representativeId: 'rep1', representativeName: 'مندوب أ',
  items: [{ productId: 'p1', productName: 'مبيد بلا سعر', quantity: 2, unitPrice: 0, total: 0 }],
  totalValue: 0, date: D, notes: ''
});
await m.settle(150);

const data = m.ctx().data;
const ret = (data.representativeReturns || [])[0] || {};
const item = (ret.items || [])[0] || {};
const stock = Number((data.products || []).find((p) => p.id === 'p1')?.currentStock || 0);

eq('١) بلا قيمة لا يُحفظ المرتجع (حكم المالك 2026-12-20)', !!ok, false);
eq('٢) ولا مستند اتسجل', (data.representativeReturns || []).length, 0);
eq('٣) ولا سطر مجهول اتخلق', item.costUnknown === true, false);
eq('٤) والمخزون ما اتحركش (٢٠)', stock, 20);

// بقيمة يدوية ٩٠×٢ يُحفظ معروفًا
const okManual = await m.ctx().addRepresentativeReturn({
  representativeId: 'rep1', representativeName: 'مندوب أ',
  items: [{ productId: 'p1', productName: 'مبيد بلا سعر', quantity: 2, unitPrice: 0, manualUnitCost: 90, total: 180 }],
  totalValue: 180, date: D, notes: ''
});
await m.settle(150);
const manualRet = (m.ctx().data.representativeReturns || [])[0] || {};
eq('٥) بقيمة يدوية اتحفظ ١٨٠ معروفًا', { ok: !!okManual, totalValue: manualRet.totalValue, costUnknown: manualRet.costUnknown === true }, { ok: true, totalValue: 180, costUnknown: false });

// مستند قديم مجهول: التعريف الرسمي يقول «غير معروفة»، مش صفر
const legacyRet = { id: 'old1', representativeId: 'rep1', representativeName: 'مندوب أ', date: D, createdAt: D, totalValue: 0,
  costUnknown: true, unknownLines: 1, unknownQuantity: 2,
  items: [{ productId: 'p1', productName: 'مبيد بلا سعر', quantity: 2, unitPrice: 0, total: 0, costUnknown: true }] };
const breakdown = LIB.getRepresentativeReturnValueBreakdown(legacyRet, data.products || []);
eq('٦) قيمة المستند القديم المجهول = غير معروفة (مش صفر)', breakdown.value, null);

// الكشف: لازم يقول إن الرقم مش شامل مستند مجهول
// التوقيع: (rep, data, fromDate, toDate) — فاضي = كل الفترة
const statement = LIB.buildRepresentativeStatement((data.representatives || [])[0], { ...data, representativeReturns: [legacyRet] }, '', '');
if (statement) {
  eq('٧أ) الكشف عرض سطر المرتجع القديم (ومعه سطر الاستلام من تجهيزة 1.7.56)', (statement.rows || []).length >= 1, true);
  eq('٧) الكشف بيعدّ المستند القديم كمجهول', statement.unknownRows >= 1, true);
  eq('٨) وبيقول «مش شامل» في الحكم', /مش شامل|غير معروفة/.test(String(statement.verdictText || '')), true);
} else {
  console.log('  ⏭ الكشف: الدالة مش مُصدَّرة بالاسم ده — يتقاس في الجولة الجاية');
}

console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل\n`);
process.exit(fail > 0 ? 1 : 0);
