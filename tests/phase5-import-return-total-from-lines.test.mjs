/**
 * الاستيراد ما يقبلش مرتجع إجماليه مش مطابق لسطوره بلا كلمة.
 * ==========================================================
 * تدقيق عدائي (١١ ديسمبر): ملف فيه مرتجع سطوره 200 وإجماليه 300 ⇒ دخل كما هو، ورصيد العميل
 * طلع −30 بدل +70، وتحذيرات الاستيراد فاضية. الفاتورة كانت بتتصلّح من سطورها والمرتجع لأ.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const { db } = loadDbModule({ tag: 'imp-return' });
db.initDatabase();
const base = basePayload();
const payload = {
  ...base,
  // تحصيلات القاعدة الأساسية بتشاور على فاتورة مش في الملف ⇒ الاستيراد يرفض بالاسم (صح)
  collections: [],
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', openingBalance: 0, status: 'active', createdAt: '2026-12-01', updatedAt: '2026-12-01' }],
  products: [{ id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'كيس', category: '', currentStock: 10, minStock: 0, salePrice: 100, purchasePrice: 50, createdAt: '2026-12-01', updatedAt: '2026-12-01' }],
  invoices: [{
    id: 'i9', number: 'INV-9', customerId: 'c1', customerName: 'عميل', date: '2026-12-01',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, total: 200 }],
    subtotal: 200, discount: 0, total: 200, notes: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
  }],
  returns: [{
    id: 'ret1', invoiceId: 'i9', customerId: 'c1', customerName: 'عميل', date: '2026-12-01',
    notes: '', createdAt: '2026-12-01T00:00:00.000Z', total: 300, totalCost: 160, refundAmount: 0,
    items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 100, unitCost: 80, total: 200 }]
  }]
};

console.log('\n=== إجمالي المرتجع من سطوره عند الاستيراد ===\n');

// التست بيكتب القاعدة مباشرة قبل الاستيراد ⇒ الختم بيتغيّر، والاستيراد بيرفض التعديل الخارجي (صح).
// إعادة ختم من باب المنتج قبل القياس عشان نقيس الاستيراد مش الختم.
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
const res = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });

test('٠) الاستيراد نجح', () => {
  assert.equal(res.success, true, 'الاستيراد فشل: ' + (res.error || res.message));
});

test('١) الإجمالي المخزَّن بقى من السطور (200) مش 300', () => {
  const row = db.initDatabase().prepare("SELECT total FROM returns WHERE id = 'ret1'").get();
  assert.equal(Number(row.total), 200, 'الإجمالي المخزَّن ' + row.total);
});

test('٢) والفرق اتسمّى في تحذيرات الاستيراد بالرقمين', () => {
  const text = (res.warnings || []).join(' | ');
  assert.match(text, /مرتجع إجماليه المخزَّن مش مطابق لسطوره/, 'مفيش تحذير: ' + text.slice(0, 300));
  assert.match(text, /300\.00/);
  assert.match(text, /200\.00/);
});

test('٣) والتصحيح متسجّل في نتيجة الاستيراد (مش صامت)', () => {
  const fixes = res.returnTotalCorrections || [];
  assert.equal(fixes.length, 1, 'عدد التصحيحات ' + fixes.length);
  assert.equal(fixes[0].stored, 300);
  assert.equal(fixes[0].derived, 200);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
