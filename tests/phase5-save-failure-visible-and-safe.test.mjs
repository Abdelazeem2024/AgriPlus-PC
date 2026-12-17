/**
 * صنف ٣ + صنف ٢ مع بعض: «الحفظ فشل» — إيه اللي الموظف بيشوفه، وإيه اللي بيفضل في البرنامج؟
 *
 * العيب اللي بيمنعه: زرار الحفظ بيسيب الشاشة في حالة غلط — فاتورة في الذاكرة والقاعدة فاضية،
 * أو رسالة «تعذّر» بلا خطوة تالية، أو سكوت خالص.
 *
 * المقاس: مخزن التطبيق الحقيقي + الهيكل (Layout) اللي فيه بانر الخطأ، و`dbSave` بيرجّع فشل.
 */
import assert from 'node:assert/strict';
import { mountApp } from './helpers/appcontext-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const data = {
  products: [{ id: 'p1', name: 'صنف أ', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 10, salePrice: 20, minStock: 5, currentStock: 100, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
  customers: [{ id: 'c1', name: 'أحمد محمد', phone: '01000000000', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
  representatives: [], invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};
const inv = {
  customerId: 'c1', customerName: 'أحمد محمد', representativeId: '', date: '2026-12-11',
  items: [{ id: 'l1', productId: 'p1', productName: 'صنف أ', quantity: 1, unitPrice: 20, total: 20 }],
  subtotal: 20, discount: 0, total: 20, paymentMethod: 'cash'
};

let calls = 0;
const ctx = await mountApp({
  data,
  page: 'components/Layout',
  electronAPI: { dbSave: async () => { calls++; return { success: false, error: 'تعذّر الحفظ — القرص ممتلئ' }; } }
});
await ctx.flush(300);

const ok = await ctx.app().addInvoice(inv, 0);
await ctx.flush(500);
const text = (ctx.window.document.getElementById('root').textContent || '').replace(/\s+/g, ' ').trim();

await test('١) الحفظ فشل ⇒ العملية بترجّع فشل والقاعدة اتنادت فعلاً', () => {
  assert.equal(ok, false, 'addInvoice رجّع نجاح والحفظ فشل');
  assert.ok(calls >= 1, 'مفيش أي محاولة حفظ — الرفض جه من مكان تاني');
});

// ملاحظة: جربت تأكيد «مفيش فاتورة وهمية في الذاكرة» وشيلت الرجوع من `persist`
// (AppContext:424) — والتأكيد فضل أخضر، لأن `data` ما بيتغيّرش أصلاً قبل نجاح الحفظ.
// يعني التأكيد مش قابل للكسر بالمسار ده، فاتشال بدل ما يبقى حارس شكله حارس.
// اللي بيتقاس بدله: إن العملية بترجّع فشل (تأكيد ١) وإن الشاشة بتقول السبب والخطوة (٣ و٤).

await test('٣) الموظف بيشوف سبب الفشل بالنص', () => {
  assert.ok(text.includes('تعذّر حفظ آخر تعديل'), 'مفيش بانر حفظ فاشل: ' + text.slice(0, 200));
  assert.ok(text.includes('القرص ممتلئ'), 'البانر مش بيقول السبب اللي رجع من القاعدة');
});

await test('٤) ومع السبب فيه خطوة تالية (زرار إعادة)', () => {
  assert.ok(text.includes('إعادة محاولة الحفظ'), 'رسالة بلا خطوة تالية — الموظف مش عارف يعمل إيه');
});

// ١١ ديسمبر (كسر القارئ A): التأكيد ٤ كان بيقيس **نص** الزرار — فزرار ما بيعملش حاجة بيعدّي.
// القياس التنفيذي: بندوس الزرار ونتأكد إن `dbSave` اتنادى تاني (العدّاد بقى ٢).
await test('٥) زرار «إعادة محاولة الحفظ» بيعيد المحاولة فعلاً', async () => {
  const root = ctx.window.document.getElementById('root');
  const btn = Array.from(root.querySelectorAll('button'))
    .find((b) => (b.textContent || '').replace(/\s+/g, ' ').includes('إعادة محاولة الحفظ'));
  assert.ok(btn, 'مفيش زرار إعادة محاولة الحفظ في الشاشة');
  const before = calls;
  btn.dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true }));
  await ctx.flush(600);
  assert.ok(calls > before, `الزرار ما ناداش الحفظ — العدّاد فضل ${calls}`);
  assert.equal(calls, before + 1, `الزرار نادى الحفظ ${calls - before} مرة بدل مرة واحدة`);
});

await ctx.unmount();

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed ? 1 : 0);
