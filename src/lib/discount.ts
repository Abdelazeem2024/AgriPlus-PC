/**
 * AG-P2-D: توزيع خصم الفاتورة على سطورها مرة واحدة بأكبر باقي.
 *
 * العيب المقيس: المرتجع كان يحسب حصته من الخصم لكل مرتجع على حدة ويقرّبها قرشين، فثلاثون سطراً
 * بمئة وخصم 5.00 ترجع 2,994.90 بدل 2,995.00 — العميل يخسر 0.10 بعد ما يرجع كل حاجة.
 * القاعدة: الخصم يُقسَّم على السطور بالقروش (أكبر باقي) مرة واحدة لكل فاتورة، ولكل وحدة نصيبها،
 * فالمرتجع يرد إجمالي سطره ناقص نصيبه من الخصم، وإرجاع كل السطور يرد إجمالي الفاتورة بالضبط.
 */

import { roundMoney } from './utils';

export interface InvoiceLineLike {
  productId?: string;
  productName?: string;
  quantity: number;
  unitPrice: number;
  total?: number;
  /** نصيب السطر من الخصم بالقروش — يُختم وقت إنشاء الفاتورة ويُقرأ عند المرتجع */
  discountSharePi?: number;
}

export interface LineDiscountAllocation {
  index: number;
  /** إجمالي السطر بالقروش */
  grossPi: number;
  /** نصيب السطر من الخصم بالقروش */
  sharePi: number;
  /** نصيب الوحدة الواحدة بالقروش (الحد الأدنى) */
  unitBasePi: number;
  /** عدد وحدات في السطر تحمل قرشاً زائداً */
  unitExtraCount: number;
}

// AG-P2-M84: القروش بتتقرّب بقاعدة المال نفسها (نصف بعيد عن الصفر)
const toPi = (v: number) => Math.round(roundMoney(Number(v)) * 100);
const fromPi = (pi: number) => Math.round(pi) / 100;

/** إجمالي السطر: المخزَّن إن كان رقماً، وإلا حاصل الضرب */
function lineGrossPi(item: InvoiceLineLike): number {
  const stored = Number(item && item.total);
  if (Number.isFinite(stored)) return toPi(stored);
  return toPi((Number(item && item.quantity) || 0) * (Number(item && item.unitPrice) || 0));
}

/**
 * يوزّع خصم الفاتورة على سطورها بالقروش بأكبر باقي، ثم على وحدات كل سطر.
 * مجموع الأنصبة يساوي الخصم بالقروش بالضبط (أو إجمالي السطور إن كان الخصم أكبر منه).
 */
export function allocateDiscountByLine(items: readonly InvoiceLineLike[], discount: number): LineDiscountAllocation[] {
  const list = Array.isArray(items) ? items : [];
  const gross = list.map(lineGrossPi);
  const totalGrossPi = gross.reduce((s, g) => s + g, 0);
  const wantedPi = Math.max(0, toPi(Number(discount) || 0));
  const discountPi = Math.min(wantedPi, totalGrossPi);

  const shares = new Array(list.length).fill(0);
  if (list.length > 0 && totalGrossPi > 0 && discountPi > 0) {
    const raw = gross.map(g => (discountPi * g) / totalGrossPi);
    const floors = raw.map(r => Math.floor(r));
    let left = discountPi - floors.reduce((s, f) => s + f, 0);
    const order = raw
      .map((r, i) => ({ i, frac: r - Math.floor(r), gross: gross[i] }))
      .sort((a, b) => (b.frac - a.frac) || (b.gross - a.gross) || (a.i - b.i));
    for (let k = 0; k < floors.length; k++) shares[k] = floors[k];
    for (let k = 0; left > 0 && k < order.length; k++) { shares[order[k].i] += 1; left -= 1; }
    // باقٍ لا يُوزَّع إلا لو كان عدد السطور صفراً — لا يحدث، لكن لا نترك قرشاً يضيع
    for (let k = 0; left > 0; k = (k + 1) % order.length) { shares[order[k].i] += 1; left -= 1; }
  }

  return list.map((item, i) => {
    const qty = Math.max(0, Number(item && item.quantity) || 0);
    const sharePi = shares[i];
    const unitBasePi = qty > 0 ? Math.floor(sharePi / qty) : 0;
    const unitExtraCount = qty > 0 ? sharePi % qty : 0;
    return { index: i, grossPi: gross[i], sharePi, unitBasePi, unitExtraCount };
  });
}

/**
 * نصيب أول n وحدة من سطر بالقروش: الأساس لكل وحدة، والقرش الزائد للوحدات الأولى.
 * تراكمي: F(b) - F(a) هو نصيب الوحدات من a إلى b، وF(كل الكمية) = نصيب السطر بالضبط،
 * فمجموع مرتجعات متتالية لسطر واحد يساوي نصيبه ولا يتجاوز ولا ينقص.
 */
