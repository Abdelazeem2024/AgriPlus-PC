/**
 * AGP-036 — تعبئة قيم مستندات المندوبين عند الإقلاع ما تعيدش كتابة القيمة المخزّنة
 * =================================================================================
 * العيب المقيس (١٧ ديسمبر): دالة التعبئة عند الإقلاع كانت بتعتبر أي قيمة ناقصة/صفر «ناقصة»
 * وتعيد حسابها من سعر شراء الصنف **النهارده**. يعني مستند استلام اتسجّل بـ٧٠٠ (أو بصفر مقصود)
 * بيتغيّر رقمه على القرص لمجرد إعادة تشغيل البرنامج، وسعر شراء النهارده مش تكلفة يوم الاستلام.
 *
 * القياس: صف مخزّن بالقيمة ٧٠٠ وسعر شراء الصنف النهارده ٩٩٩ ⇒ بعد الإقلاع لازم يفضل ٧٠٠.
 * وصف مخزّن بصفر مقصود ⇒ يفضل صفر.
 *
 * التشغيل: node tests/guard-agp036-boot-keeps-stored-values.test.mjs
 */
const { boot } = await import('./helpers/repro/_harness.mjs');
import assert from 'node:assert/strict';
const b = boot(); const db = b.load('db.cjs'); db.initDatabase();
const now = new Date().toISOString();
const seedOnce = (payload) => {
  const r = db.saveAllData(payload);
  if (r && r.success === false) { try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ } return db.saveAllData(payload); }
  return r;
};
seedOnce({
  customers: [], representatives: [{ id: 'rp1', name: 'مندوب', phone: '', address: '', notes: '', openingBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }],
  // سعر شراء النهارده ٩٩٩ — أي إعادة حساب من سعر الصنف هتبان فوراً
  products: [{ id: 'p1', name: 'صنف', unit: 'عبوة', purchasePrice: 999, salePrice: 1200, minStock: 0, currentStock: 0, createdAt: now, updatedAt: now }],
  invoices: [], collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', companyName: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }, auditLogs: [], trialStart: now
});

// صفوف مخزّنة مباشرة في القاعدة (زي بيانات قديمة/مستوردة): ٧٠٠ لاستلام ٥ وحدات تكلفتها ١٠٠،
// وصفر مقصود لاستلام وحدتين تكلفتهما غير معروفة.
const raw = db.initDatabase();
raw.prepare(`INSERT OR REPLACE INTO stock_receipts (id, representative_id, representative_name, items_json, total_value, paid_amount, date, notes, created_at)
  VALUES (?,?,?,?,?,?,?,?,?)`).run(
  'sr700', 'rp1', 'مندوب',
  JSON.stringify([{ productId: 'p1', productName: 'صنف', quantity: 5, unitCost: 100, total: 500 }]),
  700, 0, '2026-12-02', 'قيمة مخزّنة ٧٠٠', now);
raw.prepare(`INSERT OR REPLACE INTO stock_receipts (id, representative_id, representative_name, items_json, total_value, paid_amount, date, notes, created_at)
  VALUES (?,?,?,?,?,?,?,?,?)`).run(
  'sr0', 'rp1', 'مندوب',
  JSON.stringify([{ productId: 'p1', productName: 'صنف', quantity: 2, unitCost: 0, total: 0 }]),
  0, 0, '2026-12-03', 'صفر مقصود', now);
try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }

let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

console.log('\nAGP-036 — الإقلاع ما يعيدش كتابة قيمة الاستلام');
const d1 = db.loadAllData();
const r700 = (d1.stockReceipts || []).find((r) => r.id === 'sr700');
const r0 = (d1.stockReceipts || []).find((r) => r.id === 'sr0');
console.log('   sr700=' + (r700 && r700.totalValue) + ' · sr0=' + (r0 && r0.totalValue) + ' · سعر شراء النهارده=999');
check('القيمة المخزّنة ٧٠٠ فضلت ٧٠٠ (مش ٥×٩٩٩)', !!r700 && Number(r700.totalValue) === 700, r700 && String(r700.totalValue));
check('الصفر المقصود فضل صفر (مش ٢×٩٩٩)', !!r0 && Number(r0.totalValue) === 0, r0 && String(r0.totalValue));
check('وبنود المستند زي ما هي', !!(r700 && (r700.items || [])[0] && Number(r700.items[0].unitCost) === 100), JSON.stringify(r700 && (r700.items || [])[0]));

// إقلاع تاني: نفس الأرقام (مفيش تراكم/تحوّل مع كل تشغيل)
db.initDatabase();
const d2 = db.loadAllData();
const r700b = (d2.stockReceipts || []).find((r) => r.id === 'sr700');
check('وإقلاع تاني كمان ما غيّرش القيمة', !!r700b && Number(r700b.totalValue) === 700, r700b && String(r700b.totalValue));

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
