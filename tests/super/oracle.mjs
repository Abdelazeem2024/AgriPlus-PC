/**
 * مرجع مستقل (أوراكل) لحساب قيمة المخزون بالـFIFO — **من المستندات فقط** (استلامات، أول المدة،
 * مرتجعات عميل، مرتجعات مندوب، فواتير)، ومش بيقرأ جدول الطبقات خالص.
 * السبب: كل الأعطال اللي لقيتها في التقييم كانت في **العلاقة بين الطبقات والمستندات** (إعادة ترقيم
 * `receiptId`، طبقة مسحوقة بمتوسط، استلام بيتضاف مرتين). فمقارنة البرنامج بنفسه مش كافية — لازم
 * رقم محسوب من برّه بلا طبقات.
 * الحدود المعروفة: طبقة بلا مستند (استيراد قديم/مرتجع بلا سجل) مش داخلة هنا.
 */
import { libs } from './build.mjs';
const L = libs();
const day = (d) => String(d || '').slice(0, 10);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function fifoFromDocs(s, asOfDate = '', boundary = 'end') {
  const cut = day(asOfDate);
  const inScope = (d) => {
    const dd = day(d);
    if (!cut) return true;
    if (!dd) return true;
    return boundary === 'start' ? dd < cut : dd <= cut;
  };
  const ev = [];
  const push = (date, kind, productId, qty, cost, key) => {
    const q = Number(qty) || 0;
    if (!productId || !(q > 0)) return;
    ev.push({ date: day(date), kind, productId: String(productId), qty: q, cost: Number(cost) || 0, key: String(key || '') });
  };
  for (const r of s.stockReceipts || []) for (const it of r.items || []) push(r.date, 'in', it.productId, it.quantity, it.unitCost, 'r:' + r.id);
  for (const d of s.openingInventoryDocs || []) {
    if (d.status && d.status !== 'approved') continue;
    for (const it of d.items || []) push(d.date, 'in', it.productId, it.quantity, it.unitCost, 'o:' + d.id);
  }
  for (const ret of s.returns || []) {
    if (L.isCancelledReturn ? L.isCancelledReturn(ret) : (ret.cancelledAt || ret.status === 'cancelled' || ret.canceled === true)) continue;
    // نفس عُرف البرنامج: الكمية القابلة للاستعادة والوحدة تُقرأ من سطر المرتجع (costAtSale)،
    // مش من unitCost — عشان الأوراكل يقيس الطبقات مش يخترع عُرفاً تانياً.
    for (const it of ret.items || []) {
      const q = L.restorableQuantityOf ? L.restorableQuantityOf(it) : it.quantity;
      const cost = L.restoreCostOf ? L.restoreCostOf(it).cost : it.unitCost;
      push(ret.date, 'in', it.productId, q, cost, 'ret:' + ret.id);
    }
  }
  for (const rr of s.representativeReturns || []) for (const it of rr.items || []) push(rr.date, 'out', it.productId, it.quantity, 0, 'rr:' + rr.id);
  for (const inv of s.invoices || []) {
    if (inv.dataDamaged === true) continue;
    for (const it of inv.items || []) push(inv.date, 'out', it.productId, it.quantity, 0, 'i:' + inv.id);
  }
  ev.sort((a, b) => (a.date || '').localeCompare(b.date || '')
    || (a.kind === b.kind ? a.key.localeCompare(b.key) : (a.kind === 'in' ? -1 : 1)));
  const queues = new Map();
  // عجز سابق: بيع بتاريخ أقدم من الاستلام اللي غطّاه. البرنامج بيسجّل البيع ويكمّل من أول استلام
  // بعده، فالمرجّع لازم يعمل نفس الحاجة — وإلا بيطلّع كل الوارد كأنه لم يُبع (عيب أداتي، مش عيب برنامج).
  const owed = new Map();
  for (const e of ev) {
    if (!inScope(e.date)) continue;
    const q = queues.get(e.productId) || [];
    if (e.kind === 'in') {
      let qty = e.qty;
      const o = owed.get(e.productId) || 0;
      if (o > 0) {
        const fill = Math.min(o, qty);
        qty -= fill;
        owed.set(e.productId, o - fill);
      }
      if (qty > 1e-6) q.push({ qty, cost: e.cost });
    } else {
      let left = e.qty;
      while (left > 1e-6 && q.length) {
        const h = q[0];
        const take = Math.min(h.qty, left);
        h.qty -= take; left -= take;
        if (h.qty <= 1e-6) q.shift();
      }
      if (left > 1e-6) owed.set(e.productId, (owed.get(e.productId) || 0) + left);
    }
    queues.set(e.productId, q);
  }
  let value = 0, units = 0, unknown = 0;
  const byProduct = {};
  for (const [pid, q] of queues) {
    let v = 0, u = 0;
    for (const it of q) { if (it.qty <= 1e-6) continue; if (!(it.cost > 0)) { unknown += it.qty; continue; } v += it.qty * it.cost; u += it.qty; }
    value += v; units += u; byProduct[pid] = { units: r2(u), value: r2(v) };
  }
  return { value: r2(value), units: r2(units), unknown, byProduct };
}