export function cumulativeShare(allocation: LineDiscountAllocation, units: number): number {
  const n = Math.max(0, Number(units) || 0);
  return n * allocation.unitBasePi + Math.min(n, allocation.unitExtraCount);
}

/**
 * توزيع صافي السطر (إجماليه ناقص نصيبه من الخصم) على وحداته بالقروش، تراكمياً:
 * F(x) = floor(صافي السطر × x / الكمية). F(الكمية) = صافي السطر بالضبط،
 * فنصفتا سطر واحد تجمعان صافيه (49.91 + 49.92 = 99.83) ولا تزيدان قرشاً.
 */
export function cumulativeLineNetPi(allocation: LineDiscountAllocation, units: number, lineQty: number): number {
  const qty = Math.max(0, Number(lineQty) || 0);
  const netPi = Math.max(0, allocation.grossPi - allocation.sharePi);
  if (qty <= 0) return 0;
  const x = Math.max(0, Math.min(qty, Number(units) || 0));
  if (x >= qty) return netPi;
  return Math.floor((netPi * x) / qty + 1e-9);
}

/** حصة الخصم لسطر بالقروش — المختمة على السطر إن وُجدت، وإلا من التوزيع المحسوب */
function allocationForLine(invoiceItems: readonly InvoiceLineLike[], allocations: LineDiscountAllocation[], idx: number): LineDiscountAllocation {
  const stamped = Number((invoiceItems[idx] as any).discountSharePi);
  if (!Number.isFinite(stamped)) return allocations[idx];
  const qty = Math.max(0, Number(invoiceItems[idx].quantity) || 0);
  const sharePi = Math.round(stamped);
  return {
    index: idx,
    grossPi: lineGrossPi(invoiceItems[idx]),
    sharePi,
    unitBasePi: qty > 0 ? Math.floor(sharePi / qty) : 0,
    unitExtraCount: qty > 0 ? sharePi % qty : 0
  };
}

/**
 * استهلاك كمية من سطور الفاتورة بالترتيب: نفس الصنف ونفس سعر الوحدة، سطراً بعد سطر،
 * فلا تبتلع عشرة أسطر متطابقة حصة سطر واحد (30 سطراً متطابقة = 30 حصة، لا 30 مرة حصة السطر الأول).
 */
function consumeLines(
  invoiceItems: readonly InvoiceLineLike[],
  returnedByLine: Record<string, number>,
  productId: string | undefined,
  unitPi: number,
  quantity: number
): { idx: number; before: number; take: number }[] {
  const out: { idx: number; before: number; take: number }[] = [];
  let left = Math.max(0, Number(quantity) || 0);
  // ١٢ ديسمبر (المحاكاة على الزيب): الصنف الواحد ممكن يكون على أكتر من سطر بسعرين مختلفين،
  // والمرتجع سطر واحد بكمية بتغطي السطرين بسعر واحد — وده **ممكن من الشاشة** (`CustomerReturns.tsx`
  // بتختار الصنف من كل الأصناف وبتسمح بتعديل السعر والكمية، والحد الأعلى للكمية مجموع المباع
  // للصنف على كل سطوره). كان الاستهلاك بيطابق السعر بس، فالسطر التاني بيتحسب بصفر والمحل يخسر
  // صافيه. الصح: الأولوية لسطر بنفس السعر، وبعدين باقي الكمية من سطور نفس الصنف — **بصافي كل
  // وحدة من سطرها**.
  const consumePass = (strictPrice: boolean) => {
    for (let idx = 0; idx < invoiceItems.length && left > 1e-9; idx++) {
      const it = invoiceItems[idx];
      if (it.productId !== productId) continue;
      if (strictPrice && toPi(Number(it.unitPrice) || 0) !== unitPi) continue;
      const qty = Math.max(0, Number(it.quantity) || 0);
      const before = Math.max(0, Number(returnedByLine[String(idx)]) || 0);
      const free = qty - before;
      if (free <= 1e-9) continue;
      const take = Math.min(free, left);
      out.push({ idx, before, take });
      returnedByLine[String(idx)] = before + take;
      left -= take;
    }
  };
  consumePass(true);
  consumePass(false);
  return out;
}

/** نصيب وحدات من سطر بالقروش، مع معرفة ما سبق إرجاعه من نفس السطر */
export function shareForRange(allocation: LineDiscountAllocation, alreadyReturned: number, quantity: number): number {
  const a = Math.max(0, Number(alreadyReturned) || 0);
  const b = a + Math.max(0, Number(quantity) || 0);
  return cumulativeShare(allocation, b) - cumulativeShare(allocation, a);
}

/**
 * إجمالي المرتجع الصافي لفاتورة: لكل بند مرحَّع إجماليه ناقص نصيب وحداته من الخصم.
 * إرجاع كل السطور يعطي إجمالي الفاتورة (المجموع الفرعي ناقص الخصم) بالضبط.
 */
