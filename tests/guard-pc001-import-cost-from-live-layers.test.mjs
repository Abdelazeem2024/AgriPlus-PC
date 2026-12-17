/**
 * PC-001 (١٥ ديسمبر): استيراد ملف JSON **مش جايبه طبقات** (أو جايبه `[]`) على جهاز عنده طبقات
 * كان بيعدّي إعادة التخصيص بطبقات فاضية ⇒ كل سطور البيع «تكلفة غير معروفة» رغم إن التكلفة
 * موجودة على الجهاز. الحارس بيدخل من نفس دالة الاستيراد اللي الشاشة بتناديها.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules/.tmp', `pc001-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export { importFromJSONAsync } from ${JSON.stringify(path.join(ROOT, 'src/db/storage.ts'))};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime']
});

// بيئة المتصفح اللي storage.ts بيتوقعها
const store = new Map();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ style: {} }), body: { appendChild() {} } };

const LIVE = {
  customers: [{ id: 'c1', name: 'عميل' }],
  products: [{ id: 'p1', name: 'صنف', currentStock: 5, purchasePrice: 100, salePrice: 200 }],
  invoices: [], collections: [], returns: [], representativeReturns: [], payments: [],
  stockReceipts: [{ id: 'rc1', date: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z', items: [{ productId: 'p1', quantity: 5, unitCost: 100 }], totalValue: 500, paidAmount: 0 }],
  inventoryLayers: [{ id: 'rc1::2026-12-10::100', productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'rc1', date: '2026-12-10' }],
  openingInventoryDocs: [], openingInventoryAdjustments: [], stockMovements: [], auditLogs: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م' },
  license: { activated: true, type: 'permanent', machineId: 'A' }, trialStart: '2026-12-01'
};

// الملف المستورد: فاتورة بيع بلا `costAtSale`، ومفيش طبقات جواه خالص
const IMPORTED = {
  customers: LIVE.customers, products: LIVE.products,
  invoices: [{
    id: 'inv1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-11',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 200, total: 400 }],
    subtotal: 400, discount: 0, total: 400, paidAmount: 0, createdAt: '2026-12-11T09:00:00.000Z'
  }],
  collections: [], returns: [], representativeReturns: [], payments: [], stockReceipts: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [], stockMovements: [], auditLogs: [],
  settings: LIVE.settings, license: LIVE.license, trialStart: LIVE.trialStart
};

let written = null;
globalThis.electronAPI = {
  dbLoad: async () => ({ success: true, data: LIVE }),
  dbPrepareImportJson: async (json) => ({ success: true, data: JSON.parse(json), warnings: [] }),
  dbImportJson: async (json) => { written = JSON.parse(json); return { success: true }; },
  dbSave: async () => ({ success: true }),
  showMessageSync: () => {}, showConfirmSync: () => true
};

const { importFromJSONAsync } = await import(out);

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const res = await importFromJSONAsync(JSON.stringify(IMPORTED));
console.log('  نتيجة الاستيراد:', JSON.stringify({ success: res.success, message: String(res.message || '').slice(0, 80) }).slice(0, 200));
assert.ok(written, 'الاستيراد ما وصلش لكتابة (written = null): ' + JSON.stringify(res).slice(0, 200));
const line = ((written.invoices || [])[0] || {}).items[0] || {};
console.log('  سطر الفاتورة بعد الاستيراد:', JSON.stringify({ costAtSale: line.costAtSale, costUnknown: line.costUnknown }));
// `costAtSale` تكلفة **الوحدة** (الطبقة ١٠٠ للوحدة) — إجمالي تكلفة السطر ٢ × ١٠٠ = ٢٠٠
eq('١) تكلفة الوحدة معروفة من طبقات الجهاز (١٠٠)', Number(line.costAtSale), 100);
eq('١ب) وإجمالي تكلفة السطر ٢٠٠', Number(line.costAtSale) * Number(line.quantity), 200);
eq('٢) ومش موسومة «غير معروفة»', line.costUnknown === true, false);
eq('٣) والجداول اللي جت من الجهاز للحساب ما اتكتبتش في الحمولة', (written.inventoryLayers || []).length, 0);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail > 0 ? 3 : 0);
