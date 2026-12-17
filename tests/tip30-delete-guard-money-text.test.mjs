/**
 * tip30-٥ (حكم المالك، 10 ديسمبر): جملة السماح في حارس الحذف بتطبع فلوس — تتطبع زي كل أسطح
 * الفلوس (منزلتين وعملة)، والفرق بيتقال بالكلام مش بإشارة سالبة.
 *
 * خط الأساس المقيس على cc9dd942: «...تكلفتها المسجّلة 480 (120 للوحدة)، وتكلفة الدفعات الباقية
 * 96.67 للوحدة — الفرق 93.33.» — بلا منزلتين وبلا عملة، و«الفرق» بإشارة مبهَمة.
 */
import assert from 'node:assert/strict';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { mountAppProvider } = await import(path.join(ROOT, 'tests/helpers/app-context-harness.mjs'));

const products = [{ id: 'p1', name: 'سكر', unit: 'عبوة', purchasePrice: 100, salePrice: 150, currentStock: 12 }];
const shop = {
  customers: [{ id: 'c1', name: 'عميل', opening_balance: 0 }],
  representatives: [], products,
  stockReceipts: [
    { id: 'R1', number: 'SR-1', date: '2026-12-01', totalValue: 1000, items: [{ productId: 'p1', productName: 'سكر', quantity: 10, unitCost: 100 }] },
    { id: 'R2', number: 'SR-2', date: '2026-12-02', totalValue: 480, items: [{ productId: 'p1', productName: 'سكر', quantity: 4, unitCost: 120 }] }
  ],
  inventoryLayers: [
    { id: 'L0', productId: 'p1', quantity: 2, unitCost: 80, receiptId: 'OPEN', date: '2026-12-01' },
    { id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'R1', date: '2026-12-01' },
    { id: 'L2', productId: 'p1', quantity: 0, unitCost: 120, receiptId: 'R2', date: '2026-12-02' }
  ],
  openingInventoryDocs: [{ id: 'o1', status: 'approved', date: '2026-12-01', items: [{ productId: 'p1', productName: 'سكر', quantity: 5, unitCost: 80 }] }],
  invoices: [], returns: [], collections: [], payments: [], expenses: [], stockMovements: [],
  openingInventoryAdjustments: [], representativeReturns: [],
  settings: { name: 'شركة', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: true },
  license: { activated: true, type: 'yearly', machineId: 'M', state: 'valid', canRead: true, canWrite: true },
  auditLogs: [], trialStart: '2026-12-01'
};

const m = await mountAppProvider({ initialData: shop });
const ok = await m.ctx().deleteStockReceipt('R2');
await m.settle(60);
const confirmText = m.confirms[0] || '';

test('الحذف المسموح بيعرض حواراً', () => {
  assert.equal(ok, true, 'الحذف ما تمّش: ' + JSON.stringify(m.alerts));
  assert.ok(confirmText.includes('حذف استلام بضاعة'), 'نص الحوار: ' + confirmText);
});

test('كل مبلغ في الحوار بمنزلتين وعملة', () => {
  const soldLine = confirmText.split('\n').find(l => l.includes('سبق بيعها')) || '';
  assert.ok(soldLine, 'سطر الوحدات المباعة مش موجود: ' + confirmText);
  // ٤ وحدات × ١٢٠ = 480.00 ج.م، والدفعات الباقية 100.00 للوحدة
  // المواصفة النافذة (دالة فلوس واحدة، tip30-20): أرقام لاتينية، منزلتين دايماً، والعملة بعد مسافة.
  assert.match(soldLine, /480\.00 ج\.م/, 'المبلغ المسجّل: ' + soldLine);
  assert.match(soldLine, /120\.00 ج\.م للوحدة/, 'تكلفة الوحدة: ' + soldLine);
  // الطبقات الباقية: L0 ٢×٨٠ + L1 ١٠×١٠٠ = ١١٦٠ على ١٢ وحدة → 96.67 للوحدة
  assert.match(soldLine, /96\.67 ج\.م للوحدة/, 'تكلفة الدفعات الباقية: ' + soldLine);
});

test('الفرق بيتقال بالكلام مش بإشارة سالبة', () => {
  const soldLine = confirmText.split('\n').find(l => l.includes('سبق بيعها')) || '';
  assert.ok(!/الفرق\s*[-−]/.test(soldLine), 'إشارة سالبة في الفرق: ' + soldLine);
  assert.match(soldLine, /المسجّلة أعلى من تكلفة الدفعات الباقية بـ93\.33 ج\.م/, 'جملة الفرق: ' + soldLine);
});

test('الحوار بيقول اللي هيبقى مش مفهوم: فواتير متأثرة ومبلغ وورقة', () => {
  assert.match(confirmText, /اللي هيبقى مش مفهوم بعد الحذف/, 'قسم الأثر مش موجود: ' + confirmText);
  assert.match(confirmText, /مش هيبقى مفهوم على ورقة تكلفة المبيعات/, 'الورق مش مذكور: ' + confirmText);
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed === 0 ? 0 : 1);
