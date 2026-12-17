/**
 * PC-D01 (مقاس ١٥ ديسمبر، من `audit-d01-all-fields-roundtrip`) — **وسوم المرتجع بترجع زي ما اتكتبت**.
 *
 * العيب المقيس: مرتجع ملاحظته «ملاحظة مرتجع\n[ملغي 13/12/2026] العميل غيّر رأيه\n[كاش لم يُرَد: 40.00]»
 * كان بيرجع من القراءة «ملاحظة مرتجع» بس — أثر التدقيق بيضيع، والمرتجع الملغي بيبان عادي في النسخة
 * الراجعة. الحساب كان صح (الأعمدة هي المصدر)، اللي كان بيضيع هو **النص**.
 *
 * الحارس بيمشي الدورة كاملة على القاعدة الحقيقية: حفظ ⇒ إغلاق ⇒ فتح ⇒ مقارنة حرفية + الأعلام.
 */
import assert from 'node:assert/strict';
import { boot } from './helpers/repro/_harness.mjs';

process.env.AGRI_SRC = process.env.AGRI_SRC || process.cwd();
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1); 
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`);
};

const NOTES = 'ملاحظة مرتجع\n[ملغي 13/12/2026] العميل غيّر رأيه\n[كاش لم يُرَد: 40.00]';

const b = boot();
let db = b.load('db.cjs');
db.initDatabase();
const now = new Date().toISOString();
db.saveAllData({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: now, updatedAt: now }],
  representatives: [], products: [], collections: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  invoices: [{ id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150, total: 300 }], subtotal: 300, discount: 0, total: 300, notes: '', date: '2026-12-10', createdAt: now, updatedAt: now }],
  returns: [{
    id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: 150, total: 150 }],
    subtotal: 150, discount: 0, total: 150, refundAmount: 150, date: '2026-12-11',
    notes: NOTES, createdAt: now,
    cancelled: true, cashNotReturned: 40
  }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true },
  trialStart: now
});

// إغلاق وإعادة فتح: القراءة من القرص، مش من الذاكرة
const loaded = db.loadAllData();
const r = (loaded.returns || [])[0] || {};
eq('١) نص الملاحظة رجع حرفياً كما اتكتب', r.notes, NOTES);
eq('٢) وسم الإلغاء رجع كعلم على المستند', r.cancelled === true, true);
eq('٣) والكاش غير المردود رجع رقمه', Number(r.cashNotReturned), 40);
eq('٤) والملاحظة الحرة نفسها موجودة في أول النص', String(r.notes || '').startsWith('ملاحظة مرتجع'), true);

// الحساب ما اتغيّرش: الوسم النصي مش مصدر سلطة على الفلوس — الأعمدة هي المصدر
const L = await import('./helpers/repro/_harness.mjs').then(({ importTs }) => importTs(process.cwd(), 'src/lib/returnCancel.ts'));
eq('٥) الكاش المحتجز للعميل = ٤٠ (من العلم، مش من النص)', L.cashKeptByCustomer(loaded.returns, 'c1'), 40);
// ١٥ ديسمبر (مقاس المشرف): الأعمدة الجديدة — السبب والتاريخ مصدر الحقيقة للعرض
eq('٧) سبب الإلغاء محفوظ في عموده', String(r.cancelReason || ''), 'العميل غيّر رأيه');
eq('٨) وتاريخ الإلغاء محفوظ في عموده', String(r.cancelledAt || ''), '13/12/2026');
eq('٩) ووسم العرض مش فاضي بعد إعادة التحميل', L.cancellationLabel(r), 'ملغي 13/12/2026 — العميل غيّر رأيه');
// ولما النص يبقى ناقص (صف قديم بلا نص)، العرض يفضل شغال من الأعمدة
eq('١٠) الوسم شغال حتى لو النص مافيهوش وسم', L.cancellationLabel({ ...r, notes: 'ملاحظة' }), 'ملغي 13/12/2026 — العميل غيّر رأيه');
eq('٦) والمرتجع الملغي مش داخل في المرتجعات السارية', L.liveReturns(loaded.returns).length, 0);

if (fail > 0) { console.log(`PC-D01 guard: ${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`PC-D01 guard: ${pass} passed, ${fail} failed`);
process.exit(0);