/** المبيعات بالـFIFO من المستندات — لتقفيل المعادلة الرباعية بشكل مستقل. */
export function fifoCostOfSales(s, fromDate = '', toDate = '') {
  const from = day(fromDate), to = day(toDate);
  const ev = [];
  const push = (date, kind, productId, qty, cost, key) => {
    const q = Number(qty) || 0;
    if (!productId || !(q > 0)) return;
    ev.push({ date: day(date), kind, productId: String(productId), qty: q, cost: Number(cost) || 0, key: String(key || '') });
  };
  for (const r of s.stockReceipts || []) for (const it of r.items || []) push(r.date, 'in', it.productId, it.quantity, it.unitCost, 'r:' + r.id);
  for (const d of s.openingInventoryDocs || []) { if (d.status && d.status !== 'approved') continue; for (const it of d.items || []) push(d.date, 'in', it.productId, it.quantity, it.unitCost, 'o:' + d.id); }
  for (const ret of s.returns || []) { if (L.isCancelledReturn ? L.isCancelledReturn(ret) : (ret.cancelledAt || ret.status === 'cancelled' || ret.canceled === true)) continue; for (const it of ret.items || []) { const q = L.restorableQuantityOf ? L.restorableQuantityOf(it) : it.quantity; const cost = L.restoreCostOf ? L.restoreCostOf(it).cost : it.unitCost; push(ret.date, 'in', it.productId, q, cost, 'ret:' + ret.id); } }
  for (const rr of s.representativeReturns || []) for (const it of rr.items || []) push(rr.date, 'out', it.productId, it.quantity, 0, 'rr:' + rr.id);
  for (const inv of s.invoices || []) { if (inv.dataDamaged === true) continue; for (const it of inv.items || []) push(inv.date, 'out', it.productId, it.quantity, 0, 'i:' + inv.id); }
  ev.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.kind === b.kind ? a.key.localeCompare(b.key) : (a.kind === 'in' ? -1 : 1)));
  const queues = new Map();
  let cogs = 0;
  for (const e of ev) {
    const q = queues.get(e.productId) || [];
    if (e.kind === 'in') q.push({ qty: e.qty, cost: e.cost, key: e.key });
    else {
      let left = e.qty;
      while (left > 1e-6 && q.length) {
        const h = q[0];
        const take = Math.min(h.qty, left);
        const inside = (!from || e.date >= from) && (!to || e.date <= to);
        if (inside) cogs += take * h.cost;
        h.qty -= take; left -= take;
        if (h.qty <= 1e-6) q.shift();
      }
    }
    queues.set(e.productId, q);
  }
  return r2(cogs);
}
