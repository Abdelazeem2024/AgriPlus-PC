/**
 * tip30-mب — فاتورة من غير طبقات: إمتى سعر شراء الصنف يبقى تكلفة البيع فعلاً؟
 *
 * حكم المالك (10 ديسمبر): سعر الشراء المقروء **وقت البيع** شرعي، لأن البيع بيتسجّل في يومه.
 * فاتورة بتاريخ ماضي مش «وقت بيع»: سعر الصنف النهاردة إعداد على الصنف، مش تكلفة يومها.
 * الفرعان:
 *   أ) فاتورة بتاريخ ماضي بلا طبقات ⇒ التكلفة مجهولة (0 + costUnknown)، مش سعر النهاردة.
 *   ب) فاتورة النهاردة بلا طبقات ⇒ سعر الشراء (حكم المالك زي ما هو).
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const TODAY = new Date().toLocaleDateString('en-CA');
const PAST = '2026-12-05';
const product = { id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 250, salePrice: 400, currentStock: 100, minStock: 0 };

const dataFor = () => ({
  customers: [{ id: 'c1', name: 'مزارع', phone: '', openingBalance: 0 }],
  products: [product],
  invoices: [], inventoryLayers: [],
  representatives: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [],
  payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' }
});

async function sell(date) {
  const mounted = await mountAppProvider({ initialData: dataFor() });
  const ok = await mounted.ctx().addInvoice({
    customerId: 'c1', customerName: 'مزارع', date,
    items: [{ id: 'l1', productId: 'p1', productName: 'مبيد', quantity: 4, unitPrice: 400, total: 1600 }],
    subtotal: 1600, discount: 0, total: 1600, notes: ''
  });
  assert.equal(ok, true, 'البيع فشل');
  const calls = Array.isArray(mounted.saveCalls) ? mounted.saveCalls : [];
  const inv = calls.length ? (calls[calls.length - 1].invoices || [])[0] : (mounted.ctx().data.invoices || [])[0];
  return inv.items[0];
}

await test('فاتورة بتاريخ ماضي بلا طبقات: التكلفة مجهولة مش سعر شراء النهاردة', async () => {
  const line = await sell(PAST);
  assert.equal(Number(line.costAtSale), 0, 'التكلفة ' + line.costAtSale + ' — المفروض 0 (مجهولة) مش 250 (سعر النهاردة)');
  assert.equal(line.costUnknown, true, 'السطر ما اتوسمش مجهول — يعني الرقم هيتقرا تكلفة معروفة');
});

await test('فاتورة النهاردة بلا طبقات: سعر الشراء هو تكلفة وقت البيع (حكم المالك 10 ديسمبر)', async () => {
  const line = await sell(TODAY);
  assert.equal(Number(line.costAtSale), 250, 'التكلفة ' + line.costAtSale + ' — المفروض 250 في نفس يوم البيع');
  assert.ok(!line.costUnknown, 'السطر اتوسم مجهول في نفس يوم البيع');
});

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed ? 1 : 0);