/**
 * AGP-061 (مقاس المشرف ١١:٢٠): المرتجعات السارية على فاتورة، **باستثناء** المرتجع اللي بيتعدّل.
 *
 * الستور كان بيستثنيه والمعاينة لأ — فالمحل يشوف «المتبقي ٠» والدرج يسجّل ٩٠. القاعدة واحدة
 * في مكان واحد، والشاشتين والستور بيقروا منها.
 */
export function priorReturnsForInvoice<T extends { id?: unknown; invoiceId?: unknown }>(
  returns: T[],
  invoiceId: unknown,
  exceptReturnId?: unknown
): T[] {
  const inv = String(invoiceId || '');
  const except = String(exceptReturnId || '');
  return (returns || []).filter((r) => {
    if (!r || String((r as any).invoiceId || '') !== inv) return false;
    if (except && String((r as any).id || '') === except) return false;
    return true;
  });
}

export function netReturnTotalForInvoice(
  invoiceItems: readonly InvoiceLineLike[],
  discount: number,
  returnedItems: readonly { productId?: string; unitPrice?: number; quantity: number; total?: number }[],
  /** ما سبق إرجاعه من كل سطر في مرتجعات سابقة لنفس الفاتورة (بالمفتاح: فهرس السطر) */
  alreadyReturnedByLine: Record<string, number> = {}
): { netPi: number; grossPi: number; discountPi: number } {
  const allocations = allocateDiscountByLine(invoiceItems, discount);
  const ledger: Record<string, number> = { ...(alreadyReturnedByLine || {}) };
  let netPi = 0;
  // ١٢ ديسمبر: الإجمالي بيتحسب من **سطور الفاتورة اللي اتستهلكت** (كل وحدة بسعر سطرها)، مش من
  // سعر بند المرتجع. لما السعرين يختلفوا كان الإجمالي المعروض يطلع من سعر المرتجع والخصم
  // = max(0, إجمالي − صافي) يطلع صفراً، فالشاشة تعرض «خصم ٠» وصافي أكبر من الإجمالي
  // (مقاس: إجمالي ٧٥٠، خصم ٠، صافي ٨٧٠ — والصافي هو الصح). الصافي ما اتغيّرش هنا خالص.
  let grossPi = 0;
  for (const ret of returnedItems || []) {
    const qty = Math.max(0, Number(ret && ret.quantity) || 0);
    if (qty <= 0) continue;
    const retUnit = toPi(Number(ret && ret.unitPrice) || 0);
    const parts = consumeLines(invoiceItems, ledger, ret.productId, retUnit, qty);
    for (const part of parts) {
      const alloc = allocationForLine(invoiceItems, allocations, part.idx);
      const lineQty = Math.max(0, Number(invoiceItems[part.idx].quantity) || 0);
      // صافي السطر يوزَّع على وحداته بالقروش تراكمياً: نصف + نصف = صافي السطر بالضبط
      netPi += cumulativeLineNetPi(alloc, part.before + part.take, lineQty) - cumulativeLineNetPi(alloc, part.before, lineQty);
      const lineUnitPi = toPi(Number(invoiceItems[part.idx].unitPrice) || 0);
      grossPi += toPi(part.take * (lineUnitPi / 100));
    }
  }
  return { netPi: Math.max(0, netPi), grossPi, discountPi: Math.max(0, grossPi - netPi) };
}

/**
 * كم سبق إرجاعه من كل سطر فاتورة، من المرتجعات السابقة المرتبطة بها.
 * المفتاح فهرس السطر، والقيمة الكمية المرتجعة منه.
 */
export function alreadyReturnedByLine(
  invoiceItems: readonly InvoiceLineLike[],
  previousReturns: readonly { items?: readonly { productId?: string; unitPrice?: number; quantity: number }[] }[]
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const ret of previousReturns || []) {
    for (const item of (ret && ret.items) || []) {
      const unit = toPi(Number(item && item.unitPrice) || 0);
      consumeLines(invoiceItems, out, item.productId, unit, Math.max(0, Number(item && item.quantity) || 0));
    }
  }
  return out;
}

/**
 * حارس التوزيع: مجموع الأنصبة المختمة = خصم الفاتورة بالقروش، وإلا خطأ صريح بالأرقام.
 * لا يُترك التوزيع يعتمد على اختبار خارجي — القاعدة تُفحص عند كل إنشاء فاتورة.
 */
export function assertDiscountSharesSum(invoiceItems: readonly InvoiceLineLike[], discount: number): void {
  const allocations = allocateDiscountByLine(invoiceItems, discount);
  const sum = allocations.reduce((s2, a) => s2 + a.sharePi, 0);
  const wanted = Math.min(toPi(Number(discount) || 0), allocations.reduce((s2, a) => s2 + a.grossPi, 0));
  if (sum !== wanted) {
    throw new Error(`توزيع الخصم غير متوازن: مجموع الحصص ${sum} قرشاً والخصم ${wanted} قرشاً`);
  }
}
