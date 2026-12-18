/**
 * محاكاة موحّدة 1.7.43 — مصفوفة إدخال/تعديل/حذف/إلغاء عبر الجداول المرتبطة
 * بنموذج مستقل (بذرة ثابتة)، فوق محاكاة يوم العمل والمراجع المستقل الموجودتين.
 * كل عملية: حفظ كامل ثم مقارنة مجاميع SQL (فواتير/تحصيلات/مصروفات/مرتجعات حية)
 * بالنموذج. عكسيًا: مبالغ فاسدة ووسم مكرر يُرفضان والمجاميع لا تتحرك.
 * قطع الكهرباء/الختم المعلق في guard-band-b1، والمسح بكلمة سر في audit-pc039b،
 * والاستيراد الفاسد في حراس الاستيراد — لا تكرار هنا.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'sim-1743' });
const live = () => db.liveDatabase();
const REPLACE = ['customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments', 'expenses'];
const OLD = '2026-11-02T09:15:00.000Z';
const DAY = '2026-11-02';

let checks = 0, failed = 0;
function eq(name, got, want) {
  checks++;
  if (got !== want) { failed++; console.log('  ✗', name, 'متوقع', want, 'مقاس', got); }
}

// بذرة ثابتة (LCG) — نفس التسلسل كل تشغيل
let seed = 1743;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (n) => Math.floor(rnd() * n);

const model = { invoices: new Map(), collections: new Map(), expenses: new Map(), returns: new Map() };
let seq = 0;
function payload() {
  const p = basePayload();
  p.invoices = [...model.invoices.values()];
  p.collections = [...model.collections.values()];
  p.expenses = [...model.expenses.values()];
  p.returns = [...model.returns.values()];
  p.__replaceTables = [...REPLACE];
  return p;
}
function sums() {
  const q = (sql) => Number(live().prepare(sql).get().n);
  return {
    inv: q('SELECT COALESCE(SUM(total),0) AS n FROM invoices'),
    col: q('SELECT COALESCE(SUM(amount),0) AS n FROM collections'),
    exp: q('SELECT COALESCE(SUM(amount),0) AS n FROM expenses'),
    ret: q("SELECT COALESCE(SUM(total),0) AS n FROM returns WHERE COALESCE(cancelled_at,'') = ''")
  };
}
function modelSums() {
  const s = (m, f) => [...m.values()].reduce((a, x) => a + f(x), 0);
  return {
    inv: s(model.invoices, x => x.total),
    col: s(model.collections, x => x.amount),
    exp: s(model.expenses, x => x.amount),
    ret: s(model.returns, x => x.status === 'cancelled' ? 0 : x.total)
  };
}
function verify(step) {
  const a = sums(), b = modelSums();
  eq(step + ' فواتير', a.inv, b.inv);
  eq(step + ' تحصيلات', a.col, b.col);
  eq(step + ' مصروفات', a.exp, b.exp);
  eq(step + ' مرتجعات حية', a.ret, b.ret);
  // رصيد العميل عبر الأسطح: فواتير − تحصيلات − مرتجعات حية
  eq(step + ' رصيد مشتق', a.inv - a.col - a.ret, b.inv - b.col - b.ret);
}

const OPS = 60;
for (let i = 0; i < OPS; i++) {
  const kind = pick(7);
  seq++;
  if (kind === 0 || model.invoices.size === 0) {
    const total = 50 + pick(20) * 10;
    model.invoices.set('inv' + seq, {
      id: 'inv' + seq, number: 'INV-SIM-' + seq, customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: total, total, costAtSale: 40 }],
      subtotal: total, discount: 0, total, notes: '', date: DAY, createdAt: OLD, updatedAt: OLD
    });
  } else if (kind === 1) {
    const amount = 10 + pick(30) * 5;
    model.collections.set('col' + seq, { id: 'col' + seq, customerId: 'c1', customerName: 'مزارع تجريبي', amount, invoiceId: '', date: DAY, notes: '', createdAt: OLD });
  } else if (kind === 2) {
    const amount = 5 + pick(20) * 5;
    model.expenses.set('exp' + seq, { id: 'exp' + seq, category: 'نقل', amount, date: DAY, notes: '', createdAt: OLD, updatedAt: OLD });
  } else if (kind === 3) {
    const total = 20 + pick(10) * 10;
    model.returns.set('ret' + seq, {
      id: 'ret' + seq, number: 'RET-SIM-' + seq, customerId: 'c1', customerName: 'مزارع تجريبي', invoiceId: '',
      items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitPrice: total, total }],
      total, refundAmount: 0, status: 'completed', date: DAY, notes: '', createdAt: OLD, updatedAt: OLD
    });
  } else if (kind === 4) { // تعديل فاتورة
    const ids = [...model.invoices.keys()]; const id = ids[pick(ids.length)];
    const inv = model.invoices.get(id); const total = 50 + pick(20) * 10;
    model.invoices.set(id, { ...inv, total, subtotal: total, items: [{ ...inv.items[0], unitPrice: total, total }] });
  } else if (kind === 5) { // حذف تحصيل أو مصروف
    const m = rnd() < 0.5 && model.collections.size ? model.collections : model.expenses;
    if (m.size) m.delete([...m.keys()][pick(m.size)]);
  } else { // إلغاء مرتجع
    const liveRets = [...model.returns.values()].filter(r => r.status !== 'cancelled');
    if (liveRets.length) { const r = liveRets[pick(liveRets.length)]; model.returns.set(r.id, { ...r, status: 'cancelled', cancelledAt: OLD, cancelReason: 'محاكاة' }); }
  }
  const res = db.saveAllData(payload());
  eq('عملية ' + i + ' حفظ ناجح', res.success, true);
  if (!res.success) console.log('   ', res.error);
  verify('عملية ' + i);
}

// ── عكسي: فاسد لا يحرّك رقمًا ──
const before = sums();
{
  const p = payload();
  p.expenses = [...p.expenses, { id: 'bad1', category: 'نقل', amount: null, date: DAY, notes: '', createdAt: OLD, updatedAt: OLD }];
  eq('مصروف null مرفوض', db.saveAllData(p).success, false);
}
{
  const p = payload();
  p.collections = [...p.collections, { id: 'bad2', customerId: 'c1', customerName: 'x', amount: '150-200', invoiceId: '', date: DAY, notes: '', createdAt: OLD }];
  eq('تحصيل نصي فاسد مرفوض', db.saveAllData(p).success, false);
}
{
  const p = payload();
  const dup = { ...p.invoices[0], id: 'dup-inv', syncOpId: 'same-op' };
  p.invoices = p.invoices.map((x, i) => i === 0 ? { ...x, syncOpId: 'same-op' } : x).concat([dup]);
  eq('وسم مزامنة مكرر مرفوض', db.saveAllData(p).success, false);
}
const after = sums();
eq('المجاميع ثابتة بعد الفاسد فواتير', after.inv, before.inv);
eq('المجاميع ثابتة بعد الفاسد تحصيلات', after.col, before.col);
eq('المجاميع ثابتة بعد الفاسد مصروفات', after.exp, before.exp);
eq('المجاميع ثابتة بعد الفاسد مرتجعات', after.ret, before.ret);

console.log(`\nمحاكاة موحدة 1.7.43: عمليات ${OPS} · فحوص ${checks} · فاشل ${failed}`);
assert.equal(failed, 0);
