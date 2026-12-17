/**
 * tip30-٧ (حكم المالك، 11 ديسمبر): حوار حذف الاستلام آمن.
 *
 * خط الأساس المقيس على 7683bdc4 (electron/main.cjs:419-434): defaultId: 0 يعني Enter = «نعم» =
 * حذف استلام بضاعة، والأزرار «نعم»/«لا» مش «احذف»/«إلغاء»، والنوع question مش warning.
 * وكمان الرسالة كانت ٥٠٧ حرف في نافذة نظام مالهاش تمرير، وفيها «2 فاتورة» و«4 وحدة» بأرقام
 * لاتينية جنب فلوس عربية.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const H = await import(path.join(ROOT, 'tests/helpers/app-context-harness.mjs'));

const product = { id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150, currentStock: 10 };
const line = (o) => ({ productId: 'p1', productName: 'سكر', quantity: 1, price: 0, total: 0, ...o });
const shop = {
  customers: [{ id: 'c1', name: 'عميل', opening_balance: 0 }], representatives: [], products: [product],
  stockReceipts: [{ id: 'R1', number: 'SR-1', date: '2026-12-01', totalValue: 1000, items: [{ productId: 'p1', productName: 'سكر', quantity: 10, unitCost: 100 }] }],
  inventoryLayers: [{ id: 'L2', productId: 'p1', quantity: 10, unitCost: 120, receiptId: 'R0', date: '2026-12-01' }],
  invoices: [
    { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', date: '2026-12-03', total: 300, items: [line({ quantity: 4, price: 150, total: 600, costAtSale: 100 })] },
    { id: 'i2', number: 'INV-2', customerId: 'c1', customerName: 'عميل', date: '2026-12-04', total: 300, items: [line({ quantity: 6, price: 150, total: 900, costAtSale: 100 })] }
  ],
  returns: [], collections: [], payments: [], expenses: [], stockMovements: [], openingInventoryAdjustments: [], representativeReturns: [],
  settings: { name: 'شركة', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: true },
  license: { activated: true, type: 'yearly', machineId: 'M', state: 'valid', canRead: true, canWrite: true }, auditLogs: [], trialStart: '2026-12-01'
};

const m = await H.mountAppProvider({ initialData: shop });
const ok = await m.ctx().deleteStockReceipt('R1');
await m.settle(60);

function payload() {
  const raw = m.confirms[m.confirms.length - 1];
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

await test('الحوار بيتسلم كخطر: danger=true (يعني warning وأزرار «احذف»/«إلغاء» في main.cjs)', () => {
  assert.equal(ok, true, 'الحذف اترفض');
  assert.equal(payload().danger, true, 'payload: ' + JSON.stringify(payload()));
});

await test('الرسالة سؤال قصير (≤ 120 حرف) وبلا فلوس — التفاصيل تحت في detail', () => {
  const p = payload();
  assert.ok(String(p.message).length <= 120, `طول الرسالة ${String(p.message).length}: ${p.message}`);
  assert.ok(!/ج\.م/.test(String(p.message)), 'فلوس في الرسالة القصيرة: ' + p.message);
  assert.ok(/التفاصيل تحت/.test(String(p.message)), 'الرسالة مش بتحوّل للتفاصيل: ' + p.message);
  assert.ok(String(p.detail).includes('ج.م'), 'الفلوس مش في التفاصيل: ' + p.detail);
  assert.ok(String(p.detail).includes('ما سيبقى على الوحدات المباعة'), 'قسم الوحدات مش في التفاصيل');
  assert.ok(String(p.detail).includes('اللي هيبقى مش مفهوم بعد الحذف'), 'قسم اللي هيبقى مش مفهوم مش في التفاصيل');
});

await test('العدد بصيغة عربية: «١٠ وحدات» و«فاتورتان»، ومفيش أرقام لاتينية للكميات', () => {
  const all = `${payload().message}\n${payload().detail}`;
  assert.ok(all.includes('١٠ وحدات'), 'الوحدات مش بصيغة عربية: ' + all);
  assert.ok(all.includes('فاتورتان'), 'عدد الفواتير مش بصيغة عربية: ' + all);
  assert.ok(!/\b\d+ (وحدة|فواتير|فاتورة)\b/.test(all), 'كمية بأرقام لاتينية: ' + all);
});

await test('main.cjs: الافتراضي إلغاء (Enter/Esc مايحذفوش)، وأزرار الخطر بتقول اللي هيحصل', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  const raw = src.slice(src.indexOf("ipcMain.on('show-confirm-sync'"), src.indexOf("ipcMain.handle('print-to-pdf'"));
  const block = raw.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  assert.match(block, /defaultId:\s*1/, 'defaultId مش 1');
  assert.match(block, /cancelId:\s*1/, 'cancelId مش 1');
  assert.match(block, /type:\s*danger\s*\?\s*'warning'/, 'النوع مش warning للخطر');
  assert.match(block, /buttons:\s*danger\s*\?\s*\['احذف',\s*'إلغاء'\]/, 'الأزرار مش «احذف»/«إلغاء»');
  assert.match(block, /detail:/, 'detail مش مستخدم');
  assert.ok(!/defaultId:\s*0/.test(block), 'لسه فيه defaultId: 0');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed ? 1 : 0);
