import type {
  Customer,
  Invoice,
  Return,
  Product,
  InventoryLayer,
  StockReceipt,
  RepresentativeReturn,
  Payment,
  Collection,
  CustomerSettlement
} from '../types';
import { generateId, roundMoney, todayLocalDate, formatMoney } from './utils';
import { readOpeningLineCost } from './lineCost';
import { toAmount, sumAmounts, isAmountUnreadable, isAmountMissing } from './amounts';
import { liveReturns, cashKeptByCustomer, cashKeptOf } from './returnCancel';
import { totalExpenses } from './expenses';

/**
 * منخفض ٣٢: تعريف اعتماد أول مدة واحد لكل الأسطح. مستند إرثي بلا حالة
 * (استيراد/نسخة قديمة) معتمد — دينه ومخزونه محسوبان أصلًا في كل مكان،
 * فلا يجوز أن يرفضه مرتجع المندوب أو التسوية. المسودة صريحة دائمًا
 * ('draft' عند الإنشاء)، وأي حالة صريحة غير 'approved' ليست اعتمادًا.
 * الحدود (حفظ/تحميل/تصدير في db.cjs) تطبّع الغائب إلى 'approved'.
 */
export function isOpeningDocApproved(doc: any): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const status = doc.status == null ? '' : String(doc.status).trim();
  return status === '' || status === 'approved';
}

export interface AccountingDataSlice {
  customers: Customer[];
  products: Product[];
  invoices: Invoice[];
  collections: Collection[];
  customerSettlements?: CustomerSettlement[];
  returns: Return[];
  stockReceipts: StockReceipt[];
  representativeReturns?: RepresentativeReturn[];
  payments: Payment[];
  representatives?: any[];
  openingInventoryDocs?: any[];
}

/**
 * الرصيد المستحق على العميل (موجب = مديونية على العميل، سالب = رصيد دائن للعميل)
 * المعادلة الموحدة: الرصيد الافتتاحي + المبيعات - التحصيلات - المرتجعات + المسترد النقدي
 */
/**
 * ١٥ ديسمبر (كسر المحاكي — موبايل↔كمبيوتر): مستند باسم العميل بمعرّف مش موجود على الجهاز ده.
 * الكشف كان بيعرض «فواتير البيع (0)» ورصيد مقلوب بلا تحذير — رقم غلط موسوم إنه صح.
 * القاعدة: المستندات دي بتتسمّى بالعدد والنوع والاسم، والرصيد ما بيتغيّرش بالاسم (مفيش اختراع).
 */
export function orphanDocumentsForCustomer(
  customer: { id?: string; name?: string } | null | undefined,
  data: { invoices?: any[]; returns?: any[]; collections?: any[]; customerSettlements?: any[]; customers?: any[] }
): { count: number; invoices: number; returns: number; collections: number; settlements: number; net: number; names: string[] } {
  const name = String(customer?.name || '').trim();
  const ids = new Set((data.customers || []).map((c: any) => String(c?.id || '')));
  const out = { count: 0, invoices: 0, returns: 0, collections: 0, settlements: 0, net: 0, names: [] as string[] };
  if (!name) return out;
  const belongs = (doc: any) => {
    const cid = String(doc?.customerId || '');
    const docName = String(doc?.customerName || '').trim();
    if (cid && ids.has(cid)) return false;
    return docName === name;
  };
  for (const inv of data.invoices || []) {
    if (!belongs(inv)) continue;
    out.invoices += 1; out.count += 1;
    out.net += toAmount(inv?.total);
    if (!out.names.includes(name)) out.names.push(name);
  }
  for (const ret of liveReturns((data.returns || []) as any[]) as any[]) {
    if (!belongs(ret)) continue;
    out.returns += 1; out.count += 1;
    out.net -= toAmount(ret?.total);
    if (!out.names.includes(name)) out.names.push(name);
  }
  for (const col of data.collections || []) {
    if (!belongs(col)) continue;
    out.collections += 1; out.count += 1;
    out.net -= toAmount(col?.amount);
    if (!out.names.includes(name)) out.names.push(name);
  }
  for (const st of data.customerSettlements || []) {
    if (!belongs(st)) continue;
    out.settlements += 1; out.count += 1;
    out.net -= toAmount(st?.amount);
    if (!out.names.includes(name)) out.names.push(name);
  }
  return out;
}

/** نص التحذير: بيسمّي العدد والنوع والاسم ويقول إنها مش محسوبة — مش صفراً كأنه حقيقة. */
export function orphanCustomerWarning(o: { count: number; invoices: number; returns: number; collections: number; settlements?: number; names: string[] }): string | null {
  if (!o || !o.count) return null;
  const parts: string[] = [];
  if (o.invoices) parts.push(`${o.invoices} فاتورة`);
  if (o.returns) parts.push(`${o.returns} مرتجع`);
  if (o.collections) parts.push(`${o.collections} تحصيل`);
  if (o.settlements) parts.push(`${o.settlements} تسوية عميل`);
  const who = (o.names || []).filter(Boolean).join('، ');
  return `${parts.join(' · ')} باسم ${who || 'العميل'} معرّفها مش موجود في قايمة العملاء — مش محسوبة في الرصيد، ومش صفر.`;
}

export function getCustomerBalance(customer: Customer, data: AccountingDataSlice): number {
  const opening = toAmount(customer.openingBalance);
  // XLSX33-26: معرّف العميل يُقارن نصيًا في كل قارئ (رقمي 7 = نصي "7").
  const cid = String(customer.id);
  // AG-P2: صف فيه مبلغ غير مقروء لا يدخل الرصيد بصفر — يُستبعد ويُسمّى على شاشة الرصيد
  // بيانات ناقصة (نسخة قديمة/كائن مبني) ما توقعش الرصيد ولا الطبع: المصفوفة الغايبة = فاضية.
  const invoicesTotal = sumAmounts(
    (data.invoices || []).filter(i => String(i.customerId) === cid && !invoiceHasUnreadableAmount(i)),
    i => i.total
  );
  const collectionsTotal = sumAmounts(
    (data.collections || []).filter(c => String(c.customerId) === cid && !collectionHasUnreadableAmount(c)),
    c => c.amount
  );
  // تسوية العميل (2026-12-29): خصم من المديونية فقط — لا كاش ولا مخزون ولا ربح.
  const settlementsTotal = sumAmounts(
    (data.customerSettlements || []).filter(s => String(s.customerId) === cid && !settlementHasUnreadableAmount(s)),
    s => s.amount
  );
  const customerReturns = liveReturns(data.returns).filter(r => String(r.customerId) === cid && !returnHasUnreadableAmount(r));
  const returnsTotal = sumAmounts(customerReturns, r => r.total);
  const refundsTotal = sumAmounts(customerReturns, r => r.refundAmount);
  // بند ٣: كاش اتدفع للعميل وقت مرتجع اتلغى وما رجعش ⇒ مديونية عليه (مش بيتحسب في المرتجع الساري).
  const cashKept = cashKeptByCustomer(data.returns, customer.id);
  return roundMoney(opening + invoicesTotal - collectionsTotal - settlementsTotal - returnsTotal + refundsTotal + cashKept);
}

/**
 * AG-P2: ما استُبعد من رصيد عميل واحد بسبب مبلغ غير مقروء — بالعدد والنص، لكل جدول على حدة،
 * حتى تقول شاشة الرصيد ما الذي تغطيه (تحصيلات؟ فواتير؟ مرتجعات؟).
 */
export function getCustomerBalanceMap(customers: Customer[], data: AccountingDataSlice): Map<string, number> {
  const map = new Map<string, number>();
  for (const c of customers || []) map.set(String(c.id), toAmount(c.openingBalance));
  const add = (id: any, v: number) => { const k = String(id); if (map.has(k)) map.set(k, (map.get(k) || 0) + v); };
  for (const i of data.invoices || []) if (!invoiceHasUnreadableAmount(i)) add(i.customerId, toAmount(i.total));
  for (const c of data.collections || []) if (!collectionHasUnreadableAmount(c)) add(c.customerId, -toAmount(c.amount));
  for (const s of data.customerSettlements || []) if (!settlementHasUnreadableAmount(s)) add(s.customerId, -toAmount(s.amount));
  for (const r of liveReturns(data.returns)) {
    if (!returnHasUnreadableAmount(r)) add(r.customerId, -toAmount(r.total) + toAmount(r.refundAmount));
  }
  for (const r of data.returns || []) add(r.customerId, cashKeptOf(r));
  for (const [k, v] of map) map.set(k, roundMoney(v));
  return map;
}

export function collectCustomerUnreadableAmounts(customer: Customer, data: AccountingDataSlice) {
  // بيانات ناقصة (نسخة قديمة/كائن مبني في اختبار) ما توقعش الطبع: المصفوفة الغايبة = فاضية.
  // كانت `data.returns.filter` بترمي على أي `data` بلا `returns`، فالفاتورة ما تتطبعش خالص.
  const invoices = (data.invoices || []).filter(i => String(i.customerId) === String(customer.id) && invoiceHasUnreadableAmount(i));
  const collections = (data.collections || []).filter(c => String(c.customerId) === String(customer.id) && collectionHasUnreadableAmount(c));
  const settlements = (data.customerSettlements || []).filter(s => String(s.customerId) === String(customer.id) && settlementHasUnreadableAmount(s));
  const returns = liveReturns(data.returns).filter(r => String(r.customerId) === String(customer.id) && returnHasUnreadableAmount(r));
  // قرار ١١ ديسمبر (HWCSE): الغياب (NULL في القاعدة) مش صفر. كان `db.cjs` بيحوّل `NULL` لصفر عند
  // حدّ القراءة، فرصيد عميل مدين كان يختفي من الشاشة والكشف بلا أي إشارة. دلوقتي الغياب بيوصل
  // `null`، والمكان ده بيسمّيه «رصيد افتتاحي غير معروف» زي النص غير المقروء بالظبط.
  const openingRaw = (customer as any).openingBalance;
  // الرصيد الافتتاحي NULL = «ما اتسجّلش» ⇒ صفر (افتراضي، مش خطأ)؛ النص اللي فشل في القراءة هو المجهول.
  const openingUnreadable = isAmountUnreadable(openingRaw);
  const rows = [
    ...invoices.map(i => ({ table: 'invoices' as const, id: String(i.id), label: 'فاتورة', raw: String((i as any).total) })),
    ...collections.map(c => ({ table: 'collections' as const, id: String(c.id), label: 'تحصيل', raw: String((c as any).amount) })),
    ...settlements.map(s => ({ table: 'customerSettlements' as const, id: String(s.id), label: 'تسوية عميل', raw: String((s as any).amount) })),
    ...returns.map(r => ({ table: 'returns' as const, id: String(r.id), label: 'مرتجع', raw: String((r as any).total) }))
  ];
  return {
    invoices: invoices.length,
    collections: collections.length,
    settlements: settlements.length,
    returns: returns.length,
    openingBalanceUnreadable: openingUnreadable,
    total: rows.length + (openingUnreadable ? 1 : 0),
    rows
  };
}

/**
 * tip25 (حكم المالك): بند استلام تكلفته غير معروفة إلا لو جايب unitCost مقروء أكبر من صفر.
 * سعر شراء الصنف النهارده مش تكلفة استلام فات — نفس قاعدة سطر البيع وسطر المرتجع، جدول واحد بعيد.
 * (كان `item.unitCost != null ? ... : purchasePrice`، فاستلام قديم بلا unitCost اتقيّم بسعر
 * النهارده 1500.00 بينما طبقته نفسها في المخزون اتقيّمت صفر — فرق 1500 على نفس المستند.)
 */
/**
 * tip25 (حكم المالك، 10 ديسمبر): تعريف واحد لتكلفة الوحدة المعروفة — كل قارئ يقرأ منه.
 * معروفة فقط لو الرقم مقروء (toAmount يوحّد «٨٠٠» و«1,200») وأكبر من صفر والبند غير موسوم
 * costUnknown. الصفر ليس تكلفة معروفة، والنص غير المقروء («150-200») يُقرأ 0 أي مجهول.
 */
/**
 * متوسط ١٤ (دمج 1.7.67) + قرار المالك: الصفر **الصريح** (هدية/مجاني
 * مؤكد) تكلفة معروفة قيمتها صفر — ربحه المؤكد كامل. الصفر وحده بلا
 * دليل يفضل مجهولاً (شكل العيب القديم): الدليل هو `costKnownZero`
 * أو `costUnknown: false` مكتوباً صراحةً مع الصفر.
 */
export function isExplicitZeroCost(item: any, raw?: any): boolean {
  if (!item || item.costUnknown === true) return false;
  const value = raw !== undefined ? raw : (item.costAtSale !== undefined ? item.costAtSale : item.unitCost);
  if (value === null || value === undefined || String(value).trim() === '') return false;
  if (toAmount(value) !== 0) return false;
  return item.costKnownZero === true || item.costUnknown === false;
}

/** قيمة تكلفة معروفة على بند/طبقة/جزء: موجبة، أو صفر صريح بدليله. */
export function costValueIsKnown(item: any, raw?: any): boolean {
  if (!item || item.costUnknown === true) return false;
  const value = raw !== undefined ? raw : (item.costAtSale !== undefined ? item.costAtSale : item.unitCost);
  if (value === null || value === undefined || String(value).trim() === '') return false;
  return toAmount(value) > 0 || isExplicitZeroCost(item, value);
}

/** عالي ٤: تكلفة مختومة معروفة على سطر بيع — لا تُعاد كتابتها أبداً. */
export function hasKnownStampedCost(item: any): boolean {
  return !!item && item.costAtSale !== null && item.costAtSale !== undefined
    && String(item.costAtSale).trim() !== '' && costValueIsKnown(item, item.costAtSale);
}

/**
 * عالي ٤/متوسط ١٤ (تحقق 1.7.67): الختم ليس الرقم وحده — شرائح
 * `consumedLayers` هي ما يقرأه الربح فعلاً. حفظ `costAtSale` مع استبدال
 * الشرائح بتكلفة الاستلام المعدَّلة حرّك الربح ٤٠←٣٠ (وهدية ٦٠٠←٥٥٠)
 * رغم ثبات الرقم. الحكم الواحد هنا: شرائح السطر بترتيب استهلاكها
 * (معروف/مجهول/مقدَّر/عجز/مستقبلي)، وكل باب إعادة تخصيص يمرّ منه —
 * المعروف المختوم لا يُكتب فوقه أبداً، والمجهول الصريح لا يُملأ FIFO
 * عند الاستيراد، والملء داخل التطبيق (استلام رجعي) يملأ الجزء
 * غير المعروف وحده ويترك الشرائح المعروفة بحرفها.
 */
export interface StampedLineSegment {
  quantity: number;
  unitCost: number | null;
  unknown: boolean;
  estimated: boolean;
  shortfall: boolean;
  future: boolean;
  part?: any;
}

const SEG_EPS = 0.000001;
const roundSegQty = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;

export function stampedLineSegments(item: any): StampedLineSegment[] {
  const qty = Math.max(0, toAmount(item && item.quantity));
  if (!item || !(qty > SEG_EPS)) return [];
  const segs: StampedLineSegment[] = [];
  const parts = (Array.isArray(item.consumedLayers) ? item.consumedLayers : [])
    .filter((p: any) => p && toAmount(p.quantity) > SEG_EPS);
  let accounted = 0;
  for (const part of parts) {
    if (accounted >= qty - SEG_EPS) break;
    const q = Math.min(toAmount(part.quantity), qty - accounted);
    const future = part.futureStock === true;
    const known = costValueIsKnown(part, part.unitCost);
    segs.push({
      quantity: roundSegQty(q),
      unitCost: known ? toAmount(part.unitCost) : null,
      unknown: future || !known,
      estimated: known && !future && part.estimated === true,
      shortfall: false,
      future,
      part
    });
    accounted = roundSegQty(accounted + q);
  }
  let remainder = roundSegQty(qty - accounted);
  if (!(remainder > SEG_EPS)) return segs;
  const scalarPresent = item.costAtSale !== null && item.costAtSale !== undefined
    && String(item.costAtSale).trim() !== '';
  const scalarUnreadable = scalarPresent && isAmountUnreadable(item.costAtSale);
  const scalar = scalarPresent && !scalarUnreadable ? toAmount(item.costAtSale) : 0;
  const scalarValueKnown = scalarPresent && !scalarUnreadable
    && (scalar > 0 || isExplicitZeroCost(item, item.costAtSale)
      // جزئي بلا شرائح: صفر هدية معروف بدليله ولو وسم المجهول على
      // الجزء الآخر وحده (unknownQty يفسّره) — لا يبلع المعروف.
      || (scalar === 0 && item.costKnownZero === true));
  const shortfallQty = Math.min(remainder, Math.max(0, toAmount(item.stockShortfall)));
  if (shortfallQty > SEG_EPS) {
    // العجز المقدَّر: وحدته باقي قيمة السطر بعد أجزائه المعروفة (متوسط
    // شامل التقدير وقت البيع) — ولا يُخترع تقدير لسطر موسوم مجهولاً.
    let estUnit: number | null = null;
    if (item.costEstimated === true && scalar > 0) {
      const knownValue = segs.filter((s) => !s.unknown)
        .reduce((sum, s) => sum + s.quantity * (s.unitCost || 0), 0);
      const residual = (qty * scalar - knownValue) / shortfallQty;
      estUnit = residual > SEG_EPS ? Math.round(residual * 1e10) / 1e10 : scalar;
    }
    segs.push({
      quantity: roundSegQty(shortfallQty), unitCost: estUnit,
      unknown: estUnit === null, estimated: estUnit !== null,
      shortfall: true, future: false
    });
    remainder = roundSegQty(remainder - shortfallQty);
  }
  if (!(remainder > SEG_EPS)) return segs;
  const futurePartsQty = segs.filter((s) => s.future).reduce((sum, s) => sum + s.quantity, 0);
  const futureQty = Math.min(remainder,
    Math.max(0, toAmount(item.consumedFutureStock) - futurePartsQty));
  if (futureQty > SEG_EPS) {
    segs.push({ quantity: roundSegQty(futureQty), unitCost: null, unknown: true, estimated: false, shortfall: false, future: true });
    remainder = roundSegQty(remainder - futureQty);
  }
  if (!(remainder > SEG_EPS)) return segs;
  const unknownPartsQty = segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0);
  const unknownFieldQty = Math.min(remainder,
    Math.max(0, toAmount(item.unknownQty) - unknownPartsQty));
  if (unknownFieldQty > SEG_EPS) {
    segs.push({ quantity: roundSegQty(unknownFieldQty), unitCost: null, unknown: true, estimated: false, shortfall: false, future: false });
    remainder = roundSegQty(remainder - unknownFieldQty);
  }
  if (!(remainder > SEG_EPS)) return segs;
  // الباقي: بلا شرائح، الرقم المختوم يحكم (والوسم المجهول بلا كمية
  // مجهولة تفسّره يغلّب على السطر كله). مع شرائح ناقصة: مجهول، لا قيمة مخترعة.
  const flagExplained = shortfallQty > SEG_EPS || toAmount(item.unknownQty) > SEG_EPS
    || toAmount(item.consumedFutureStock) > SEG_EPS;
  if (parts.length === 0 && scalarValueKnown && (item.costUnknown !== true || flagExplained)) {
    segs.push({
      quantity: remainder, unitCost: scalar, unknown: false,
      estimated: item.costEstimated === true, shortfall: false, future: false
    });
  } else {
    segs.push({ quantity: remainder, unitCost: null, unknown: true, estimated: false, shortfall: false, future: false });
  }
  return segs;
}

export function stampedSegmentToPart(item: any, seg: StampedLineSegment, index: number, date = ''): any {
  if (seg.part) return { ...seg.part, quantity: seg.quantity };
  return {
    layerId: `stamped:${String(item?.productId || '')}:${index}`,
    productId: String(item?.productId || ''),
    quantity: seg.quantity,
    unitCost: seg.unitCost || 0,
    costUnknown: seg.unknown,
    ...(seg.unitCost === 0 && !seg.unknown ? { costKnownZero: true } : {}),
    ...(seg.estimated ? { estimated: true } : {}),
    ...(seg.future ? { futureStock: true } : {}),
    date
  };
}

function scalarFromSegments(segs: StampedLineSegment[], qty: number): number {
  const covered = segs.filter((s) => !s.unknown);
  const coveredQty = covered.reduce((sum, s) => sum + s.quantity, 0);
  const value = covered.reduce((sum, s) => sum + s.quantity * (s.unitCost || 0), 0);
  const unknownQty = segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0);
  if (unknownQty > SEG_EPS) return coveredQty > SEG_EPS ? Math.round((value / coveredQty) * 1e10) / 1e10 : 0;
  return qty > SEG_EPS ? Math.round((value / qty) * 1e10) / 1e10 : 0;
}

export function lineItemFromStampedSegments(item: any, segs: StampedLineSegment[], parts: any[]): any {
  const qty = Math.max(0, toAmount(item && item.quantity));
  const unknownQty = roundSegQty(segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0));
  const estimatedQty = roundSegQty(segs.filter((s) => s.estimated).reduce((sum, s) => sum + s.quantity, 0));
  const shortfallQty = roundSegQty(segs.filter((s) => s.shortfall).reduce((sum, s) => sum + s.quantity, 0));
  const futureQty = roundSegQty(segs.filter((s) => s.future).reduce((sum, s) => sum + s.quantity, 0));
  const {
    costUnknown: _u, costEstimated: _e, unknownQty: _uq,
    stockShortfall: _sh, consumedFutureStock: _cf, costKnownZero: _kz, ...rest
  } = item;
  const scalar = scalarFromSegments(segs, qty);
  return {
    ...rest,
    costAtSale: scalar,
    ...(parts.length ? { consumedLayers: parts } : {}),
    ...(unknownQty > SEG_EPS ? { costUnknown: true, unknownQty } : {}),
    ...(estimatedQty > SEG_EPS ? { costEstimated: true } : {}),
    ...(shortfallQty > SEG_EPS ? { stockShortfall: shortfallQty } : {}),
    ...(futureQty > SEG_EPS ? { consumedFutureStock: futureQty } : {}),
    ...(unknownQty <= SEG_EPS && estimatedQty <= SEG_EPS && scalar === 0 && qty > SEG_EPS
      ? { costKnownZero: true, costUnknown: false } : {})
  };
}

/**
 * دمج نتيجة إعادة تخصيص FIFO على سطر بيع بلا كسر الختم.
 * `fillUnknown: true` داخل التطبيق (استلام رجعي/تعديل استلام): الجزء
 * غير المعروف وحده يُملأ. `false` عند الاستيراد: المجهول الصريح يبقى
 * مجهولاً كما في الملف، والغياب وحده (ملف منقّح بلا تكلفة) يُملأ.
 */
export function mergeReallocatedLineCost(
  item: any,
  lc: any,
  opts: { fillUnknown: boolean; forceChronology?: boolean }
): { item: any; unknown: boolean; filled: boolean } {
  const qty = Math.max(0, toAmount(item && item.quantity));
  const segs = stampedLineSegments(item);
  const knownSegs = segs.filter((s) => !s.unknown && !s.estimated);
  const knownQty = knownSegs.reduce((sum, s) => sum + s.quantity, 0);
  const estimatedQty = segs.filter((s) => s.estimated).reduce((sum, s) => sum + s.quantity, 0);
  const unknownQty = segs.filter((s) => s.unknown).reduce((sum, s) => sum + s.quantity, 0);
  const scalarPresent = item && item.costAtSale !== null && item.costAtSale !== undefined
    && String(item.costAtSale).trim() !== '';
  const scalarUnreadable = scalarPresent && isAmountUnreadable(item.costAtSale);
  const bareZero = scalarPresent && !scalarUnreadable && toAmount(item.costAtSale) === 0
    && !isExplicitZeroCost(item, item.costAtSale);

  // مختوم معروف بالكامل: السطر بحرفه — لا رقم ولا شرائح تُستبدل،
  // ولا شرائح جديدة تُلصق بسطر رقمه وحده هو الختم.
  // الاستثناء الوحيد PC-063: تغيير تاريخ الفاتورة نفسها يعيد تخصيصها
  // زمنياً (forceChronology) — مستند اتنقل قبل وصول بضاعته ما يفضلش
  // مقيّماً بها، والمنقول بعدها يأخذ تكلفتها. تعديل الاستلام لا يفرض.
  if (!opts.forceChronology && qty > SEG_EPS && knownQty >= qty - SEG_EPS && unknownQty <= SEG_EPS
    && estimatedQty <= SEG_EPS && item.costUnknown !== true) {
    // A-02: قطع كمية استلام تحت المستهلك (بيع ٨ واستلام بقى ٦) — الوحدتان
    // بلا بضاعة أصلاً، فذيل العجز مجهول تقديري، والمغطى يفضل مختوماً
    // بحرفه (٦×١٠٠). تعديل التكلفة وحده لا يصنع عجزاً فلا يمس الربح.
    const lcShortfall = opts.fillUnknown ? Math.min(qty, toAmount(lc?.stockShortfall)) : 0;
    const lcFuture = opts.fillUnknown ? Math.min(qty - lcShortfall, toAmount(lc?.futureStockQty)) : 0;
    if (lcShortfall > SEG_EPS || lcFuture > SEG_EPS) {
      let coveredLeft = roundSegQty(qty - lcShortfall - lcFuture);
      const coveredSegs: StampedLineSegment[] = [];
      for (const seg of knownSegs) {
        if (!(coveredLeft > SEG_EPS)) break;
        const take = Math.min(seg.quantity, coveredLeft);
        coveredSegs.push(take >= seg.quantity - SEG_EPS ? seg
          : { ...seg, quantity: take, part: seg.part ? { ...seg.part, quantity: take } : seg.part });
        coveredLeft = roundSegQty(coveredLeft - take);
      }
      const mergedSegs = [...coveredSegs];
      if (lcFuture > SEG_EPS) mergedSegs.push({
        quantity: lcFuture, unitCost: null, unknown: true, estimated: false, shortfall: false, future: true
      });
      if (lcShortfall > SEG_EPS) mergedSegs.push({
        quantity: lcShortfall, unitCost: null, unknown: true, estimated: true, shortfall: true, future: false
      });
      const parts = mergedSegs
        .filter((s) => s.part || !s.unknown)
        .map((s, i) => stampedSegmentToPart(item, s, i));
      return {
        item: lineItemFromStampedSegments(item, mergedSegs, parts),
        unknown: true, filled: true
      };
    }
    const out: any = { ...item };
    delete out.costUnknown;
    if (!scalarPresent) out.costAtSale = scalarFromSegments(segs, qty);
    if (Number(out.costAtSale) === 0) { out.costKnownZero = true; out.costUnknown = false; }
    return { item: out, unknown: false, filled: false };
  }

  const explicitUnknownEvidence = item.costUnknown === true
    || toAmount(item.unknownQty) > SEG_EPS
    || toAmount(item.stockShortfall) > SEG_EPS
    || toAmount(item.consumedFutureStock) > SEG_EPS
    || estimatedQty > SEG_EPS
    || scalarUnreadable || bareZero
    || segs.some((s) => s.unknown && s.part)
    || (knownQty > SEG_EPS && unknownQty > SEG_EPS);
  if (!opts.forceChronology && !opts.fillUnknown && explicitUnknownEvidence) {
    const out: any = { ...item };
    if (unknownQty > SEG_EPS || scalarUnreadable || bareZero) out.costUnknown = true;
    return {
      item: out,
      unknown: unknownQty > SEG_EPS || scalarUnreadable || bareZero,
      filled: false
    };
  }

  // جزء معروف مختوم + جزء غير معروف، والملء مسموح: المعروف بحرفه،
  // والملء من شرائح FIFO بعد تخطّي كمية المعروف (وحداته الأقدم).
  if (!opts.forceChronology && opts.fillUnknown && knownQty > SEG_EPS && knownQty < qty - SEG_EPS) {
    let skip = knownQty;
    let fillLeft = qty - knownQty;
    const fillSegs: StampedLineSegment[] = [];
    for (const part of (Array.isArray(lc?.consumedLayers) ? lc.consumedLayers : [])) {
      if (!(fillLeft > SEG_EPS)) break;
      let q = toAmount(part && part.quantity);
      if (skip >= q - SEG_EPS) { skip = roundSegQty(skip - q); continue; }
      q = roundSegQty(q - skip); skip = 0;
      const take = Math.min(q, fillLeft);
      if (!(take > SEG_EPS)) continue;
      const future = part.futureStock === true;
      const known = costValueIsKnown(part, part.unitCost);
      fillSegs.push({
        quantity: take, unitCost: known ? toAmount(part.unitCost) : null,
        unknown: future || !known, estimated: false, shortfall: false, future,
        part: { ...part, quantity: take }
      });
      fillLeft = roundSegQty(fillLeft - take);
    }
    const mergedSegs = [...knownSegs, ...fillSegs];
    if (fillLeft > SEG_EPS) {
      const priorShortfall = segs.some((s) => s.shortfall);
      mergedSegs.push({
        quantity: fillLeft, unitCost: null, unknown: true, estimated: false,
        shortfall: priorShortfall || toAmount(lc?.stockShortfall) > SEG_EPS, future: false
      });
    }
    const parts = mergedSegs
      .filter((s) => s.part || !s.unknown)
      .map((s, i) => stampedSegmentToPart(item, s, i));
    return {
      item: lineItemFromStampedSegments(item, mergedSegs, parts),
      unknown: mergedSegs.some((s) => s.unknown),
      filled: true
    };
  }

  // لا ختم معروف: نتيجة FIFO كما هي (غياب التكلفة في ملف منقّح،
  // أو مجهول داخل التطبيق وصلت بضاعته).
  const partial = toAmount(lc?.stockShortfall) > SEG_EPS;
  const isUnknown = lc?.costUnknown === true || partial;
  const {
    stockShortfall: _sh, costEstimated: _ce, unknownQty: _uq,
    consumedFutureStock: _cf, costKnownZero: _kz, ...rest
  } = item;
  return {
    item: {
      ...rest,
      costAtSale: toAmount(lc?.costAtSale),
      ...(isUnknown ? { costUnknown: true } : { costUnknown: undefined }),
      ...(!isUnknown && toAmount(lc?.costAtSale) === 0
        ? { costKnownZero: true, costUnknown: false } : {}),
      ...(partial ? { costEstimated: true, unknownQty: lc.stockShortfall, stockShortfall: lc.stockShortfall } : {}),
      ...(toAmount(lc?.futureStockQty) > SEG_EPS
        ? { consumedFutureStock: lc.futureStockQty, costUnknown: true, unknownQty: lc.futureStockQty } : {}),
      consumedLayers: Array.isArray(lc?.consumedLayers) ? lc.consumedLayers : []
    },
    unknown: isUnknown,
    filled: true
  };
}

export function isKnownUnitCost(raw: any, costUnknownFlag?: any, item?: any): boolean {
  if (costUnknownFlag === true) return false;
  if (raw === null || raw === undefined) return false;
  if (toAmount(raw) > 0) return true;
  return item ? isExplicitZeroCost(item, raw) : false;
}

export function receiptItemCostIsUnknown(item: any): boolean {
  if (!item) return true;
  // tip26 (حكم المالك، 10 ديسمبر): نفس قانون تكلفة السطر — رقم مكتوب غير صفر بيكسب الوسم.
  // كان isKnownUnitCost بيرجّع «مجهول» لمجرد وجود الوسم ولو معاه رقم مكتوب، فيرمي التكلفة المكتوبة.
  return readOpeningLineCost(item).kind !== 'number';
}

/**
 * بنود استلام بتكلفة غير معروفة — تُعدّ وتُسمّى بدل ما تُقيَّم بسعر اليوم أو بصفر.
 * الاسم يُؤخذ من السطر نفسه، وإلا من الصنف بمعرّفه (الاستلامات القديمة قد تكون بلا اسم)،
 * وإلا فالمعرّف نفسه — عدّ بلا اسم هو نفس عطل «1 بند … بمبلغ صفر»: يقول للمحل إن هناك
 * شيئاً ولا يدلّه عليه.
 */
export function getStockReceiptUnknownCostLines(
  receipts: StockReceipt[],
  products: Product[] = []
): { count: number; names: string[] } {
  const names: string[] = [];
  let count = 0;
  for (const rec of receipts || []) {
    for (const item of rec.items || []) {
      if (!receiptItemCostIsUnknown(item)) continue;
      count += 1;
      const productId = String((item as any).productId || '').trim();
      const name = String((item as any).productName || '').trim()
        || String((products || []).find(p => p && p.id === productId)?.name || '').trim()
        || productId
        || 'بند بلا صنف';
      if (name && !names.includes(name)) names.push(name);
    }
  }
  return { count, names };
}


/**
 * tip25 (حكم المالك 17:26): الرقم المخزَّن "مقروء" لما يكون رقم محدود أو نص رقمي صريح.
 * النص الغامض («150-200») مش رقم مقروء، والصفر المخزَّن مش قيمة متحصّلة.
 */
function storedMoneyIsReadable(raw: unknown): boolean {
  if (raw == null) return false;
  if (typeof raw === 'number') return Number.isFinite(raw);
  if (typeof raw === 'string') {
    if (!raw.trim()) return false;
    // نفس محوّل التطبيق: «١٥٠٠» و«1,500» أرقام مقروءة، و«150-200» نص غامض مش رقم
    return !isAmountUnreadable(raw) && Number.isFinite(toAmount(raw));
  }
  return false;
}

/**
 * tip25 (بند V): قيمة فاتورة الاستلام — تعريف واحد يقرأ منه كل سطح، ومعه بيان من أين جاءت القيمة.
 *
 * الترتيب: الإجمالي المخزَّن على المستند إن وُجد (تعبير المحل عن مستنده)، وإلا مجموع السطور.
 * فاتورة v1 مستعادة من باكاب قديم ما فيهاش `totalValue`، فقيمتها في سطورها — وقراءة `totalValue`
 * مباشرة على سطح تعني صفراً على مستند الملف بيقيّمه 14,000.
 *
 * والبند اللي تكلفته غير مقروء يُستبعد من مجموع السطور ويُعدّ ويُسمّى (`unknownLines`/`unknownNames`)،
 * لأن قيمة مشتقة من سطور ناقصة وساكتة تُقرأ قيمة كاملة. `source` بيقول القيمة دي جاية من المستند
 * ولا محسوبة من سطور، و`excluded` بتبقى true فقط لما يكون فيه سطر مستبعد فعلاً من القيمة المعروضة.
 */
export function getStockReceiptValueBreakdown(
  rec: StockReceipt,
  products: Product[] = []
): { value: number | null; source: 'stored' | 'lines' | 'unknown'; unknownLines: number; unknownNames: string[]; linesValue: number; excluded: boolean; mismatch: number } {
  const storedTotal = toAmount(rec.totalValue);
  const unknownNames: string[] = [];
  let unknownLines = 0;
  let linesValue = 0;
  for (const item of rec.items || []) {
    if (receiptItemCostIsUnknown(item)) {
      unknownLines += 1;
      const productId = String((item as any).productId || '').trim();
      const name = String((item as any).productName || '').trim()
        || String((products || []).find(p => p && p.id === productId)?.name || '').trim()
        || productId;
      if (name && !unknownNames.includes(name)) unknownNames.push(name);
      continue;
    }
    linesValue += toAmount(item.unitCost) * toAmount(item.quantity);
  }
  // tip25 (حكم المالك 17:26، يفصل الحالتين):
  // 1) المخزَّن رقم مقروء موجب → المستند معلوم بالقيمة المخزَّنة، والسطر الناقص/غير المقروء
  //    يتسمّى كملاحظة ولا يغيّر القيمة (الرقم اتحسب واتكتب والسطور كانت كاملة وقتها).
  // 2) المخزَّن نص غير مقروء أو NULL/صفر وفيه سطر بلا تكلفة → المستند مجهول كله، مش مجموع جزئي.
  // 3) مستند بلا سطور → صفر معلوم.
  const storedReadable = storedMoneyIsReadable((rec as any).totalValue);
  if (storedReadable && storedTotal > 0) {
    // منخفض ٤٢: المخزَّن يحكم رصيد المندوب (إجمالي مستند المورّد)، لكن
    // اختلافه عن سطوره المعروفة كلها يُسمّى برقمه على كل سطح، لا يمرّ صامتًا.
    const mismatch = unknownLines === 0 && (rec.items || []).length > 0
      && Math.abs(roundMoney(storedTotal) - roundMoney(linesValue)) > 0.05
      ? roundMoney(storedTotal - linesValue) : 0;
    return { value: roundMoney(storedTotal), source: 'stored', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: false, mismatch };
  }
  if (unknownLines > 0) {
    return { value: null, source: 'unknown', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: true, mismatch: 0 };
  }
  return { value: roundMoney(linesValue), source: 'lines', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: false, mismatch: 0 };
}

/**
 * tip25 (خطوة 1): قيمة مرتجع المندوب — تعريف واحد على شكل تعريف الاستلام بالظبط.
 *
 * مرتجع المندوب كان مالوش تعريف أصلاً: ستة أسطح كانت بتقرا `totalValue` خام، فمرتجع قديم
 * مخزَّنه NULL وسطوره فيها السعر كان بيترندر صفراً — رصيد المندوب والتقارير والكشف كلهم
 * بيقولوا رقم أقل من الحقيقة. القيمة هنا مشتقة من السطور، والمجهولة بس لو سطر مفيهوش سعر.
 *
 * الترتيب: المخزَّن الموجب هو اللي يتقدّم (تعبير المحل عن مستنده)، وإلا مجموع السطور.
 * سطر سعره غير مقروء (أو صفر) يُستبعد ويُعدّ ويُسمّى، ولا يُقرأ صفراً ولا يُقاس بسعر اليوم.
 */
export function repReturnItemValueIsUnknown(item: any): boolean {
  if (!item) return true;
  const raw = (item as any).unitPrice;
  if ((item as any).costUnknown === true) return true;
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'string' && raw.trim() === '') return true;
  const n = toAmount(raw);
  return !Number.isFinite(n) || n <= 0;
}

export function getRepresentativeReturnValueBreakdown(
  ret: RepresentativeReturn,
  products: Product[] = []
): { value: number | null; source: 'stored' | 'lines' | 'unknown'; unknownLines: number; unknownNames: string[]; linesValue: number; excluded: boolean; mismatch: number } {
  const storedTotal = toAmount(ret.totalValue);
  const unknownNames: string[] = [];
  let unknownLines = 0;
  let linesValue = 0;
  for (const item of ret.items || []) {
    if (repReturnItemValueIsUnknown(item)) {
      unknownLines += 1;
      const productId = String((item as any).productId || '').trim();
      const name = String((item as any).productName || '').trim()
        || String((products || []).find(p => p && p.id === productId)?.name || '').trim()
        || productId
        || 'بند بلا صنف';
      if (name && !unknownNames.includes(name)) unknownNames.push(name);
      continue;
    }
    linesValue += toAmount((item as any).unitPrice) * toAmount(item.quantity);
  }
  // tip25 (حكم المالك 17:26): نفس الترتيب — المخزَّن المقروء الموجب يتقدّم ويبقى المستند معلوم،
  // والغياب/النص الغامض مع سطر بلا سعر يخلّي المستند مجهولاً كله، ومستند بلا سطور صفر معلوم.
  const storedReadable = storedMoneyIsReadable((ret as any).totalValue);
  if (storedReadable && storedTotal > 0) {
    const mismatch = unknownLines === 0 && (ret.items || []).length > 0
      && Math.abs(roundMoney(storedTotal) - roundMoney(linesValue)) > 0.05
      ? roundMoney(storedTotal - linesValue) : 0;
    return { value: roundMoney(storedTotal), source: 'stored', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: false, mismatch };
  }
  if (unknownLines > 0) {
    return { value: null, source: 'unknown', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: true, mismatch: 0 };
  }
  return { value: roundMoney(linesValue), source: 'lines', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: false, mismatch: 0 };
}

/** قيمة مرتجع المندوب — غلاف حول التعريف الواحد */
export function getRepresentativeReturnValue(ret: RepresentativeReturn, products: Product[] = []): number | null {
  return getRepresentativeReturnValueBreakdown(ret, products).value;
}

/** قيمة فاتورة الاستلام — غلاف حول التعريف الواحد، عشان ما يبقاش فيه تعريفين يتباعدوا */
export function getStockReceiptValue(rec: StockReceipt, products: Product[] = []): number | null {
  return getStockReceiptValueBreakdown(rec, products).value;
}

/**
 * M4 (قرار المالك ١٨ ديسمبر): بضاعة أول المدة المسجّلة باسم مندوب شركة = بضاعة اشتراها
 * المحل منه ولم يدفعها بعد ⇒ قيمتها **دَين على المحل للمندوب/الشركة**، لا مجرد اسم تنظيمي.
 * الرقم مشتق من مستندات أول المدة المعتمدة نفسها (مصدر واحد): تعديل السطر أو حذفه أو
 * إلغاء اعتماد المستند أو نقله لمندوب آخر يحرّك كل الأسطح معاً، والتصدير/الاستيراد يحمله
 * مع المستند، ولا ازدواج مع فواتير الاستلام (مستندات منفصلة). المسودة لا تُنشئ دَيناً،
 * والسطر بلا مندوب لا يُحمَّل على أحد، والسطر مجهول التكلفة يُعدّ ويُسمّى ولا يدخل بقيمة مخترعة.
 */
export function getRepresentativeOpeningStock(repId: string, data: { openingInventoryDocs?: any[]; products?: any[] }) {
  const docs: Array<{
    docId: string; docNumber: string; openingDate: string;
    value: number; units: number; lines: number;
    unknownLines: number; unknownNames: string[]; items: any[];
  }> = [];
  let value = 0, units = 0, lines = 0, unknownLines = 0;
  const unknownNames: string[] = [];
  for (const d of data.openingInventoryDocs || []) {
    if (!isOpeningDocApproved(d)) continue;
    const items = (d?.items || []).filter((it: any) => String(it?.representativeId || '').trim() === String(repId));
    if (!items.length) continue;
    let docValue = 0, docUnits = 0, docUnknown = 0;
    const docUnknownNames: string[] = [];
    for (const it of items) {
      const qty = toAmount(it?.quantity);
      docUnits += qty;
      const cost = readOpeningLineCost(it);
      if (cost.kind === 'number') {
        docValue += qty * cost.value;
      } else {
        docUnknown += 1;
        const name = String(it?.productName || '').trim()
          || String((data.products || []).find((x: any) => x && String(x.id) === String(it?.productId || ''))?.name || '').trim()
          || String(it?.productId || '') || 'بند بلا صنف';
        if (!docUnknownNames.includes(name)) docUnknownNames.push(name);
        if (!unknownNames.includes(name)) unknownNames.push(name);
      }
    }
    docs.push({
      docId: String(d?.id || ''), docNumber: String(d?.docNumber || ''),
      openingDate: String(d?.openingDate || d?.date || '').slice(0, 10),
      value: roundMoney(docValue), units: docUnits, lines: items.length,
      unknownLines: docUnknown, unknownNames: docUnknownNames, items
    });
    value += docValue; units += docUnits; lines += items.length; unknownLines += docUnknown;
  }
  return { value: roundMoney(value), units, lines, unknownLines, unknownNames, docs };
}

/**
 * رصيد المندوب (موجب = مستحق للمندوب على المحل)
 * المعادلة الموحدة: الرصيد الافتتاحي + بضاعة أول المدة باسمه (دَين على المحل، M4)
 * + البضاعة المستلمة - مرتجعات المندوب - المدفوعات
 */
export function getRepresentativeBalance(repId: string, data: AccountingDataSlice) {
  // متوسط ١٥ (دمج 1.7.67): معرّف مندوب رقمي (5) لا يسقط من الرصيد — المقارنة نصية.
  const receipts = (data.stockReceipts || []).filter(s => String(s.representativeId ?? '') === String(repId));
  const returns = (data.representativeReturns || []).filter(r => String(r.representativeId ?? '') === String(repId));
  const payments = (data.payments || []).filter(p => String(p.representativeId ?? '') === String(repId));

  const receivedValues = receipts.map((rec) => getStockReceiptValue(rec, data.products));
  const receivedValue = receivedValues.reduce((s: number, v) => s + (typeof v === 'number' ? v : 0), 0);
  // tip25 (خطوة 1): قيمة المرتجع من التعريف الواحد، لا من totalValue خام
  const returnedValues = returns.map((r) => getRepresentativeReturnValue(r, data.products));
  const returnedValue = roundMoney(returnedValues.reduce((s: number, v) => s + (typeof v === 'number' ? v : 0), 0));
  const paid = sumAmounts(payments, p => p.amount);
  // R-048: دفعة غير مقروءة تُعدّ وتُسمّى، لا ترفع الرصيد صامتًا.
  const unknownPayments = payments.filter(p => isAmountUnreadable((p as any).amount)).length;
  // N2-17: رصيد افتتاحي للمندوب/المورد (موجب = مستحق له على المحل).
  const repRow = ((data as any).representatives || []).find((r: any) => String(r?.id || '') === String(repId));
  // M12: رصيد افتتاحي غير مقروء = مجهول مسمّى، مش صفر صامت؛ الرصيد جزئي صراحة.
  const unknownOpeningBalance = !!(repRow && isAmountUnreadable(repRow.openingBalance));
  const openingBalance = unknownOpeningBalance ? 0 : roundMoney(toAmount(repRow?.openingBalance));
  // M4: بضاعة أول المدة باسم المندوب دَين على المحل له — من المستندات المعتمدة مباشرة.
  const openingStock = getRepresentativeOpeningStock(repId, data);

  return {
    receivedValue: roundMoney(receivedValue),
    openingStockValue: openingStock.value,
    openingStockUnits: openingStock.units,
    unknownOpeningLines: openingStock.unknownLines,
    unknownOpeningNames: openingStock.unknownNames,
    unknownReceipts: receivedValues.filter((v) => typeof v !== 'number').length,
    unknownReturns: returnedValues.filter((v) => typeof v !== 'number').length,
    unknownPayments,
    documentMismatches: documentTotalMismatches({
      stockReceipts: receipts, representativeReturns: returns
    }),
    unknownOpeningBalance,
    openingBalanceRaw: unknownOpeningBalance ? String(repRow.openingBalance) : undefined,
    partial: unknownOpeningBalance || openingStock.unknownLines > 0
      || receivedValues.some((v) => typeof v !== 'number')
      || returnedValues.some((v) => typeof v !== 'number')
      || unknownPayments > 0,
    openingBalance,
    returnedValue: roundMoney(returnedValue),
    paid: roundMoney(paid),
    balance: roundMoney(openingBalance + openingStock.value + receivedValue - returnedValue - paid)
  };
}

/**
 * تكلفة فاتورة واحدة — من `costAtSale` وقت البيع فقط، بلا أي سقوط لسعر شراء الصنف.
 *
 * tip25 (حكم المالك): سعر شراء اليوم مش تكلفة بيع فات. بند بلا `costAtSale` تكلفته مجهولة:
 * يُعدّ ويُسمّى في `unknownCostLines` ويُستبعد من الربح المعروف، ولا يُقدَّر بصفر ولا بسعر
 * الشراء الحالي. التعريف واحد: `isLineCostUnknown` — نفس ما بيعدّ السطور المجهولة ويستبعدها.
 * (الكومنت القديم كان بيوصف fallback لسعر الشراء؛ الجسم تحته ما بيعملوش من tip25.)
 */
/**
 * PDF16 (٧) + حسم تعارض 1.7.67: مستند إجماليه غير صفر وبنوده غايبة تكلفته
 * غير معروفة — كان إيراده يدخل الربح المؤكد بتكلفة صفر كأنه ربح كامل.
 * التمييز الحاكم (نوع المستند + شكل البنود، لا تعميم واحد):
 *  • فاتورة بنودها غايبة أو []: مجهولة — لا تكلفة مختومة ولا وسم صفر صريح.
 *  • مرتجع بنوده null/غايبة/مش قائمة: مجهول (حالة PDF16 المقيسة).
 *  • مرتجع بنوده [] صراحةً: الحكم للوسم والرقم المختوم وحدهما (حكم القارئ
 *    الموقَّع §٢٠/tip30): قارئ القاعدة يوسم الصفر غير المختوم والرقم الغائب،
 *    فالوصول هنا بلا وسم يعني صفرًا صريحًا معروفًا أو كائن شاشة مقبولًا —
 *    تعميم PDF16 عليه كان بيقلب صف عميل مقيس ٥٠٠ إلى ١٠٠٠ وبيكسر ٣ حراس.
 * استثناءان: بنود كسولة لسه ما اتحمّلتش (`itemsLoaded:false` — رؤوس، مش
 * مستند بلا بنود)، وتكلفة مختومة برقم مقروء غير صفر (الرقم دليل، مش صفر).
 */
export function documentItemsMissingUnknown(doc: any, kind: 'invoice' | 'return' = 'invoice'): boolean {
  if (!doc || doc.itemsLoaded === false) return false;
  if (Array.isArray(doc.items) && doc.items.length > 0) return false;
  if (kind === 'return' && Array.isArray(doc.items)) return false;
  if (!(Math.abs(toAmount(doc.total)) > 0.005)) return false;
  const stamped = doc.totalCost;
  if (stamped !== null && stamped !== undefined && !isAmountUnreadable(stamped)
    && Math.abs(toAmount(stamped)) > 0.005) return false;
  return true;
}

export function getInvoiceCost(inv: Invoice, products: Product[]): number {
  // tip25 (حكم المالك): سعر شراء اليوم مش تكلفة بيع فات — في أي دالة وعلى أي مسار.
  // بند بلا costAtSale تكلفته مجهولة: ما تُقدَّرش بسعر الشراء الحالي ولا بصفر معلوم،
  // ويُستبعد ويُسمّى في unknownCostLines. (كان fallback لسعر الشراء، وده اللي كان
  // بيطلّع تكلفة 750 لفاتورة قديمة 5×200 وسعر شراء النهارده 150.)
  // تعريف واحد: نفس isLineCostUnknown الذي يعدّ السطور المجهولة ويستبعدها من الربح المعروف
  // 1.7.49 (A1): الجزء المعروف/المقدَّر من سطر مختلط يدخل التكلفة،
  // والجزء المجهول وحده اللي بيخرج ويتسمّى — مش السطر كله.
  return (Array.isArray(inv.items) ? inv.items : []).reduce((sum, item) => sum + splitLineCostParts(item, 'sale').valuedCost, 0);
}

/**
 * tip25: هل المرتجع مجهول التكلفة؟ الوسم ممكن يكون على المرتجع أو على بنوده.
 * البنود محفوظة في items_json، فالوسم بيعيش لفة الحفظ/التحميل حتى لو جدول المرتجعات مافيهوش عمود ليه.
 */
export function returnCostIsUnknown(ret: Return): boolean {
  if ((ret as any).costUnknown) return true;
  // tip30: بنود المرتجع التالفة (`dataDamaged`) مش دليل على تكلفة معروفة. المجموع المخزَّن
  // رقم مكتوب، لكن البنود اللي تفسّره مش موجودة — فالقارئ بيقول «مجهول» زي ما العدّاد بيقول،
  // بدل ما سطر واحد ياخد حكمين. (r2: بنود `[]` سليمة ⇒ تفضل معروفة.)
  if ((ret as any).dataDamaged === true) return true;
  if (documentItemsMissingUnknown(ret, 'return')) return true;
  return (Array.isArray(ret.items) ? ret.items : []).some((it: any) => it && it.costUnknown === true);
}

/**
 * تكلفة مرتجع عميل — بترجّع `{ cost, unknown }` مش رقماً.
 * الشكل ده مقصود (tip30-mب-ج): رقم مجرّد معناه «تكلفة معروفة»، فأي منادي بيجمعه في إجمالي
 * بيحوّل المجهول صفراً معلوم. الوسم المرفوع ⇒ `cost: 0` و`unknown: true`، والمنادي يستبعد
 * ويسمّي بدل ما يجمع.
 * **تصحيح (١١ ديسمبر):** كان مكتوب هنا «tip25 (حكم المالك): لا سقوط لسعر شراء اليوم» — وده **ادعاء
 * بلا مصدر**: بحث في سجل رسائل المالك (٢٣ نوفمبر ← ١١ ديسمبر) ما لقيش حكم بالكلام ده، والمعامل
 * `_products` نفسه مكانش مستخدم في الدالة أصلاً. الحكم الحقيقي (المالك، ١١ ديسمبر): تكلفة المرتجع
 * بسعر الشراء على الصنف — **وقت الشراء لو متسجل**، وإلا **سعر النهاردة بوسم «تقديري»**، والتقديري
 * ما يتحسبش رقم مؤكد في الربح. **اللي منفَّذ ومقيس:** مفيش سقوط لسعر شراء النهاردة — لا في
 * `getInvoiceCost` ولا في `isLineCostUnknown` (الصفر مش تكلفة). **واللي لسه مش منفَّذ:** النص التاني
 * بس — سعر النهاردة **موسوم «تقديري»** وخارج الربح المؤكد، ومحتاج حقل `costEstimated` على السطر +
 * استبعاده من الربح + وسمه على الشاشة والورق (المعيار: `PHASE4-ACCEPTANCE-CRITERIA.md` §١٩).
 * لحد ما يتنفذ، المجهول بيفضل مجهولاً — ومفيش صفر تقديري صامت، ومفيش fallback لسعر النهاردة.
 * المرتجع المختلط تُقيَّم بنوده المعروفة وتُسمّى المجهولة (نفس getInvoiceCost).
 */
export function getReturnCost(ret: Return, _products: Product[] = []): { cost: number; unknown: boolean; unknownAmount: number; estimatedAmount: number; estimatedCost: number } {
  const items = Array.isArray(ret.items) ? ret.items : [];
  if (items.length === 0) {
    // PDF16 (٧): بنود غايبة (null/مش قائمة) وإجمالي غير صفر وبلا تكلفة
    // مختومة مقروءة = مجهول. أما [] الصريحة فحكمها للوسم/المختوم تحت (§٢٠).
    if (documentItemsMissingUnknown(ret, 'return')) {
      return { cost: 0, unknown: true, unknownAmount: toAmount(ret.total), estimatedAmount: 0, estimatedCost: 0 };
    }
    // بلا بنود: الرقم الوحيد المتاح هو totalCost — ويبقى مجهولاً لو المرتجع موسوم مجهولاً،
    // حتى لو الرقم مكتوب (500 مثلاً). الكتابة الموسومة مش دليل على التكلفة.
    if (returnCostIsUnknown(ret)) return { cost: 0, unknown: true, unknownAmount: toAmount(ret.total), estimatedAmount: 0, estimatedCost: 0 };
    // tip30: خلية مخزَّنة NULL أو مقروءة كلاماً ⇒ مجهول، مش صفر. أما **غياب الحقل** من الكائن
    // فمش حكم قراءة: القارئ (db.cjs:1316) بيوسم المرتجع القديم `costUnknown` لما `total_cost`
    // يكون NULL وبنوده [] — فالوسم هو اللي بيحكم، وغياب الحقل في كائن مبني باليد ما يقلبش
    // رقم شاشة اتقبل (قياس: صف العميل كان بيطلع ١٠٠٠ بدل ٥٠٠ على مرتجع بلا حقل تكلفة).
    if (ret.totalCost === null || (ret as any).totalCostUnreadable === true) {
      return { cost: 0, unknown: true, unknownAmount: toAmount(ret.total), estimatedAmount: 0, estimatedCost: 0 };
    }
    // §٢٠: الصفر مش تكلفة معروفة. مرتجع بلا بنود وتكلفته صفر مفيهوش حاجة تثبت إن الصفر تكلفة
    // حقيقية، فبيتعامل مجهولاً ويُعدّ ويُسمّى بدل ما يدخل الربح المعروف كأنه رقم.
    // §٢٠ (حكم القارئ، ١١ ديسمبر): الإصلاح في **القارئ** (`electron/db.cjs` — الصفر بلا بنود وبلا
    // وسم بيوصل هنا موسوماً)، مش هنا. الدالة دي بتستقبل كائنات مبنية باليد في تستات قائمة، وغياب
    // الحقل من كائن مبني باليد مش حكم قراءة — قياس موثَّق: صف العميل طلع ١٠٠٠ بدل ٥٠٠ لما اعتبرناه مجهولاً.
    // H864: نص غير مقروء في `totalCost` كان بيتحوّل صفر «معلوم» عند حدّ القراية.
    // المجهول يفضل مجهولاً، مش صفر.
    if (isAmountUnreadable(ret.totalCost)) return { cost: 0, unknown: true, unknownAmount: toAmount(ret.total), estimatedAmount: 0, estimatedCost: 0 };
    return { cost: toAmount(ret.totalCost), unknown: false, unknownAmount: 0, estimatedAmount: 0, estimatedCost: 0 };
  }
  // 1.7.49 (A1): التقسيم بالأجزاء المخزَّنة — مرتجع ٨ (٥@١٠٠ معروف + ٣ مجهول)
  // في سطر واحد تكلفته المعروفة ٥٠٠ والمجهول من مبلغه ٩٠٠، مش صفر والكل مجهول.
  let cost = 0;
  let unknownAmount = 0;
  let estimatedAmount = 0;
  let estimatedCost = 0;
  let anyValued = false;
  const grossLines = items.reduce((sum, item) => sum + toAmount((item as any).total), 0);
  const netScale = grossLines > 0 ? toAmount(ret.total) / grossLines : 1;
  for (const item of items) {
    const split = splitLineCostParts(item, 'return');
    cost += split.valuedCost;
    estimatedCost += split.estimatedCost;
    if (split.knownQty > 0.000001 || split.estimatedQty > 0.000001) anyValued = true;
    const lineNet = toAmount((item as any).total) * netScale;
    if (split.quantity > 0) {
      unknownAmount += lineNet * (split.unknownQty / split.quantity);
      estimatedAmount += lineNet * (split.estimatedQty / split.quantity);
    }
  }
  // tip30: مفيش ولا جزء مقيَّم ⇒ مفيش رقم. الرجوع بـ`{0, false}` بيقول
  // «تكلفتها صفر» بينما الوسم بيقول «مش عارفها» — نفس السطر بحكمين.
  // BigSim: بلا تقريب لكل مرتجع — التقريب عند الإجمالي فقط (كان يضيف 0.67 على 1,537 مرتجعًا).
  if (!anyValued) return { cost: 0, unknown: true, unknownAmount, estimatedAmount: 0, estimatedCost: 0 };
  // EC-43 (محاكاة الحالات الحدّية 2026-12-30): تكلفة المرتجع المختومة على المستند
  // (`totalCost`) هي الرقم المحسوب وقت الإنشاء من أجزاء الطبقات، بينما
  // `costAtSale` على السطر متوسط مقرَّب للوحدة (63.14 × 2 = 126.28 والصح
  // المختوم 126.29). إعادة الحساب من المتوسط كانت بتضيّع قرشًا من الربح في كل
  // مرتجع جزئي من طبقات مختلفة التكلفة. المختوم يحكم لما كل الأجزاء مقيّمة
  // والفرق في حدود تقريب القرش (≤ ٥ قروش)؛ فرق أكبر = مستند متعارض،
  // فالسطور تحكم ولا يُبتلع تعارض حقيقي.
  // دمج BigSim+EC: مختومٌ فرقه عن حاصل السطور الدقيق ≤ نصف قرش هو مجرد تقريب
  // ذلك الحاصل نفسه — فالدقيق يحكم بلا تقريب لكل مرتجع (قاعدة BigSim)، ولا
  // يحكم المختوم إلا لما فرقه أكبر من نصف قرش (دليل أن المتوسط نفسه مقرَّب،
  // حالة EC) وفي حدود ٥ قروش. كده الرقمان المقيسان يعيشوا معًا.
  const stamped = (ret as any).totalCost;
  const stampedReadable = stamped !== null && stamped !== undefined && !isAmountUnreadable(stamped);
  const stampedDiff = stampedReadable ? Math.abs(toAmount(stamped) - cost) : Infinity;
  const useStamped = stampedReadable && unknownAmount <= 0.000001 && estimatedCost <= 0.000001
    && stampedDiff > 0.005000001 && stampedDiff <= 0.05;
  return {
    cost: useStamped ? roundMoney(toAmount(stamped)) : cost, unknown: false,
    unknownAmount,
    estimatedAmount,
    estimatedCost
  };
}

/**
 * tip25 (الجولة الثانية، بند 3): مطابقة كميات الطبقات مع رصيد الصنف.
 * الرصيد والطبقات مصدران لنفس الحقيقة؛ إن اختلفا فالمحل يرى رقماً في الشاشة ورقماً في
 * التكلفة بلا أن يدري. هنا يُقاس الفرق ويُسمّى صنفاً صنفاً — قبل أي تغيير في السلوك.
 */
/**
 * tip30-١٣ (حكم المالك، 11 ديسمبر): وحدات مستندات أول المدة اللي **مالهاش طبقة**. الرصيد المعدود
 * بيعدّها (هي على الرف فعلاً)، والطبقات مابتعدهاش، فمطابقة الرصيد مع الطبقات كانت بترمي إنذار
 * كاذب على كل مستند من النوع ده — وإنذار كاذب بيعوّد المحاسب على تجاهل الإنذارات.
 */
export function getOpeningDocUnitsWithoutLayers(
  openingDocs: any[] | undefined,
  layers: any[] | undefined,
  products?: any[]
): Map<string, number> {
  // ١٢ ديسمبر (قارئ الاستخدام): طبقة أول المدة بتتكتب بـ`receiptId = 'opening:' + doc.id`
  // (openingInventory.ts:558)، والمقارنة كانت بـ`doc.id` وحده — فالمطابقة ما كانتش بتحصل أبداً،
  // وكل وحدات المستند المعتمد كانت بتنضاف فوق الطبقات الحقيقية في getStockLayerDrift،
  // والإنذار الكاذب «رصيد 40 وطبقاته 80» كان بيطبع في ورقة التكلفة كمان.
  const layerDocKey = (receiptId: unknown) => String(receiptId || '').replace(/^opening:/, '');
  const keys = new Set((layers || []).map((l) => `${layerDocKey((l as any)?.receiptId)}|${String((l as any)?.productId || '')}`));
  const out = new Map<string, number>();
  for (const d of openingDocs || []) {
    if (!d || !d.id || !isOpeningDocApproved(d)) continue;
    for (const it of (d.items || [])) {
      const pid = String(it?.productId || '');
      if (!pid) continue;
      if (keys.has(`${String(d.id)}|${pid}`)) continue;
      const qty = Number(it?.quantity) || 0;
      if (!(qty > 0)) continue;
      out.set(pid, (out.get(pid) || 0) + qty);
    }
  }
  // R-061: وحدات مستند بيعت كلها لا تُضاف — السقف هو فجوة الرصيد عن الطبقات فعلاً.
  if (products && products.length) {
    const layerQty = new Map<string, number>();
    for (const l of layers || []) {
      const pid = String((l as any)?.productId || '');
      if (pid) layerQty.set(pid, (layerQty.get(pid) || 0) + toAmount((l as any)?.quantity));
    }
    for (const [pid, qty] of [...out]) {
      const prod = products.find((x: any) => String(x?.id || '') === pid);
      if (!prod) continue;
      const gap = Math.max(0, toAmount(prod.currentStock) - (layerQty.get(pid) || 0));
      if (gap <= 0.000001) out.delete(pid);
      else if (qty > gap) out.set(pid, gap);
    }
  }
  return out;
}

export function getStockLayerDrift(
  products: Product[] = [],
  layers: any[] = [],
  options: { docUnitsByProduct?: Map<string, number>; explainedShortfallByProduct?: Map<string, number> } = {}
): {
  products: number;
  totalDifference: number;
  rows: Array<{ productId: string; name: string; currentStock: number; layerQuantity: number; difference: number; explainedShortfall?: number }>;
  /** tip25: طبقات لصنف اتمسح — كانت خارج المطابقة تماماً لأن الحلقة كانت على الأصناف وحدها */
  orphanLayers: Array<{ productId: string; quantity: number }>;
  orphanQuantity: number;
  /** وحدات مستندات أول المدة اللي مالهاش طبقة — داخلة في المقارنة ومسمّاة */
  docOnlyUnits: number;
} {
  const byProduct = new Map<string, number>();
  for (const l of layers || []) {
    const id = String((l as any)?.productId || '');
    if (!id) continue;
    byProduct.set(id, (byProduct.get(id) || 0) + (Number((l as any)?.quantity) || 0));
  }
  let docOnlyUnits = 0;
  for (const [id, qty] of options.docUnitsByProduct || []) {
    byProduct.set(id, (byProduct.get(id) || 0) + (Number(qty) || 0));
    docOnlyUnits += Number(qty) || 0;
  }
  const rows: Array<{ productId: string; name: string; currentStock: number; layerQuantity: number; difference: number; explainedShortfall?: number }> = [];
  let totalDifference = 0;
  for (const p of products || []) {
    const id = String((p as any)?.id || '');
    const stock = roundMoney(Number((p as any)?.currentStock) || 0);
    const layerQuantity = roundMoney(byProduct.get(id) || 0);
    const difference = roundMoney(stock - layerQuantity);
    // قرار المالك (١١/١٢): البيع الزيادة مسموح، فالرصيد ينزل تحت الطبقات. النقص المسجَّل وقت
    // البيع **يفسّر** الفرق، وما يبقاش انحرافاً — وإلا العلامة تصرخ على حالة إحنا قصدناها
    // والفرق الحقيقي يغرق في الضوضاء. الفرق اللي مالوش تفسير يفضل انحرافاً بعلامته.
    const explained = roundMoney(Math.max(0, Number((options.explainedShortfallByProduct || new Map()).get(id)) || 0));
    const unexplained = explained > 0 && difference < 0
      ? roundMoney(Math.min(0, difference + explained))
      : difference;
    if (Math.abs(unexplained) < 0.00005) continue;
    totalDifference = roundMoney(totalDifference + unexplained);
    rows.push({ productId: id, name: String((p as any)?.name || id), currentStock: stock, layerQuantity, difference: unexplained, ...(explained > 0 ? { explainedShortfall: explained } : {}) });
  }
  // tip25 (حمرة p2-stock-layer-drift/D3): الحلقة فوق كانت على الأصناف، فطبقة صنف اتمسح ما كانتش
  // بتظهر في التقرير خالص — لا في العدّ ولا في الفرق. الكمية موجودة على الرف والصنف مش موجود،
  // وده بالظبط اللي لازم يُسمّى بدل ما يختفي.
  const knownProductIds = new Set((products || []).map(p => String((p as any)?.id || '')));
  const orphanRows: Array<{ productId: string; quantity: number }> = [];
  let orphanQuantity = 0;
  for (const [productId, quantity] of byProduct) {
    if (knownProductIds.has(productId)) continue;
    const q = roundMoney(quantity);
    if (Math.abs(q) < 0.00005) continue;
    orphanRows.push({ productId, quantity: q });
    orphanQuantity = roundMoney(orphanQuantity + q);
  }
  return { products: rows.length, totalDifference, rows, orphanLayers: orphanRows, orphanQuantity, docOnlyUnits: roundMoney(docOnlyUnits) };
}

/** ملخص الأرباح الموحد لفترة معينة */
/**
 * AG-P2-M4: تكلفة البند غير معروفة (لا costAtSale ولا سعر شراء للصنف).
 * البيع بتكلفة غير معروفة لا يُقرأ ربحاً كاملاً — يُعرض على أنه غير معروف ويُحسب على حدة.
 */
/**
 * tip25-ج: أسطر فاتورة سعرها غير مقروء — تُعدّ وتُسمّى، وإجماليها غير معروف.
 * السطر الموسوم `priceUnreadable` أو الذي سعره نص لا يُقرأ كمعدَّل يدخل هنا؛ الحكم واحد للشاشة
 * والورقة والمجاميع، لا ثلاث نسخ تتباعد.
 */
export function getInvoiceUnreadablePriceLines(invoice: any): { count: number; names: string[]; totalUnreadable: boolean } {
  const names: string[] = [];
  let count = 0;
  for (const item of (invoice && invoice.items) || []) {
    if (!item) continue;
    const flagged = item.priceUnreadable === true;
    const textPrice = typeof item.unitPrice === 'string' && !(toAmount(item.unitPrice) > 0) && String(item.unitPrice).trim() !== '';
    if (!flagged && !textPrice) continue;
    count += 1;
    const name = String(item.productName || '').trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return { count, names, totalUnreadable: count > 0 || (invoice && invoice.priceUnreadable === true) };
}

export function isLineCostUnknown(item: any, _product?: Product | null): boolean {
  // tip25 (حكم المالك، 10 ديسمبر): تعريف واحد للتكلفة المعروفة، وكل الدوال بتقرأ منه:
  // التكلفة معروفة فقط لو costAtSale رقم منتهٍ أكبر من صفر، والبند غير موسوم costUnknown.
  // الوسم وحده يكفي للحكم بالجهل مهما قال costAtSale؛ والصفر ليس تكلفة معروفة — لأن مسار
  // الكتابة نفسه بيكتب costAtSale: 0 مع الوسم لما التكلفة مجهولة، وسطر صفر بلا وسم هو
  // بالظبط اللي البج بيكتبه. الخطأ في اتجاه «مجهول» ظاهر وآمن؛ الخطأ في اتجاه «معروف»
  // ربح كامل صامت على بضاعة ما نعرفش تكلفتها.
  if (!item) return true;
  if (item.costUnknown === true) return true;
  const atSale = item.costAtSale;
  if (atSale === null || atSale === undefined) return true;
  // الرقم الموجب معروف، والصفر الصريح بدليله معروف (هدية) — والصفر
  // العاري مجهول كما كان.
  return !costValueIsKnown(item, atSale);
}

/**
 * AG-P2-M75: تكلفة **مقدَّرة** — رقم موجود لكنه مش مقاس: كمية ملهاش طبقة ولا فاتورة شراء،
 * اتقيّمت بسعر وقت البيع (سعر شراء الصنف) عشان السطر ما يقعدش بلا رقم.
 *
 * الفرق عن المجهول: المجهول مفيهوش رقم، والمقدَّر فيه رقم **مش مؤكد** — فالربح المؤكد بيستبعده
 * وبيسمّيه، بدل ما الصفر يمسح الرقم (قاعدة المالك: الكتابة عمرها ما تستبدل نصاً مخزَّناً بصفر)
 * وبدل ما التقدير يتقرا تكلفة مقاسة.
 */
export function isLineCostEstimated(item: any): boolean {
  if (!item) return false;
  // 1.7.49 (A1): سطر مختلط فيه جزء مقدَّر وجزء مجهول — التقدير يفضل مسمّى
  // باسمه بدل ما الوسم المجهول يبلعه. الحكم من الأجزاء المخزَّنة نفسها.
  if (Array.isArray((item as any).returnCostParts) && (item as any).returnCostParts.length > 0) {
    return splitLineCostParts(item, 'return').hasEstimated;
  }
  if ((item as any).costEstimated !== true) return false;
  return splitLineCostParts(item, 'sale').hasEstimated;
}

export interface LineCostSplit {
  quantity: number;
  knownQty: number;
  unknownQty: number;
  estimatedQty: number;
  knownCost: number;
  estimatedCost: number;
  /** التكلفة المقيَّمة كلها (معروف + مقدَّر) — اللي بيدخل التكلفة الخام */
  valuedCost: number;
  hasUnknown: boolean;
  hasEstimated: boolean;
  allUnknown: boolean;
}

/**
 * 1.7.49 (A1 — محاكاة أخيرة على 1.7.48): سطر واحد مختلط معروف/مجهول.
 * مرتجع ٨ (٥ معروف @١٠٠ + ٣ مجهول) في سطر واحد كان بيطلع ربح مؤكد ١٠٠٠
 * والصح ٠، لأن الوسم على السطر كله كان بيبلع الجزء المعروف. وبيع جزئي
 * فوق المخزون في سطر واحد كان بيخسر ربح الجزء المعروف كله، بينما نفس
 * البيع مقسوم سطرين بيحتفظ بيه — الرقم ما ينفعش يتغيّر بشكل التسجيل.
 * الحكم: قارئات الربح تقسّم السطر بأجزائه المخزَّنة (`returnCostParts`
 * للمرتجع، `consumedLayers`+`stockShortfall`+`unknownQty` للبيع)،
 * والإيراد بيتقسم بنسبة الكمية. سطر قديم بلا أجزاء يفضل بحكمه القديم:
 * الوسم غلّاب على السطر كله.
 */
export function splitLineCostParts(item: any, kind: 'sale' | 'return'): LineCostSplit {
  const qty = Math.max(0, toAmount(item && item.quantity));
  const out: LineCostSplit = {
    quantity: qty, knownQty: 0, unknownQty: 0, estimatedQty: 0,
    knownCost: 0, estimatedCost: 0, valuedCost: 0,
    hasUnknown: false, hasEstimated: false, allUnknown: false
  };
  if (!item || !(qty > 0)) { out.allUnknown = true; out.hasUnknown = true; return out; }
  const EPS = 0.000001;
  const addPart = (partQty: number, unitCost: number | null, unknown: boolean, estimated: boolean) => {
    // N4: تكلفة السطر المركّب = Σ(كمية الجزء × تكلفته) بسقف كمية السطر كلها —
    // سقف كل جزء وحده كان يسمح لمجموع الأجزاء بتجاوز كمية السطر فيتضخم الربح/التكلفة.
    const remaining = Math.max(0, qty - (out.knownQty + out.unknownQty + out.estimatedQty));
    const q = Math.max(0, Math.min(partQty, remaining));
    if (!(q > EPS)) return;
    if (unknown || unitCost === null || unitCost < 0) { out.unknownQty += q; return; }
    if (estimated) { out.estimatedQty += q; out.estimatedCost += q * unitCost; return; }
    out.knownQty += q; out.knownCost += q * unitCost;
  };
  const finish = (): LineCostSplit => {
    // أي كمية الأجزاء ما غطّتهاش مجهولة — ما تتخترعش لها تكلفة.
    const accounted = out.knownQty + out.unknownQty + out.estimatedQty;
    if (accounted < qty - EPS) out.unknownQty += qty - accounted;
    // BigSim 20k: لا تقريب لكل سطر — 53,527 سطرًا قرّب كلٌّ منها لقرش فزادت التكلفة
    // 8.55 جنيه عن الجمع الدقيق. التكلفة تبقى كسرًا دقيقًا هنا، والتقريب مرة واحدة
    // عند الإجمالي المعروض (getProfitSummary/صف العميل/تنسيق الشاشة).
    out.valuedCost = out.knownCost + out.estimatedCost;
    out.hasUnknown = out.unknownQty > EPS;
    out.hasEstimated = out.estimatedQty > EPS;
    out.allUnknown = out.hasUnknown && !(out.knownQty > EPS) && !(out.estimatedQty > EPS);
    return out;
  };

  if (kind === 'return') {
    const parts = Array.isArray(item.returnCostParts) ? item.returnCostParts : null;
    if ((!parts || parts.length === 0)
      && (toAmount(item.unknownQty) > EPS || toAmount(item.stockShortfall) > EPS)) {
      // مرتجع جزئي بلا شرائح: نفس حكم البيع — المجهول بقدر كميته
      // المسمّاة وحده، والباقي معروف بتكلفته المختومة.
      const unk = Math.min(qty, Math.max(toAmount(item.unknownQty), toAmount(item.stockShortfall)));
      const rawScalar = item.costAtSale;
      const scalarKnown = rawScalar !== null && rawScalar !== undefined
        && String(rawScalar).trim() !== '' && !isAmountUnreadable(rawScalar)
        && (toAmount(rawScalar) > 0 || (toAmount(rawScalar) === 0 && item.costKnownZero === true));
      if (scalarKnown && unk < qty - EPS) {
        addPart(unk, null, true, false);
        addPart(qty - unk, toAmount(rawScalar), false, item.costEstimated === true);
        return finish();
      }
    }
    if (parts && parts.length > 0) {
      for (const part of parts) {
        if (!part) continue;
        const unit = part.unitCost === null || part.unitCost === undefined ? null : toAmount(part.unitCost);
        addPart(toAmount(part.quantity), unit, part.unknown === true, part.estimated === true || part.shortfall === true);
      }
      // وسم «مجهول» على السطر بلا جزء مجهول يفسّره: الوسم غلّاب (زي البيع).
      if (item.costUnknown === true && !(out.unknownQty > EPS) && (out.knownQty > EPS || out.estimatedQty > EPS)) {
        out.unknownQty = qty; out.knownQty = 0; out.estimatedQty = 0; out.knownCost = 0; out.estimatedCost = 0;
      }
      return finish();
    }
  } else {
    const hasStoredParts = (Array.isArray(item.consumedLayers) && item.consumedLayers.length > 0)
      || toAmount(item.stockShortfall) > EPS || toAmount(item.unknownQty) > EPS
      || toAmount(item.consumedFutureStock) > EPS;
    if (hasStoredParts) {
      for (const seg of returnSegmentsForLine(item, 0, '')) {
        addPart(seg.quantity, seg.unitCost, seg.unknown === true, seg.estimated === true);
      }
      return finish();
    }
  }

  // سطر قديم بلا أجزاء مخزَّنة: الحكم القديم على السطر كله.
  if (isLineCostUnknown(item)) { out.unknownQty = qty; return finish(); }
  if (item.costEstimated === true) {
    out.estimatedQty = qty; out.estimatedCost = toAmount(item.costAtSale) * qty; return finish();
  }
  out.knownQty = qty; out.knownCost = toAmount(item.costAtSale) * qty; return finish();
}

/** هل في السطر جزء مجهول التكلفة (ولو باقيه معروف)؟ */
export function hasUnknownCostPart(item: any, kind: 'sale' | 'return'): boolean {
  return splitLineCostParts(item, kind).hasUnknown;
}

/**
 * AG-P2-س5: بنود البيع والمرتجع اللي تكلفتها غير معروفة — عددها وأسماء أصنافها.
 * الورقة المطبوعة لازم تسمّي اللي استبعدته من تكلفة المبيعات: محاسب بيقرأ 200.00 مش عارف
 * إذا كانت التكلفة غطّت كل سطر بيع ولا لأ، مش محاسب مطمَّن.
 */
export function getUnknownCostSaleLines(
  invoices: Invoice[],
  returns: Return[],
  products: Product[]
): { count: number; names: string[]; value: number; unreadableCount: number; unreadableNames: string[] } {
  const names: string[] = [];
  let count = 0;
  let value = 0;
  // ١١ ديسمبر (كسر المدقق على tip34): الفاتورة اللي مبلغها غير مقروء بتخرج من تكلفة المبيعات
  // كلها (إيرادها وتكلفتها)، وكانت بتخرج **بلا ما تتسمّى** — فالورق يقول «لا سطور مستبعدة»
  // وهو مستبعد. دلوقتي بتتعدّ وتتسمّى برقمها في سطر لوحدها، لأن سببها مختلف: مش تكلفة مجهولة،
  // دي ورقة كاملة ما تتقراش.
  let unreadableCount = 0;
  const unreadableNames: string[] = [];
  const addUnreadable = (raw?: string) => {
    const name = String(raw || '').trim();
    if (name && !unreadableNames.includes(name)) unreadableNames.push(name);
  };
  const addName = (raw?: string) => {
    const name = String(raw || '').trim();
    if (name && !names.includes(name)) names.push(name);
  };
  for (const inv of invoices) {
    if (invoiceHasUnreadableAmount(inv)) {
      unreadableCount += 1;
      addUnreadable((inv as any).number || (inv as any).id);
      continue;
    }
    // tip30-٢: المستند اللي بنوده لا تُقرأ تكلفته غير معروفة كسطر بلا تكلفة — يُعدّ ويُسمّى
    // برقمه ومبلغه، وإلا طبع الورق «لا سطور مستبعدة» وهو مستبعد.
    if ((inv as any).dataDamaged === true) {
      count += 1;
      value += toAmount((inv as any).total);
      addName((inv as any).number || (inv as any).id);
      continue;
    }
    // PDF16 (٧): بلا بنود وإجمالي غير صفر = مستبعد مسمّى برقمه زي التالف.
    if (documentItemsMissingUnknown(inv)) {
      count += 1;
      value += toAmount((inv as any).total);
      addName((inv as any).number || (inv as any).id);
      continue;
    }
    for (const item of inv.items || []) {
      const product = products.find(p => p.id === item.productId);
      if (!splitLineCostParts(item, 'sale').hasUnknown) continue;
      count += 1;
      addName((item as any).productName || (product ? product.name : ''));
    }
  }
  for (const ret of liveReturns(returns)) {
    if (returnHasUnreadableAmount(ret)) {
      unreadableCount += 1;
      addUnreadable((ret as any).number || (ret as any).id);
      continue;
    }
    if ((ret as any).dataDamaged === true) {
      count += 1;
      value += toAmount((ret as any).total);
      addName((ret as any).number || (ret as any).id);
      continue;
    }
    // مرتجع بلا بنود (غايبة أو []) وتكلفته مجهولة بحكم getReturnCost نفسه
    // (وسم/رقم غائب/بنود غايبة) يُعدّ ويُسمّى زي الملخص — تعريف واحد لا اثنان.
    if ((!Array.isArray(ret.items) || ret.items.length === 0) && getReturnCost(ret, products).unknown) {
      count += 1;
      value += toAmount((ret as any).total);
      addName((ret as any).number || (ret as any).id);
      continue;
    }
    // A1: الجزء المجهول وحده يُعدّ ويُسمّى بقيمته النسبية — المعروف في نفس السطر مش مجهول
    for (const item of ret.items || []) {
      const split = splitLineCostParts(item, 'return');
      if (!split.hasUnknown) continue;
      count += 1;
      value += split.quantity > 0
        ? toAmount((item as any).total) * (split.unknownQty / split.quantity)
        : toAmount((item as any).total);
      addName((item as any).productName);
    }
  }
  return { count, names, value: roundMoney(value), unreadableCount, unreadableNames };
}

/**
 * التكلفة المخزَّنة على السطر **صفر أو غائبة** — لا نص غير مقروء (الحالة دي مسمّاة لوحدها في
 * `collectUnreadableAmounts`، وعلاجها مختلف: تصحيح نص مش إدخال رقم).
 */
function storedCostIsZero(item: any): boolean {
  if (!item) return false;
  const raw = (item as any).costAtSale;
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw === 0;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return true;
    if (isAmountUnreadable(raw)) return false;
    return toAmount(raw) === 0;
  }
  return false;
}

/**
 * AG-P2-M88 (قرار المالك، ١٢ ديسمبر): **إيراد الفاتورة من قارئ واحد**.
 *
 * العيب المقيس: جدول العملاء (الأكثر شراءً) كان بيجمع `inv.total` خاماً، وجدول الأصناف (الأكثر
 * مبيعاً) كان بيوزّع الإيراد على السطور بنسبة `total/subtotal` — ففاتورة مبلغها نص غير مقروء كانت
 * تطلع **40.00** في جدول العملاء و**160.00** في جدول الأصناف لنفس الشهر (فرق 120.00).
 *
 * الحكم واحد مع `getProfitSummary`: الفاتورة اللي مبلغها غير مقروء مستبعدة من الإيراد كله ومسمّاة،
 * والفاتورة المقروءة إيرادها `total` (أو `subtotal` لو الطالب بيحسب قبل الخصم) — والصنف بياخد
 * نصيبه من **نفس** الرقم، مش من جمع سطوره.
 */
export function getInvoiceRevenue(
  inv: Invoice,
  basis: 'after_discount' | 'before_discount' = 'after_discount'
): { value: number | null; unreadable: boolean } {
  if (!inv) return { value: null, unreadable: true };
  if (invoiceHasUnreadableAmount(inv)) return { value: null, unreadable: true };
  const raw = basis === 'before_discount' ? (inv as any).subtotal : (inv as any).total;
  return { value: toAmount(raw), unreadable: false };
}

/**
 * AG-P2-M70 (تقرير ١٢ ديسمبر): بنود البيع والمرتجع اللي **التكلفة المخزَّنة عليها صفر** —
 * العدد والأسماء وقيمة مبيعاتها، مقسومة إلى موسومة `costUnknown` وغير موسومة.
 *
 * العيب اللي بيقفله العدّاد: بند تكلفته صفر بيدخل الحساب كأنه ربح كامل — فالربح يطلع أعلى من
 * الحقيقي بلا ما حد يسمّي البند. القارئ (`isLineCostUnknown`) بيعامل الصفر «مش تكلفة معروفة»،
 * فالبند بيخرج من الربح المؤكد — لكن المحل ما كانش يشوف **كام بند** ولا **أنهي صنف** ولا
 * **قد إيه مبيعات** واقفة على صفر. العدّاد ده بيسمّيهم على صفحة الأرباح.
 *
 * والقسمة مقصودة: الصف اللي **مش** موسوم هو الأخطر — صفر مخزَّن يقراه أي قارئ بسيط «تكلفة
 * معروفة» (ربح كامل)، والوسم هو اللي بيمنع ده.
 */
export function getZeroCostSaleLines(
  invoices: Invoice[] = [],
  returns: Return[] = [],
  products: Product[] = []
): { count: number; stamped: number; unstamped: number; salesValue: number; names: string[] } {
  const names: string[] = [];
  let count = 0;
  let stamped = 0;
  let unstamped = 0;
  let salesValue = 0;
  const add = (item: any) => {
    if (!item || !storedCostIsZero(item)) return;
    count += 1;
    if (item.costUnknown === true) stamped += 1;
    else unstamped += 1;
    salesValue += toAmount(item.total);
    const name = String(item.productName || '').trim()
      || String((products || []).find(p => p && p.id === item.productId)?.name || '').trim();
    if (name && !names.includes(name)) names.push(name);
  };
  for (const inv of invoices || []) {
    // المستند اللي مبلغه غير مقروء أو بنوده تالفة مسمّى في مكانه — ما يتعدّش مرتين بحكم تاني
    if (invoiceHasUnreadableAmount(inv) || (inv as any).dataDamaged === true) continue;
    for (const item of inv.items || []) add(item);
  }
  for (const ret of liveReturns(returns)) {
    if (returnHasUnreadableAmount(ret) || (ret as any).dataDamaged === true) continue;
    for (const item of ret.items || []) add(item);
  }
  return { count, stamped, unstamped, salesValue: roundMoney(salesValue), names };
}

/**
 * AG-P2 (حكم المراجع 10:45): سجل فيه حقل مالي واحد غير مقروء يُستبعد من الإجمالي الذي كان سيدخله
 * بالكامل — إيراده وتكلفته معاً. عدّ تكلفته على إيراد صفر يختلق خسارة، والخسارة أسوأ من لا رقم.
 */
export function invoiceHasUnreadableAmount(inv: Invoice): boolean {
  const vals: unknown[] = [(inv as any).subtotal, (inv as any).discount, (inv as any).total];
  for (const it of inv.items || []) vals.push((it as any).unitPrice, (it as any).total);
  return vals.some(v => isAmountUnreadable(v));
}

export function returnHasUnreadableAmount(ret: Return): boolean {
  // tip30: **إجمالي المرتجع** هو الحقل اللي الغياب فيه مش صفر — NULL ⇒ مجهول (مقاس: ٣٠٠ ⇒
  // قيمة المرتجعات ٠٫٠٠ وصافي الربح ٩٠٠ بلا سطر). `refundAmount` الغائب فيها معناه صفر
  // (الاسترداد مش إجباري)، فما ينفعش يتحوّل مجهولاً وإلا كل مرتجع قديم بيتستبعد.
  if (isAmountMissing((ret as any).total)) return true;
  const vals: unknown[] = [(ret as any).total, (ret as any).refundAmount];
  for (const it of ret.items || []) vals.push((it as any).unitPrice, (it as any).total);
  return vals.some(v => isAmountUnreadable(v));
}

export function collectionHasUnreadableAmount(col: Collection): boolean {
  return isAmountUnreadable((col as any).amount);
}

export function settlementHasUnreadableAmount(st: CustomerSettlement): boolean {
  return isAmountUnreadable((st as any).amount);
}

export function countSettlementUnreadableFields(st: CustomerSettlement): number {
  return settlementHasUnreadableAmount(st) ? 1 : 0;
}

/**
 * PC-013 (تصحيح ١٥ ديسمبر بعد قياس المدقق): **المحصَّل على فاتورة** = مجموع التحصيلات المربوطة
 * بالفاتورة دي (`invoiceId`)، مش حقل على الفاتورة.
 *
 * العيب المقيس: سقف «المسترد ≤ المحصَّل» كان بيقرا `invoice.paidAmount` — حقل **مش موجود** لا على
 * نوع `Invoice` ولا في جدول `invoices` (الدفع بيتسجل في `collections` بس). النتيجة: المحصَّل
 * دايماً صفر، فمرتجع بكاش على فاتورة مدفوعة كان بيترفض («المسترد 100 أكبر من المحصَّل 0») —
 * يعني السقف قفل باب المرتجعات النقدية كلها بدل ما يمنع الكاش الزيادة.
 *
 * نفس تعريف الورق: `invoicePrint` بيحسب «المدفوع على الفاتورة» من التحصيلات المربوطة بالفاتورة.
 * التحصيل غير المقروء ما بيتحسبش صفراً بالصمت — بيتعدّ ويُسمّى، والبوابة بتقول للمحل إن فيه
 * مبلغ مش مقروء مش داخل الحساب.
 */
export function collectedOnInvoice(
  invoiceId: string,
  collections: Collection[] = []
): { total: number; unreadable: number } {
  const id = String(invoiceId || '');
  let total = 0;
  let unreadable = 0;
  if (!id) return { total: 0, unreadable: 0 };
  for (const c of collections || []) {
    if (!c || String((c as any).invoiceId || '') !== id) continue;
    if (collectionHasUnreadableAmount(c)) { unreadable++; continue; }
    total += Number((c as any).amount) || 0;
  }
  return { total: Math.round(total * 100) / 100, unreadable };
}

/**
 * AG-P2: مبلغ مخزَّن لا يُقرأ («غير محدد»، «150-200») لا يُحسب صفراً — يُعدّ ويُسمّى، ويُستبعد من
 * الأرباح والأرصدة كأنه مجهول. الدالة تعدّ كل حقل على حدة، فنصان غير مقروءين = اثنان.
 */
/**
 * R-008: «المتبقي على الفاتورة» تعريف واحد لكل سطح (تعديل/طباعة/قائمة/تحصيل/مخاطر):
 * الإجمالي − المحصَّل المرتبط − صافي المرتجعات السارية على الفاتورة + المسترد نقدًا عليها.
 * السالب = رصيد دائن للعميل على هذه الفاتورة.
 */
export function invoiceRemaining(
  inv: { id?: unknown; total?: unknown },
  collections: Collection[] = [],
  returns: Return[] = [],
  settlements: CustomerSettlement[] = []
): { remaining: number; credit: number; linkedPaid: number; returnsNet: number; refunds: number; settlementsNet: number; unreadable: number } {
  const id = String((inv as any)?.id || '');
  const linked = collectedOnInvoice(id, collections || []);
  let returnsNet = 0; let refunds = 0; let unreadable = linked.unreadable;
  for (const r of liveReturns(returns || [])) {
    if (String((r as any)?.invoiceId || '') !== id) continue;
    if (returnHasUnreadableAmount(r as any)) { unreadable += 1; continue; }
    returnsNet += toAmount((r as any).total);
    refunds += toAmount((r as any).refundAmount);
  }
  // EC-20..25 (محاكاة الحالات الحدّية 2026-12-30): تسوية مربوطة بفاتورة
  // (ملف الموبايل/الاستيراد بيحمل invoiceId) كانت بتتخصم من رصيد العميل
  // و«المتبقي على الفاتورة» يفضل كاملًا — شاشة التحصيل تقترح تحصيل فاتورة
  // اتسوّت بالكامل. التسوية المربوطة تنقص المتبقي زي التحصيل المربوط؛
  // العامة بلا ربط تفضل على رصيد العميل وحده.
  let settlementsNet = 0;
  for (const s of settlements || []) {
    if (String((s as any)?.invoiceId || '') !== id) continue;
    if (settlementHasUnreadableAmount(s as any)) { unreadable += 1; continue; }
    settlementsNet += toAmount((s as any).amount);
  }
  const remaining = roundMoney(toAmount((inv as any)?.total) - linked.total - returnsNet + refunds - settlementsNet);
  return {
    remaining,
    credit: remaining < -0.004 ? roundMoney(-remaining) : 0,
    linkedPaid: linked.total,
    returnsNet: roundMoney(returnsNet),
    refunds: roundMoney(refunds),
    settlementsNet: roundMoney(settlementsNet),
    unreadable
  };
}

export function collectUnreadableAmounts(
  invoices: Invoice[] = [],
  returns: Return[] = [],
  data: { collections?: Collection[]; customerSettlements?: CustomerSettlement[]; customers?: Customer[]; products?: Product[] } = {}
): Array<{ table: string; id: string; field: string; raw: string }> {
  const out: Array<{ table: string; id: string; field: string; raw: string }> = [];
  const take = (table: string, id: unknown, field: string, raw: unknown, missingIsUnknown = false) => {
    // tip30: الخلية **الغائبة** (NULL) بتتسمّى «غير مخزَّن» في الحقول اللي الغياب فيها مش صفر
    // (إجمالي المرتجع). باقي الحقول زي ما هي: الغياب فيها مش قراءة فاشلة، والتستات المقاسة
    // على الأرباح والورق بتحسبها صفراً من زمان — ما بغيّرش حكمها في نفس الليلة.
    if (missingIsUnknown && isAmountMissing(raw)) { out.push({ table, id: String(id), field, raw: 'غير مخزَّن' }); return; }
    if (isAmountUnreadable(raw)) out.push({ table, id: String(id), field, raw: String(raw) });
  };
  for (const inv of invoices) {
    take('invoices', inv.id, 'subtotal', (inv as any).subtotal);
    take('invoices', inv.id, 'discount', (inv as any).discount);
    take('invoices', inv.id, 'total', (inv as any).total);
    (Array.isArray(inv.items) ? inv.items : []).forEach((it: any, i: number) => {
      take('invoices', inv.id, `items[${i}].unitPrice`, it.unitPrice);
      take('invoices', inv.id, `items[${i}].total`, it.total);
      // tip25 (حكم المالك): تكلفة وقت البيع حقل مالي — غير المقروء منها يُسمّى في نفس القائمة
      // («150-200»)، فيعرف المحل أي خانة يصلّح. التسمية لا تُخرج السجل من الإيراد.
      take('invoices', inv.id, `items[${i}].costAtSale`, it.costAtSale);
    });
  }
  for (const r of returns) {
    take('returns', r.id, 'total', (r as any).total, true);
    take('returns', r.id, 'refundAmount', (r as any).refundAmount);
    // tip25: تكلفة المرتجع المخزَّنة نصاً غير مقروء («غير محدد») كانت تخرج تكلفة 0.00 بلا وسم
    // وبلا تسمية — الآن تُسمّى هنا، وتبقى السجل في إيراده (الاستبعاد قرار آخر، لا هذا).
    take('returns', r.id, 'totalCost', (r as any).totalCost);
    (Array.isArray(r.items) ? r.items : []).forEach((it: any, i: number) => {
      take('returns', r.id, `items[${i}].unitPrice`, it.unitPrice);
      take('returns', r.id, `items[${i}].total`, it.total);
      take('returns', r.id, `items[${i}].costAtSale`, it.costAtSale);
    });
  }
  for (const c of data.collections || []) take('collections', c.id, 'amount', (c as any).amount);
  for (const s of data.customerSettlements || []) take('customerSettlements', s.id, 'amount', (s as any).amount);
  for (const c of data.customers || []) take('customers', c.id, 'openingBalance', (c as any).openingBalance);
  // AG-P2 (tip24): سعر شراء الصنف غير المقروء يُسمّى كمان — هو تكلفة كل بيع للصنف ده
  for (const p of data.products || []) take('products', p.id, 'purchasePrice', (p as any).purchasePrice);
  return out;
}

/**
 * AG-P2 (tip24): نطاق إجمالي مبلغ على أي سطح. السجل اللي فيه مبلغ غير مقروء يخرج من الإجمالي
 * كله ويُعدّ (سجلات وحقول) حتى يقول السطح ما الذي غطّاه — بدل رقم بيسقط سجلاً بصمت، أو نص
 * بيتلزق في رقم.
 */
export interface MoneyTotalScope<T = unknown> {
  value: number;
  excludedRecords: number;
  excludedFields: number;
  /** السجلات المستبعدة نفسها — التسمية بتتولّد منها، مش من العدّ. */
  excluded: T[];
}

export function sumMoneyRows<T>(
  rows: readonly T[] | undefined | null,
  pick: (row: T) => unknown,
  isUnreadable: (row: T) => boolean,
  countFields: (row: T) => number
): MoneyTotalScope<T> {
  const all = rows || [];
  const readable = all.filter((r) => !isUnreadable(r));
  const excluded = all.filter((r) => isUnreadable(r));
  return {
    value: sumAmounts(readable, pick),
    excludedRecords: excluded.length,
    excludedFields: excluded.reduce((n, r) => n + countFields(r), 0),
    excluded
  };
}

/** تسمية عربية لحقل مبلغ — نفس الكلمة على الشاشة وعلى الورق. */
export function moneyFieldLabel(field: string): string {
  const f = String(field);
  if (f === 'total') return 'الصافي';
  if (f === 'subtotal') return 'المجموع';
  if (f === 'discount') return 'الخصم';
  if (f === 'amount') return 'المبلغ';
  if (f === 'refundAmount') return 'المسترد';
  if (f === 'totalCost') return 'التكلفة';
  if (f === 'purchasePrice') return 'سعر الشراء';
  if (f.endsWith('.unitPrice')) return 'سعر الوحدة';
  if (f.endsWith('.total')) return 'إجمالي البند';
  if (f.endsWith('.costAtSale')) return 'تكلفة وقت البيع';
  return f;
}

/**
 * tip24 (حكم المالك، 11 ديسمبر): السطح اللي بيستبعد سجل لازم يسمّيه — مش يعدّه.
 * «1 فاتورة مستبعدة (2 حقل مبلغ غير مقروء)» ما بتقولش للمحل هو أنهي فاتورة ولا أنهي خانة.
 * التسمية بتتولّد من نفس السجلات اللي اتستبعدت، فأول ما يزيد سجل بيظهر باسمه هنا كمان.
 */
/**
 * tip31 (حكم المالك، 11 ديسمبر): عنوان كشف المندوب يتبع **إشارة** الرصيد.
 * موجب ⇒ المحل مدين للمندوب. سالب ⇒ المحل دفع زيادة، فالمستحق له على المندوب.
 * ورقة عنوانها «المديونية على المحل» ورقمها -300 ما بتقولش مين مدين لمين.
 */
/**
 * ١٢ ديسمبر (قارئ L): الرصيد بيقلب من «عليه ٥٠» لـ«له ١٠٠» بعد حذف فاتورة، والكشف يقول
 * «رصيد دائن للعميل» بلا سبب. السبب بيتحسب من البيانات: تحصيل مربوط بفاتورة اتشالت (التحصيل
 * فضل والفاتورة راحت) — أو تحصيل أكبر من المستحق. النص بيسمّي السبب والعدد والمبلغ.
 */
export function creditBalanceCause(input: {
  balance: number;
  collections?: any[];
  customerSettlements?: any[];
  invoices?: any[];
  returns?: any[];
}): { text: string; orphanCount: number; orphanValue: number } {
  const balance = Number(input && input.balance) || 0;
  if (balance >= -0.005) return { text: '', orphanCount: 0, orphanValue: 0 };
  const invoices = input.invoices || [];
  const invoiceIds = new Set(invoices.map((i: any) => String(i && i.id)));
  const collections = input.collections || [];
  const orphans = collections.filter((c: any) => c && c.invoiceId && !invoiceIds.has(String(c.invoiceId)));
  const orphanValue = roundMoney(orphans.reduce((sum: number, c: any) => sum + toAmount(c.amount), 0));
  const money = (n: number) => formatMoney(n);
  if (orphans.length > 0) {
    return {
      text: `سبب الرصيد الدائن: ${orphans.length === 1 ? 'تحصيل واحد' : orphans.length === 2 ? 'تحصيلان' : orphans.length + ' تحصيلات'} مربوط بفاتورة اتحذفت (بقيمة ${money(orphanValue)}) — التحصيل فضل والفاتورة اتشالت، فالمحل بقى مدين للعميل. راجع سجل الحذف.`,
      orphanCount: orphans.length,
      orphanValue
    };
  }
  // ١٢ ديسمبر (المراجع): السبب لازم يفرّق — ائتمان من مرتجع أكبر مش «تحصيلات أكبر».
  const invoicesTotal = roundMoney(invoices.reduce((sum: number, i: any) => sum + toAmount(i.total), 0));
  const collectionsTotal = roundMoney(collections.reduce((sum: number, c: any) => sum + toAmount(c.amount), 0));
  const returnsTotal = roundMoney(liveReturns(input.returns).reduce((sum: number, r: any) => sum + toAmount(r.total), 0));
  const settlementsTotal = roundMoney((input.customerSettlements || []).reduce((sum: number, s: any) => sum + toAmount(s.amount), 0));
  if (settlementsTotal > 0 && collectionsTotal <= invoicesTotal + 0.005 && returnsTotal <= invoicesTotal + 0.005) {
    return { text: `سبب الرصيد الدائن: تسويات العميل أكبر من المستحق بـ ${money(Math.abs(balance))} — راجع تسويات العميل المسجّلة.`, orphanCount: 0, orphanValue: 0 };
  }
  if (returnsTotal > 0 && collectionsTotal <= invoicesTotal + 0.005) {
    return { text: `سبب الرصيد الدائن: المرتجعات أكبر من المستحق بـ ${money(Math.abs(balance))} — راجع مرتجعات العميل.`, orphanCount: 0, orphanValue: 0 };
  }
  return { text: `سبب الرصيد الدائن: التحصيلات أكبر من المستحق بـ ${money(Math.abs(balance))} — راجع التحصيلات المسجّلة.`, orphanCount: 0, orphanValue: 0 };
}

export function statementDirectionLabel(balance: number, name: string, unknownRows = 0): string {
  const who = String(name || '').trim();
  // حكم المالك (١١ ديسمبر، ١٧:١٩): ورقة فيها مستند قيمته غير مقروءة **مش «مسدد»**.
  // العنوان كان بيتحسب من المعروف بس (صفر = صفر ⇒ «مسدد») جنب «المتبقي غير معروف» على نفس
  // الورقة — ورقة بتطمّن المحل غلط، والورق بيتسلّم. العنوان بقى يتبع وجود المجهول زي الشاشة.
  const unknown = Number(unknownRows) || 0;
  if (unknown > 0) return `مش محسوم — فيه ${unknown} مستند قيمته غير معروفة`;
  const value = Number(balance) || 0;
  // صفر مش موجب: ورقة عنوانها «المديونية على المحل تجاه المندوب» وجنبها 0.00 بتقول للمندوب
  // إن عليه فلوس، والشاشة في نفس الحالة بتقول «مسدد». الحالتين لازم يقولو نفس الكلام.
  if (value === 0) return 'مسدَّد بالكامل';
  // ١١ ديسمبر (تدقيق عدائي): العنوان كان بيقول نفس المعنى بصياغة معكوسة الاتجاه —
  // «المديونية على المحل تجاه المندوب» للرصيد الموجب، والحكم في الكشف بيقول «المستحق للمندوب
  // على المحل». نفس الرقم بصياغتين متعاكستين على ورقتين = المحل مش عارف مين مدين لمين.
  // الاتنين بقوا بنفس الجملة: موجب ⇒ المستحق للمندوب على المحل، سالب ⇒ العكس.
  // (١٤ ديسمبر، تصحيح المالك ٨:٤٧ م): المندوب بيبيع للمحل. موجب ⇒ المحل استلم ودفع أقل ⇒
  // المستحق **للمندوب** على المحل · سالب ⇒ المحل دفع أكتر ⇒ المستحق **للمحل** على المندوب.
  return value > 0
    ? `إجمالي المستحق للمندوب على المحل (استلم بضاعة ودفع أقل)${who ? ': ' + who : ''}`
    : `إجمالي المستحق للمحل على المندوب (دفع أكتر مما استلم)${who ? ': ' + who : ''}`;
}

export function namedExclusionLines<T>(
  rows: readonly T[],
  nameOf: (row: T) => string,
  fieldsOf: (row: T) => Array<{ field: string; raw: string }>,
  limit = 3
): string[] {
  const lines = (rows || []).map((r) => {
    const fields = fieldsOf(r).map((f) => `${moneyFieldLabel(f.field)}: «${f.raw}»`);
    return `${nameOf(r)}${fields.length ? ' — ' + fields.join(' · ') : ''}`;
  });
  const shown = lines.slice(0, limit);
  const rest = lines.length - shown.length;
  return rest > 0 ? [...shown, `و${rest} غيرهم`] : shown;
}

/** عدد الحقول غير المقروءة في فاتورة واحدة — نفس مصدر `collectUnreadableAmounts` */
export function countInvoiceUnreadableFields(inv: Invoice): number {
  return collectUnreadableAmounts([inv], [], {}).length;
}

/** عدد الحقول غير المقروءة في مرتجع واحد */
export function countReturnUnreadableFields(ret: Return): number {
  return collectUnreadableAmounts([], [ret], {}).length;
}

/** عدد الحقول غير المقروءة في تحصيل واحد */
export function countCollectionUnreadableFields(col: Collection): number {
  return isAmountUnreadable((col as any).amount) ? 1 : 0;
}

/** جملة التسمية الموحّدة لأي سطح بيجمع مبالغ: مين اتستبعد ونطاقه */
export function excludedTotalsNote(scope: MoneyTotalScope, what: string): string {
  if (scope.excludedRecords === 0) return '';
  return `${scope.excludedRecords} ${what} مستبعد من الإجمالي أعلاه (${scope.excludedFields} حقل غير مقروء). لم يُحسب صفراً؛ صحّح المبلغ ليعود.`;
}

// M11: إجمالي مستند مخزَّن لا يطابق سطوره — علم مسمّى، لا تخمين أيهما الصح ولا رفض كلي.
// D5 (1.7.53): إجمالي سطر يكذب على كمية×سعر علمٌ بنفس القائمة وبنفس الأسطح —
// باب الاستيراد/القديم كان يمرّره صامتًا لأن مجموع السطور وافق الإجمالي المخزَّن.
export interface DocumentTotalMismatch {
  kind: string; id: string; label: string; stored: number; lines: number;
  /** سطور إجماليها لا يساوي كمية×سعر — الرقمان مسمّيان لكل سطر */
  lineMismatches?: Array<{ index: number; name: string; stored: number; expected: number }>;
}
const mismatchMemo = new WeakMap<object, { loaded: number; out: DocumentTotalMismatch[] }>();
export function documentTotalMismatches(data: any): DocumentTotalMismatch[] {
  // Band B: نفس تخزين الوسوم — هوية البيانات + عدد البنود المحمّلة.
  if (data && typeof data === 'object') {
    const loaded = Number((data as any).__itemsVersion) || 0;
    const hit = mismatchMemo.get(data);
    if (hit && hit.loaded === loaded) return hit.out;
    const out = computeDocumentTotalMismatches(data);
    mismatchMemo.set(data, { loaded, out });
    return out;
  }
  return computeDocumentTotalMismatches(data);
}
function computeDocumentTotalMismatches(data: any): DocumentTotalMismatch[] {
  const out: DocumentTotalMismatch[] = [];
  // ملاحظة قبل التسليم (٣٠ ديسمبر، ret-008): مرتجع سطوره صافية بعد حصة
  // خصم فاتورته (110 بخصم 10% = 99) سليم، مش اختلافاً — نفس إثبات باب
  // الاستيراد بالأرقام: نقص كل سطر بنفس نسبة خصم الفاتورة ومجموع الصافي
  // يساوي الإجمالي المخزَّن. أي نقص غير مفسَّر يفضل اختلافاً مسمّى.
  const invoiceById = new Map<string, any>((Array.isArray(data?.invoices) ? data.invoices : [])
    .filter((inv: any) => inv && inv.id != null).map((inv: any) => [String(inv.id), inv]));
  const explainedNetReturn = (r: any): boolean => {
    const invoice = invoiceById.get(String(r?.invoiceId || ''));
    if (!invoice || !Array.isArray(r?.items) || !r.items.length) return false;
    const invDiscount = Number(invoice.discount) || 0;
    if (!(invDiscount > 0) || (Number(r.discount) || 0) > 0) return false;
    const storedPi = Math.round(Number(r.total) * 100);
    if (!Number.isFinite(storedPi)) return false;
    let grossPi = 0; let netPi = 0;
    for (const it of r.items) {
      const q = Number(it?.quantity); const u = Number(it?.unitPrice); const t = Number(it?.total);
      if (!Number.isFinite(q) || !(q > 0) || !Number.isFinite(u) || !Number.isFinite(t)) return false;
      const g = Math.round(q * u * 100); const n = Math.round(t * 100);
      if (n > g + 5) return false;
      grossPi += g; netPi += n;
    }
    const diffPi = grossPi - netPi;
    if (diffPi <= 5 || Math.abs(netPi - storedPi) > 5) return false;
    if (diffPi > Math.round(invDiscount * 100) + 5) return false;
    let basePi = Math.round((Number(invoice.subtotal) || 0) * 100);
    if (!(basePi > 0)) {
      basePi = (Array.isArray(invoice.items) ? invoice.items : []).reduce((sum: number, it: any) => {
        const q = Number(it?.quantity); const u = Number(it?.unitPrice);
        return sum + (Number.isFinite(q) && Number.isFinite(u) ? Math.round(q * u * 100) : 0);
      }, 0);
    }
    if (!(basePi > 0)) return false;
    const expectedDiffPi = Math.round(grossPi * (Math.round(invDiscount * 100) / basePi));
    return Math.abs(diffPi - expectedDiffPi) <= 5 + r.items.length;
  };
  const check = (kind: string, rows: any[], totalOf: (r: any) => any, labelOf: (r: any) => string) => {
    for (const r of rows || []) {
      if (!r || r.itemsLoaded === false || !Array.isArray(r.items) || r.items.length === 0 || r.dataDamaged === true) continue;
      const stored = Number(totalOf(r));
      if (!Number.isFinite(stored)) continue;
      let lines = 0; let bad = false;
      const lineMismatches: Array<{ index: number; name: string; stored: number; expected: number }> = [];
      r.items.forEach((it: any, index: number) => {
        const t = Number(it?.total);
        const q = Number(it?.quantity); const u = Number(it?.unitPrice ?? it?.unitCost);
        if (Number.isFinite(t)) {
          lines += t;
          // نفس قاعدة بوابة الحفظ (invoiceLineTotalMismatch): صفر مع سعر موجب = مشتق
          // لم يُرسل، وغير المقروء له وسومه — ما عدا ذلك كمية×سعر هي الحقيقة المعلَّمة.
          if (Number.isFinite(q) && q > 0 && Number.isFinite(u)
            && !isAmountUnreadable(it?.total) && !isAmountUnreadable(it?.unitPrice ?? it?.unitCost)
            && !(roundMoney(t) === 0 && u > 0)) {
            const expected = roundMoney(q * u);
            if (Math.abs(roundMoney(t) - expected) > 0.05) {
              lineMismatches.push({ index, name: String(it?.productName || `سطر ${index + 1}`), stored: roundMoney(t), expected });
            }
          }
        } else if (Number.isFinite(q) && Number.isFinite(u)) lines += q * u;
        else bad = true;
      });
      if (bad) continue;
      if (kind === 'return' && explainedNetReturn(r)) continue;
      lines = Math.round((lines - (Number(r.discount) || 0)) * 100) / 100;
      if (Math.abs(lines - stored) > 0.05 || lineMismatches.length > 0) {
        out.push({ kind, id: String(r.id || ''), label: labelOf(r), stored: roundMoney(stored), lines, ...(lineMismatches.length ? { lineMismatches } : {}) });
      }
    }
  };
  check('invoice', data?.invoices, (r) => r.total, (r) => `فاتورة ${r.number || r.id}`);
  check('return', liveReturns(data?.returns || []), (r) => r.total, (r) => `مرتجع ${r.number || r.id}`);
  check('stockReceipt', data?.stockReceipts, (r) => r.totalValue, (r) => `استلام ${r.date || r.id}`);
  check('representativeReturn', data?.representativeReturns, (r) => r.totalValue, (r) => `مرتجع مندوب ${r.date || r.id}`);
  return out;
}

/**
 * D2 (1.7.53): نص علم الاختلاف الواحد لكل سطح يعرض رقم المستند — لوحة/عملاء/
 * كشف عميل/أرباح/تقارير/مندوبون. الرقم المعروض على المخزَّن، والعلم يسمّي
 * الفرق بدل ما يمرّ صامتًا على سطح ويظهر على غيره.
 */
/** تفصيل اختلاف مستند واحد: إجمالي مخزَّن/سطور + سطور كاذبة على كمية×سعر */
export function documentMismatchDetail(m: DocumentTotalMismatch): string {
  const parts: string[] = [];
  if (Math.abs(m.lines - m.stored) > 0.05) parts.push(`مخزَّن ${m.stored} وسطوره ${m.lines}`);
  for (const lm of m.lineMismatches || []) {
    parts.push(`سطر «${lm.name}» إجماليه ${lm.stored} وكمية×سعر ${lm.expected}`);
  }
  return parts.join('؛ ');
}

export function documentMismatchNoteText(mismatches: DocumentTotalMismatch[]): string {
  if (!mismatches || mismatches.length === 0) return '';
  const rows = mismatches.map((m) => `${m.label}: ${documentMismatchDetail(m)}`);
  return `اختلاف إجمالي مستند (${mismatches.length}) — الرقم المعروض على الإجمالي المخزَّن، راجع المستند: ${rows.join(' · ')}`;
}
// M28: تحصيلات غير مقروءة معدودة ومسمّاة، والإجمالي جزئي صراحة.

/**
 * 1.7.56: «خزنة اليوم» بتعريفات المبالغ الموحدة نفسها — كانت تجمع
 * Number(amount)||0 خاماً: تحصيل «150-200» يختفي صفراً، ومصروف سالب
 * يرفع الصافي، ودفعة مندوب غير مقروءة تسقط بصمت. الآن كل مكوّن يقرأ
 * بقارئه الموحد (تحصيل/مرتجع/مصروفات totalExpenses/دفعات)، وغير
 * المقروء أو السالب يُستبعد ويُعدّ ويُسمّى، والصافي من المقروء فقط.
 */
export function cashTodaySummary(data: any, today: string): {
  collections: number; refunds: number; expenses: number; repPayments: number; net: number;
  excluded: Array<{ label: string; count: number; names: string[] }>;
} {
  const day = String(today || '').slice(0, 10);
  const onDay = (r: any) => String(r?.date || '').slice(0, 10) === day;
  const excluded: Array<{ label: string; count: number; names: string[] }> = [];
  const note = (label: string, names: string[]) => {
    if (names.length) excluded.push({ label, count: names.length, names: names.slice(0, 5) });
  };
  const badMoney = (raw: unknown) => isAmountMissing(raw) || isAmountUnreadable(raw) || !(toAmount(raw) >= 0);

  const colNames: string[] = [];
  let collections = 0;
  for (const c of (data?.collections || []).filter(onDay)) {
    if (badMoney(c?.amount)) { colNames.push(`تحصيل ${c?.customerName || ''} «${String(c?.amount ?? '')}»`.trim()); continue; }
    collections += toAmount(c.amount);
  }
  note('تحصيلات', colNames);

  const refNames: string[] = [];
  let refunds = 0;
  for (const r of (liveReturns(data?.returns || []) as any[]).filter(onDay)) {
    const refundRaw = (r as any)?.refundAmount;
    if (returnHasUnreadableAmount(r) || (refundRaw !== undefined && refundRaw !== null && String(refundRaw).trim() !== '' && badMoney(refundRaw))) {
      refNames.push(`مرتجع ${r?.customerName || r?.number || r?.id || ''}`.trim()); continue;
    }
    refunds += toAmount(refundRaw);
  }
  for (const r of (data?.returns || []).filter((x: any) => String(x?.cancelledAt || '').slice(0, 10) === day)) {
    const kept = cashKeptOf(r);
    if (kept > 0) { refunds += kept; continue; }
    const raw = (r as any)?.cashNotReturned;
    if (raw !== undefined && raw !== null && String(raw).trim() !== '' && String(raw).trim() !== '0' && badMoney(raw)) {
      refNames.push(`كاش لم يُرَد ${r?.customerName || ''} «${String(raw)}»`.trim());
    }
  }
  note('مستردات', refNames);

  const exp = totalExpenses(data?.expenses || [], day, day);
  const expNames = (data?.expenses || []).filter(onDay)
    .filter((e: any) => isAmountUnreadable(e?.amount) || !(toAmount(e?.amount) >= 0))
    .map((e: any) => `مصروف ${e?.category || ''} «${String(e?.amount ?? '')}»`.trim());
  if (exp.unreadable > expNames.length) expNames.push(`${exp.unreadable - expNames.length} مصروف بتاريخ/مبلغ غير صالح`);
  note('مصروفات', expNames);

  const payNames: string[] = [];
  let repPayments = 0;
  for (const pay of (data?.payments || []).filter(onDay)) {
    if (badMoney(pay?.amount)) { payNames.push(`دفعة ${pay?.representativeName || ''} «${String(pay?.amount ?? '')}»`.trim()); continue; }
    repPayments += toAmount(pay.amount);
  }
  note('دفعات مندوبين', payNames);

  collections = roundMoney(collections); refunds = roundMoney(refunds);
  repPayments = roundMoney(repPayments);
  return {
    collections, refunds, expenses: exp.total, repPayments,
    net: roundMoney(collections - refunds - exp.total - repPayments),
    excluded
  };
}

export function unreadableCollections(collections: any[]): { count: number; names: string[] } {
  const bad = (collections || []).filter((c) => c && isAmountUnreadable(c.amount));
  return { count: bad.length, names: bad.slice(0, 5).map((c) => `تحصيل ${c.date || ''} «${String(c.amount)}»`) };
}
export function getProfitSummary(invoices: Invoice[], returns: Return[], products: Product[], expensesTotal = 0) {
  // «المرتجع الملغي» (مقاس): شاشة الأرباح والتقارير كانت بتاخد القايمة الخام، فمرتجع ملغي كان
  // لسه بيخصم إيراده من الربح (٥٠٠ فاتورة · ٢٥٠ مرتجع ملغي ⇒ ربح ٠ والصح ٣٠٠) بينما الرصيد
  // والكشف مستثنيينه. الملغي بيفضل في السجل للعرض، وخارج كل رقم.
  const live = liveReturns(returns);
  // AG-P2 (حكم المراجع): فاتورة أو مرتجع فيه حقل مالي غير مقروء يخرج من الأرباح كله — إيراداً وتكلفة.
  const excludedInvoices = invoices.filter(i => invoiceHasUnreadableAmount(i));
  const excludedReturns = live.filter(r => returnHasUnreadableAmount(r));
  const profitInvoices = invoices.filter(i => !invoiceHasUnreadableAmount(i));
  const profitReturns = live.filter(r => !returnHasUnreadableAmount(r));
  const sales = sumAmounts(profitInvoices, i => i.total);
  // tip30-٢ (حكم المالك، 10 ديسمبر): الفاتورة اللي بنودها لا تُقرأ تكلفتها غير معروفة — فتكلفتها
  // تخرج من التكلفة زي ما إيرادها خرج من الربح المعروف. كانت بتتحسب من بنود مخزَّنة (٥٠٠ في
  // مشهد القياس) فالشاشتين يعرضوا ٥٠٠ و١٠٠٠ لنفس الشهر. الإيراد نفسه يفضل في المبيعات (حكم
  // tip25) ومسمّى في unknownCostSales، والربح المعروف هو اللي بيستبعده.
  const cost = profitInvoices
    .filter(i => (i as any).dataDamaged !== true)
    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);
  const discounts = sumAmounts(profitInvoices, i => i.discount);
  const returnsTotal = sumAmounts(profitReturns, r => r.total);
  // 1.7.49 (A2): مرتجع تالف تكلفته برّه زي الفاتورة التالفة — أثره كله
  // خارج المؤكد ومعدود مرة واحدة تحت، مش تكلفة داخلة وتصحيح كامل فوقها.
  const returnsCost = profitReturns
    .filter(r => (r as any).dataDamaged !== true)
    .reduce((s, r) => s + getReturnCost(r, products).cost, 0);
  const netProfit = sales - cost - returnsTotal + returnsCost;

  // AG-P2-M4: صفوف بتكلفة غير معروفة تُعدّ وتُجمع قيمتها، والربح «المعروف» يُعرض منفصلاً
  // حتى لا يظهر ربح وهمي كامل على بضاعة لا نعرف تكلفتها.
  let unknownCostLines = 0;
  let unknownCostSales = 0;
  // tip25: مبيعات المرتجعات المجهولة تُعدّ منفصلة — استبعاد مرتجع مجهول معناه إن الإيراد المعكوس
  // بتاعه ما بقاش محسوب في الرقم المعروف، فبيتضاف في معادلة الربح المعروف مش بيتخصم.
  let unknownCostReturns = 0;
  // AG-P2-01: بنود مرتجع بتكلفة مجهولة تُعدّ وتُسمّى مثل بنود البيع المجهولة، فلا يظهر ربح من تقدير
  for (const ret of profitReturns) {
    if ((ret as any).dataDamaged === true) continue; // بيتحسب مرة واحدة في حلقة التالف تحت (A2)
    // tip30-mب-ج: مرتجع بلا بنود وموسوم مجهولاً — تكلفته المجهولة تُعدّ وتُسمّى، وإجماليه يتضاف
    // لتصحيح الربح المعروف (زي بند مجهول). كان بياخد totalCost كأنه معروف.
    if ((!Array.isArray(ret.items) || ret.items.length === 0) && getReturnCost(ret, products).unknown) {
      unknownCostLines += 1;
      unknownCostReturns += toAmount(ret.total);
      continue;
    }
    // 1.7.49 (A1): الجزء المجهول من السطر المختلط وحده يدخل العدّ والتصحيح
    // بنسبة كميته — المعروف تكلفته في returnsCost وإيراده في المؤكد.
    // PC-024: المرتجع صافي الخصم زي الفاتورة، فسطوره المجهولة على نفس المقياس.
    const netReturnLines = netLineSales(ret.items || [], ret);
    (Array.isArray(ret.items) ? ret.items : []).forEach((item, index) => {
      const split = splitLineCostParts(item, 'return');
      if (!split.hasUnknown) return;
      unknownCostLines += 1;
      unknownCostReturns += split.quantity > 0
        ? netReturnLines[index] * (split.unknownQty / split.quantity)
        : netReturnLines[index];
    });
  }
  // tip25-ج (حكم المالك، 10 ديسمبر): مستند بنوده لا تُقرأ = مستند تكلفته غير معروفة.
  // إيراده يفضل في المبيعات، لكنه لا يدخل الربح المعروف — كان يدخل بتكلفة صفر، وهو نفس شكل
  // «صفر قراءة فاشلة يُقرأ تكلفة معروفة» الذي بُني هذا الجولة كلها لقتله.
  const damagedInvoices = invoices.filter(i => (i as any).dataDamaged === true);
  const damagedDocuments = damagedInvoices.map(i => String((i as any).number || (i as any).id || ''));
  for (const inv of damagedInvoices) {
    // A2: مستند مبلغه غير مقروء مستبعد ومسمّى في عدّاده — ما يتعدّش مجهول تكلفة كمان،
    // وإلا الملخص وصفوف العملاء اختلفوا في نفس العدد.
    if (invoiceHasUnreadableAmount(inv)) continue;
    unknownCostLines += 1;
    unknownCostSales += toAmount((inv as any).total);
  }
  // tip25 (حكم المالك، 10 ديسمبر): المرتجع التالف زي الفاتورة التالفة — مستند تكلفته غير معروفة.
  // بنوده ما بتتقراش فبيرجع بلا سطور وإجماليه مخزَّن؛ تكلفة اللي رجع مجهولة، فأثره كله خارج
  // الربح المعروف ومعدود ومسمّى، بدل ما يُقرأ مرتجعاً مقيّماً بتكلفة صفر.
  const damagedReturns = live.filter(r => (r as any).dataDamaged === true); // R-109: الملغي لا يُعدّ تالفًا
  const damagedReturnNumbers = damagedReturns.map(r => String((r as any).number || (r as any).id || ''));
  for (const ret of damagedReturns) {
    if (returnHasUnreadableAmount(ret)) continue; // A2: مستبعد ومسمّى، مش مجهول تكلفة
    // A2: المستند التالف يتعدّ مرة واحدة هنا — حلقة المرتجعات فوق بتتخطّاه،
    // فلا عدّ مزدوج (بنود + مستند) ولا اختلاف مع صفوف العملاء.
    unknownCostLines += 1;
    unknownCostReturns += toAmount((ret as any).total);
  }

  for (const inv of profitInvoices) {
    if ((inv as any).dataDamaged === true) continue;
    // PDF16 (٧): فاتورة بلا بنود وإجماليها غير صفر — إيرادها خارج المؤكد ومعدود.
    if (documentItemsMissingUnknown(inv)) {
      unknownCostLines += 1;
      unknownCostSales += toAmount((inv as any).total);
      continue;
    }
    // PC-024: المبيعات المجهولة صافي الخصم — نفس مقياس `sales` فوق.
    const netLines = netLineSales(inv.items || [], inv);
    (Array.isArray(inv.items) ? inv.items : []).forEach((item, index) => {
      // A1: جزء مجهول في سطر مختلط — إيراده بنسبة كميته بس اللي بيخرج من المؤكد.
      const split = splitLineCostParts(item, 'sale');
      if (split.hasUnknown) {
        unknownCostLines += 1;
        unknownCostSales += split.quantity > 0
          ? netLines[index] * (split.unknownQty / split.quantity)
          : netLines[index];
      }
    });
  }

  // AG-P2-M75: تكلفة **مقدَّرة** (كمية بلا طبقة اتقيّمت بسعر وقت البيع) مش تكلفة مقاسة.
  // الرقم بيفضل على السطر وعلى الشاشة، لكن الربح المؤكد بيستبعد السطر كله — إيراده وتقديره —
  // ويسمّيه. (قبل كده كان التقدير بيدخل الربح المؤكد كأنه تكلفة اتقاست.)
  let estimatedCostLines = 0;
  let estimatedCostSales = 0;
  let estimatedCostValue = 0;
  for (const inv of profitInvoices) {
    if ((inv as any).dataDamaged === true) continue;
    // PC-024: السطر المقدَّر كمان صافي الخصم، وإلا مجموعه مع المجهول يعدّي صافي المبيعات.
    const netLines = netLineSales(inv.items || [], inv);
    (Array.isArray(inv.items) ? inv.items : []).forEach((item, index) => {
      const split = splitLineCostParts(item, 'sale');
      if (!split.hasEstimated) return;
      estimatedCostLines += 1;
      estimatedCostSales += split.quantity > 0
        ? netLines[index] * (split.estimatedQty / split.quantity)
        : netLines[index];
      estimatedCostValue += split.estimatedCost;
    });
  }

  // PC-062 (قرار ١٤ ديسمبر): المرتجع اللي سطره **تقديري** كان بيدخل الربح المؤكد بتكلفته
  // المقدَّرة (فاتورة ربحها ٨٠ ⇒ بعد مرتجع تقديري بقى ٤٠ و`estimatedCostLines = 0`).
  // القاعدة واحدة مع سطور البيع: السطر التقديري — إيراده وتقديره — خارج المؤكد ومعدود باسمه.
  let estimatedCostReturnLines = 0;
  let estimatedCostReturnsAmount = 0;
  let estimatedCostReturnsValue = 0;
  for (const ret of profitReturns) {
    if ((ret as any).dataDamaged === true) continue;
    // PC-024: المرتجع بيتخصم صافياً كمان (`returnsTotal` صافي)، فسطوره المقدَّرة صافية بالحرف.
    const netLines = netLineSales(ret.items || [], ret);
    (Array.isArray(ret.items) ? ret.items : []).forEach((item, index) => {
      const split = splitLineCostParts(item, 'return');
      if (!split.hasEstimated) return;
      estimatedCostReturnLines += 1;
      estimatedCostReturnsAmount += split.quantity > 0
        ? netLines[index] * (split.estimatedQty / split.quantity)
        : netLines[index];
      estimatedCostReturnsValue += split.estimatedCost;
    });
  }

  // AG-P2-M70: عدّاد الصفر — من نفس قوائم الربح، وبقارئ واحد.
  const zeroCost = getZeroCostSaleLines(profitInvoices, profitReturns, products);

  // AG-P2-TX04 (قرار المالك، ١٢ ديسمبر): **حقل اسمه «ربح» ما يرجعش ربحاً وهمياً.**
  // `netProfit` كان بيرجّع المعادلة الخام (350 − 100 = 250) وفاتورة بندها مجهول التكلفة إيرادها
  // 200 جواها كأنها ربح — أي مستهلك جديد للحقل (تصدير، شاشة، مساعد) هيوري +200 مش موجودين.
  // دلوقتي: `netProfit` = الربح المؤكد، و`netProfitIncludingUnknown` = المعادلة الخام باسمها.
  // `knownNetProfit` فاضل كاسم قديم لنفس القيمة (مافيش رقمين تحت اسمين).
  // A-01: المصروفات تُخصم من صافي الربح (المؤكد والشامل) — نفس الرقم في كل سطح.
  // BigSim (ملف منقّح، الكل مجهول): تقريب صافي كل سطر لقرش جعل المبيعات
  // المجهولة أكبر من كل المبيعات بـ1.18 جنيه والربح المؤكد تحت المصروفات وحدها.
  // المستبعد لا يتجاوز الكل أبدًا — سقف عند الإجمالي، بلا تغيير أي رقم طبيعي
  // (مرجع 20 ألف فاتورة: مجهول 9,615,772.52 يبقى كما هو).
  {
    const excludedSales = unknownCostSales + estimatedCostSales;
    if (excludedSales > sales && excludedSales > 0) {
      const k = sales / excludedSales;
      unknownCostSales *= k; estimatedCostSales *= k;
    }
    const excludedReturns = unknownCostReturns + estimatedCostReturnsAmount;
    if (excludedReturns > returnsTotal && excludedReturns > 0) {
      const k = returnsTotal / excludedReturns;
      unknownCostReturns *= k; estimatedCostReturnsAmount *= k;
    }
  }
  const expenses = roundMoney(Math.max(0, toAmount(expensesTotal)));
  const confirmedNetProfit = roundMoney(
    netProfit - expenses
    - unknownCostSales + unknownCostReturns
    - (estimatedCostSales - estimatedCostValue)
    // المرتجع التقديري: أثره (إيراد − تقدير) بيتشال من المؤكد زي سطر البيع التقديري.
    + (estimatedCostReturnsAmount - estimatedCostReturnsValue)
  );
  return {
    sales: roundMoney(sales),
    cost: roundMoney(cost),
    discounts: roundMoney(discounts),
    returnsTotal: roundMoney(returnsTotal),
    returnsCost: roundMoney(returnsCost),
    netProfit: confirmedNetProfit,
    netProfitIncludingUnknown: roundMoney(netProfit - expenses),
    expenses,
    grossProfitBeforeExpenses: roundMoney(netProfit),
    unknownCostLines,
    // AG-P2: المبالغ غير المقروءة مجهولة مسمّاة، لا أصفار صامتة
    // AG-P2 (tip24): أسعار الشراء غير المقروءة تُسمّى مع بقية الحقول، فهي تكلفة كل بيع للصنف
    unreadableAmountCount: collectUnreadableAmounts(invoices, live, { products }).length,
    unreadableAmounts: collectUnreadableAmounts(invoices, live, { products }),
    // AG-P2: نطاق التسمية — ما استُبعد من الأرباح بعينه: فواتير ومرتجعات (لا تحصيلات ولا أرصدة افتتاحية)
    unreadableExcludedInvoices: excludedInvoices.length,
    unreadableExcludedReturns: excludedReturns.length,
    unreadableExcludedRecords: excludedInvoices.length + excludedReturns.length,
    unreadableScope: 'المبيعات والأرباح — فواتير ومرتجعات مستبعدة كاملة (إيراد وتكلفة)، وأسعار شراء الأصناف غير المقروءة مسمّاة هنا لأنها تكلفة كل بيع للصنف',
    unknownCostSales: roundMoney(unknownCostSales),
    // المستندات التي بنودها لا تُقرأ: تُعدّ وتُسمّى، وتكلفتها غير معروفة كسطر بلا تكلفة
    damagedDocumentCount: damagedDocuments.length,
    damagedDocumentNumbers: damagedDocuments,
    // قرار المالك (١٢ ديسمبر): الإيراد **شامل**، والتالف مسمّى بحقوله هو — مصدر واحد للرقم
    // ومعه عدّاده ومبلغه، فمافيش شاشة تحسبه بنفسها ولا ملاحظة تقول «مستبعد» ورقمها جواه.
    damagedCount: damagedDocuments.length,
    damagedSales: roundMoney(damagedInvoices.reduce((s, inv) => s + toAmount((inv as any).total), 0)),
    // tip30-٢: المبلغ المسمّى — الوسم على السطحين بيقول نفس العدد ونفس السبب ونفس المبلغ
    damagedDocumentValue: roundMoney(damagedInvoices.reduce((s, inv) => s + toAmount((inv as any).total), 0)),
    damagedReturnCount: damagedReturns.length,
    damagedReturnNumbers,
    damagedReturnValue: roundMoney(damagedReturns.reduce((s, ret) => s + toAmount((ret as any).total), 0)),
    unknownCostReturns: roundMoney(unknownCostReturns),
    // الربح الذي لا يشمل بنوداً تكلفتها غير معروفة: هو الرقم الذي يُعرض للمحل بدل ربح وهمي كامل.
    // البيع المجهول يتخصم (إيراده ما اتحسبش في المعروف)، والمرتجع المجهول يتضاف (إيراده المعكوس
    // ما اتحسبش كمان) — الإشارة كانت واحدة للاتنين، وده كان بيضاعف خطأ المرتجع.
    // M-75: والسطر المقدَّر يتخصم بفرده: إيراده **وتكلفته المقدَّرة** الاتنين خارج المؤكد.
    knownNetProfit: confirmedNetProfit,
    // M-75: العدّاد والمبلغ باسمهما — التقدير مش جهل، وما ينفعش يتخفي في عدّاد «غير معروفة».
    // العدّاد بيعدّ سطور البيع **وسطور المرتجع** التقديرية — الشاشة بتعرض رقم واحد.
    estimatedCostLines: estimatedCostLines + estimatedCostReturnLines,
    estimatedCostReturnLines,
    estimatedCostReturns: roundMoney(estimatedCostReturnsAmount),
    estimatedCostSales: roundMoney(estimatedCostSales),
    estimatedCostValue: roundMoney(estimatedCostValue),
    // M29: مقام الهامش = صافي مبيعات معروفة التكلفة بعد المرتجعات.
    knownNetSales: roundMoney(Math.max(0, sales - returnsTotal - unknownCostSales - estimatedCostSales + unknownCostReturns + estimatedCostReturnsAmount)),
    // M40: التكلفة مقاسة + تقديرية = الإجمالي المعروض.
    estimatedCostTotal: roundMoney(estimatedCostValue + estimatedCostReturnsValue),
    estimatedCostSalesValue: roundMoney(estimatedCostValue),
    estimatedCostReturnsValue: roundMoney(estimatedCostReturnsValue),
    measuredCost: roundMoney(cost - estimatedCostValue),
    // D6 (1.7.53): تكلفة المرتجعات مقاسة/تقديرية منفصلتين زي تكلفة البيع —
    // الكرت كان يعرض الإجمالي والتقديرية مخفية جواه.
    measuredReturnsCost: roundMoney(returnsCost - estimatedCostReturnsValue),
    documentMismatches: documentTotalMismatches({ invoices, returns: live }),
    // M-70: عدّاد الصفر على صفحة الأرباح — البنود اللي تكلفتها المخزَّنة صفر، ومبيعاتها، وأسماؤها
    zeroCostLines: zeroCost.count,
    zeroCostStamped: zeroCost.stamped,
    zeroCostUnstamped: zeroCost.unstamped,
    zeroCostSales: zeroCost.salesValue,
    zeroCostNames: zeroCost.names
  };
}

/**
 * PC-024 (قرار ١٤ ديسمبر): مبيعات السطر الصافية بعد نصيبه من الخصم.
 * `unknownCostSales`/`estimatedCostSales` كانوا بيجمعوا `item.total` قبل الخصم بينما `sales` صافي،
 * فمبيعات مجهولة ٢٠٠ + مقدَّرة ١٠٠ على فاتورة صافيها ٢٠٠ كانت تطلع "مبيعات معروفة = −١٠٠".
 * الترتيب: حصة السطر المخزَّنة (`discountSharePi`) لو مجموعها بيساوي خصم المستند،
 * وإلا الخصم بيتوزع بنسبة قيمة السطور.
 */
function netLineSales(items: any[], doc: any): number[] {
  const gross = (items || []).map((it) => toAmount(it && it.total));
  const grossSum = roundMoney(gross.reduce((s, v) => s + v, 0));
  const net = toAmount(doc && doc.total);
  const discount = Math.max(0, roundMoney(grossSum - net));
  if (!(discount > 0.005) || !(grossSum > 0)) return gross;
  // R-020: discountSharePi بالقروش — تُقارن وتُطرح بالجنيه بعد القسمة على 100.
  const shares = (items || []).map((it) => toAmount(it && (it as any).discountSharePi) / 100);
  const shareSum = roundMoney(shares.reduce((s, v) => s + v, 0));
  if (shares.some((v) => v > 0) && Math.abs(shareSum - discount) < 0.011) return gross.map((g, i) => roundMoney(Math.max(0, g - shares[i])));
  const scale = net / grossSum;
  return gross.map((g) => roundMoney(g * scale));
}

/**
 * tip30-٢: مبلغ المستندات التالفة — قارئ واحد للمبلغ اللي بيتطبع على الشاشة والورق.
 * شاشة الأرباح بتمسك الفواتير التالفة لوحدها (البطاقات بتقرأ السليمة)، فالرقم بيتحسب من
 * نفس القائمة المعروضة مش من ملخص بيمرّر السليمة بس (وإلا طبع «إجماليها 0.00»).
 */
export function getDamagedDocumentsValue(documents: any[]): number {
  return roundMoney((documents || [])
    .filter(d => d && (d as any).dataDamaged === true)
    .reduce((sum, d) => sum + toAmount((d as any).total), 0));
}

/**
 * tip30-٤ (حكم المالك، 10 ديسمبر): المشتريات — قارئ واحد لقيمة استلامات البضاعة على الشاشة
 * والورق. الاستلام المحذوف خارج `stockReceipts` أصلاً (الحذف بيشيله من القائمة)، فالقيمة
 * بتخرجه بلا استثناء خاص. الاستلام اللي قيمته غير معروفة بيتعدّ ويتسمّى بدل ما يدخل صفراً.
 */
export function getPurchasesSummary(stockReceipts: any[], products: Product[] = []): {
  value: number; receipts: number; unknownReceipts: number; unknownNames: string[];
} {
  const list = stockReceipts || [];
  let value = 0, unknownReceipts = 0;
  const unknownNames: string[] = [];
  for (const rec of list) {
    const v = getStockReceiptValue(rec, products);
    if (v === null || v === undefined) {
      unknownReceipts += 1;
      const name = String((rec && (rec.number || rec.id)) || '').trim();
      if (name && !unknownNames.includes(name)) unknownNames.push(name);
      continue;
    }
    value += toAmount(v);
  }
  return { value: roundMoney(value), receipts: list.length, unknownReceipts, unknownNames };
}

/**
 * tip30-٥ (حكم المالك، 10 ديسمبر): الفواتير اللي باعت صنف الاستلام بعد تاريخه — دي اللي
 * ممكن تتأثر لو الاستلام اتحذف. البنود مش مربوطة بطبقة ولا باستلام (costAtSale رقم مسجّل
 * وقت البيع)، فالتسمية هنا **مجموعة واقعية**: الفواتير اللي فيها الصنف بتاريخ ≥ تاريخ الاستلام،
 * بمبلغ تكلفتها المسجّلة لسطور الصنف. مش ادعاء إسناد طبقة لفاتورة.
 */
export function getReceiptAffectedInvoices(
  receipt: any,
  invoices: any[],
  products: Product[] = []
): { count: number; numbers: string[]; amount: number } {
  const productIds = new Set<string>();
  for (const item of (receipt && receipt.items) || []) {
    const id = String((item as any)?.productId || '').trim();
    if (id) productIds.add(id);
  }
  const receiptDate = String((receipt && (receipt as any).date) || '');
  const numbers: string[] = [];
  let amount = 0;
  for (const inv of invoices || []) {
    if (!inv || (inv as any).dataDamaged === true) continue;
    const invDate = String((inv as any).date || '');
    if (receiptDate && invDate && invDate < receiptDate) continue;
    let invAmount = 0;
    for (const line of (inv as any).items || []) {
      if (!productIds.has(String((line as any)?.productId || ''))) continue;
      if (isLineCostUnknown(line)) continue;
      invAmount += toAmount((line as any).costAtSale) * toAmount((line as any).quantity);
    }
    if (invAmount > 0) {
      amount += invAmount;
      const label = String((inv as any).number || (inv as any).id || '').trim();
      if (label && !numbers.includes(label)) numbers.push(label);
    }
  }
  return { count: numbers.length, amount: roundMoney(amount), numbers };
}

export type CustomerProfitRow = {
  customerId: string;
  customerName: string;
  sales: number;
  cost: number;
  returns: number;
  returnsProfit: number;
  profit: number;
  knownProfit: number;
  unknownCostLines: number;
  unknownCostSales: number;
  unknownCostReturns: number;
  /** AG-P2-M75: بنود بتكلفة **مقدَّرة** — الرقم موجود على السطر، ومش مؤكد (خارج الربح المؤكد) */
  estimatedCostLines: number;
  estimatedCostSales: number;
  estimatedCostValue: number;
  estimatedReturnLines: number;
  estimatedReturnAmount: number;
  estimatedReturnValue: number;
  excludedUnreadableInvoices: number;
  excludedUnreadableReturns: number;
};

/**
 * tip30-١ (حكم المالك، 10 ديسمبر): صف العميل والبطاقة رقم واحد.
 *
 * كان الصف بيقرأ المرتجع المجهول إجماليه كصفر (toAmount) ويخصم تكلفته، فيربح العميل بتكلفة
 * المرتجع — ٧٠٠٫٠٠ في الصف مقابل ٥٠٠٫٠٠ في البطاقة، والفرق ٢٠٠٫٠٠ هو تكلفة المرتجع بالظبط.
 * القاعدة السارية: مستند مبلغه لا يُقرأ خارج الأرباح كله (إيراد وتكلفة)، ومسمّى، ومجموع صفوف
 * العملاء يساوي رقم البطاقة بالبناء لا بالاتفاق.
 *
 * الدالة بتستخدم نفس تعريفات getProfitSummary حرفياً (invoiceHasUnreadableAmount،
 * returnHasUnreadableAmount، getInvoiceCost، getReturnCost، نفس عدّ البنود المجهولة ونفس
 * معادلة knownProfit)، فمجاميع الأعمدة بتساوي حقول الملخص بلا حساب تاني.
 */
export function getCustomerProfitRows(
  invoices: Invoice[],
  returns: Return[],
  products: Product[]
): CustomerProfitRow[] {
  const map: Record<string, CustomerProfitRow> = {};
  const ensure = (key: string, seed: { customerId?: string; customerName?: string }) => {
    if (!map[key]) {
      map[key] = {
        customerId: String(seed.customerId || ''),
        customerName: String(seed.customerName || ''),
        sales: 0, cost: 0, returns: 0, returnsProfit: 0, profit: 0, knownProfit: 0,
        unknownCostLines: 0, unknownCostSales: 0, unknownCostReturns: 0,
        estimatedCostLines: 0, estimatedCostSales: 0, estimatedCostValue: 0,
        estimatedReturnLines: 0, estimatedReturnAmount: 0, estimatedReturnValue: 0,
        excludedUnreadableInvoices: 0, excludedUnreadableReturns: 0
      };
    }
    return map[key];
  };

  for (const inv of invoices || []) {
    const key = String((inv as any).customerId || (inv as any).customerName || '');
    const row = ensure(key, inv as any);
    if (invoiceHasUnreadableAmount(inv)) {
      // المستند خارج الصف كله — يُعدّ ويُسمّى على صف عميله، لا صفراً صامتاً
      row.excludedUnreadableInvoices += 1;
      continue;
    }
    row.sales += toAmount((inv as any).total);
    // نفس حكم الملخص لمستند بنوده لا تُقرأ: تكلفته غير معروفة كسطر بلا تكلفة — يتعدّ ويتسمّى،
    // وإيراده فاضل في المبيعات (الملخص بيعمل كده بالحرف في damagedInvoices)، وتكلفته **مش**
    // بتدخل التكلفة (tip30-٢) — الصف لازم يقرأ نفس تعريف البطاقة حرفياً.
    if ((inv as any).dataDamaged === true) {
      row.unknownCostLines += 1;
      row.unknownCostSales += toAmount((inv as any).total);
      continue;
    }
    // PDF16 (٧): نفس حكم البطاقة — فاتورة بلا بنود مجهولة التكلفة على صف عميلها.
    if (documentItemsMissingUnknown(inv)) {
      row.unknownCostLines += 1;
      row.unknownCostSales += toAmount((inv as any).total);
      continue;
    }
    row.cost += getInvoiceCost(inv, products);
    // PC-024: مبيعات السطر على صف العميل صافي الخصم — نفس مقياس البطاقة فوق.
    const netLines = netLineSales(inv.items || [], inv);
    (Array.isArray(inv.items) ? inv.items : []).forEach((item, index) => {
      // A1/A2: نفس تقسيم الملخص بالحرف — جزء مجهول وجزء مقدَّر في سطر واحد
      // كل واحد يتعدّ باسمه وبنسبة كميته، فمجموع الصفوف = البطاقة.
      const split = splitLineCostParts(item, 'sale');
      if (split.hasUnknown) {
        row.unknownCostLines += 1;
        row.unknownCostSales += split.quantity > 0
          ? netLines[index] * (split.unknownQty / split.quantity)
          : netLines[index];
      }
      if (split.hasEstimated) {
        row.estimatedCostLines += 1;
        row.estimatedCostSales += split.quantity > 0
          ? netLines[index] * (split.estimatedQty / split.quantity)
          : netLines[index];
        row.estimatedCostValue += split.estimatedCost;
      }
    });
  }

  for (const ret of liveReturns(returns)) {
    const key = String((ret as any).customerId || (ret as any).customerName || '');
    const row = ensure(key, ret as any);
    if (returnHasUnreadableAmount(ret)) {
      row.excludedUnreadableReturns += 1;
      continue;
    }
    const damaged = (ret as any).dataDamaged === true;
    const rCostDetail = getReturnCost(ret, products);
    // A2: تكلفة التالف برّه الصف زي الملخص — أثره كله خارج المؤكد.
    const rCost = damaged ? 0 : rCostDetail.cost;
    row.returns += toAmount((ret as any).total);
    row.returnsProfit += toAmount((ret as any).total) - rCost;
    if (damaged) {
      row.unknownCostLines += 1;
      row.unknownCostReturns += toAmount((ret as any).total);
      continue;
    }
    if ((!Array.isArray(ret.items) || ret.items.length === 0) && rCostDetail.unknown) {
      row.unknownCostLines += 1;
      row.unknownCostReturns += toAmount((ret as any).total);
      continue;
    }
    // A1/A2: عدّ لكل سطر فيه جزء مجهول (مش عدّ واحد للمرتجع كله) —
    // كان مرتجع بسطرين مجهولين بيطلع ١ في الصف و٢ في الملخص.
    const netReturnLines = netLineSales(ret.items || [], ret);
    (Array.isArray(ret.items) ? ret.items : []).forEach((item, index) => {
      const split = splitLineCostParts(item, 'return');
      if (split.hasEstimated) {
        // R-055: الجزء المقدَّر من المرتجع لا يدخل ربح العميل المؤكد.
        row.estimatedReturnLines += 1;
        row.estimatedReturnAmount += split.quantity > 0
          ? netReturnLines[index] * (split.estimatedQty / split.quantity)
          : netReturnLines[index];
        row.estimatedReturnValue += split.estimatedCost;
      }
      if (!split.hasUnknown) return;
      row.unknownCostLines += 1;
      row.unknownCostReturns += split.quantity > 0
        ? netReturnLines[index] * (split.unknownQty / split.quantity)
        : netReturnLines[index];
    });
  }

  const rows = Object.values(map);
  for (const row of rows) {
    // BigSim: الربح من القيم الدقيقة ثم تقريب العرض — كان يُحسب من حقول مقرّبة
    // أصلًا فاختلف مجموع الصفوف عن البطاقة بقرش على 260 عميلًا.
    // نفس سقف الملخص: مستبعد العميل لا يتجاوز مبيعاته/مرتجعاته (تقريب السطور).
    {
      const exS = row.unknownCostSales + row.estimatedCostSales;
      if (exS > row.sales && exS > 0) { const k = row.sales / exS; row.unknownCostSales *= k; row.estimatedCostSales *= k; }
      const exR = row.unknownCostReturns + row.estimatedReturnAmount;
      if (exR > row.returns && exR > 0) { const k = row.returns / exR; row.unknownCostReturns *= k; row.estimatedReturnAmount *= k; }
    }
    const exactProfit = (row.sales - row.cost) - row.returnsProfit;
    // نفس معادلة knownNetProfit في الملخص: البيع المجهول يتخصم والمرتجع المجهول يتضاف،
    // والسطر المقدَّر يتخصم بإيراده وتقديره — الصف والبطاقة من معادلة واحدة.
    const exactKnown = exactProfit - row.unknownCostSales + row.unknownCostReturns
      - (row.estimatedCostSales - row.estimatedCostValue)
      + (row.estimatedReturnAmount - row.estimatedReturnValue);
    row.sales = roundMoney(row.sales);
    row.cost = roundMoney(row.cost);
    row.returns = roundMoney(row.returns);
    row.returnsProfit = roundMoney(row.returnsProfit);
    row.profit = roundMoney(exactProfit);
    row.knownProfit = roundMoney(exactKnown);
    row.unknownCostSales = roundMoney(row.unknownCostSales);
    row.unknownCostReturns = roundMoney(row.unknownCostReturns);
    row.estimatedCostSales = roundMoney(row.estimatedCostSales);
    row.estimatedCostValue = roundMoney(row.estimatedCostValue);
    row.estimatedReturnAmount = roundMoney(row.estimatedReturnAmount);
    row.estimatedReturnValue = roundMoney(row.estimatedReturnValue);
  }
  return rows.sort((a, b) => b.knownProfit - a.knownProfit);
}

/** صافي التحصيلات = التحصيلات - المبالغ المستردة نقداً للعملاء عند المرتجعات */
/**
 * صافي التحصيلات = التحصيلات − المسترد على المرتجعات **السارية** − الكاش اللي فضل مع العميل بعد
 * إلغاء مرتجع.
 * **العقد:** `returns` لازم تكون **كل** مرتجعات الفترة (بما فيها الملغية) — الدالة بتفلتر
 * الاسترداد بنفسها. تمرير قايمة سارية بس بيخفي الكاش اللي فضل (مقاس: لوحة 150 مقابل تقارير 300).
 */
export function getNetCollections(collections: Collection[], returns: Return[]): number {
  const gross = sumAmounts(collections, c => c.amount);
  // «المرتجع الملغي»: مسترد كاش لمرتجع اتلغى (والكاش رجع) ما يتخصمش من تحصيل اليوم — وإلا
  // صافي التحصيل بيقل بكذبة (٣٠٠ تحصيل ⇒ ٢٠٠) على مرتجع مش موجود.
  const refunds = sumAmounts(liveReturns(returns), r => r.refundAmount);
  // «كاش لم يُرَد» (مقاس ١٤ ديسمبر): مرتجع اتلغى والكاش فضل مع العميل ⇒ الفلوس خرجت من الدرج
  // وما رجعتش. صافي التحصيل كان ٣٠٠ والصح ١٥٠ — والكارت والخزنة كانوا بيزوّدوا ١٥٠.
  const cashKept = roundMoney((returns || []).reduce((s, r: any) => s + cashKeptOf(r), 0));
  // قرار عبدالعظيم (١٤ ديسمبر) — يلغي قاعدة AG-P2-07: الصافي **يظهر بالسالب**، مفيش قص عند صفر
  // ومفيش إخفاء. السالب معناه إن العميل دفع أكتر من مستحقه وله رصيد دائن، وده بيبان برسالة معتمدة
  // (`netCollectionsWarning`). كان مقصوصاً عند صفر فالصافي الغلط بيخفي فلوس العميل.
  return roundMoney(gross - refunds - cashKept);
}

/** رسالة صافي التحصيلات السالب — نص عبدالعظيم بالحرف. الصفر أو الموجب ⇒ مفيش رسالة. */
export const NET_COLLECTIONS_NEGATIVE_MESSAGE =
  'صافي التحصيلات بقى بالسالب — يعني العميل دفع أكتر من مستحقه، وله رصيد دائن عندك.';

export function netCollectionsWarning(value: number): string | null {
  return Number(value) < -0.004 ? NET_COLLECTIONS_NEGATIVE_MESSAGE : null;
}

/**
 * جزء من طبقة استهلكه البيع/المرتجع — بهويته عشان يتعاد بعينه (AG-P2-M81).
 * الطبقة اللي فضل منها رصيد بيفضل بنفس الـid، فالترجيع بيضيف ليه بدل ما يخلق طبقة جديدة.
 */
export interface ConsumedLayerPart {
  layerId: string;
  productId: string;
  quantity: number;
  unitCost: number;
  costUnknown: boolean;
  costKnownZero?: boolean;
  estimated?: boolean;
  futureStock?: boolean;
  date: string;
  seq?: number;
  /** كسر المراجع (١٤ ديسمبر): هوية الاستلام اللي الطبقة دي طلعت منه — بتفضل مع الجزء. */
  receiptId?: string;
}

/**
 * خصم كمية من طبقات المخزون بنظام FIFO (الأقدم أولاً) وإرجاع متوسط تكلفة الوحدة.
 * يُعيد نسخة جديدة من الطبقات دون تعديل المصفوفة الأصلية.
 */
export function consumeFifoLayers(
  layers: InventoryLayer[],
  productId: string,
  quantity: number,
  fallbackUnitCost: number,
  /**
   * PC-063 (قرار ١٤ ديسمبر): `notAfterDate` = تاريخ المستند. البيع ما يستهلكش طبقة **وصلت بعده**:
   * فاتورة ١٢/٠١ ما تاخدش تكلفة استلام ١٢/١٠ (مقاس المراجع: costAtSale = ٦٠ لبيع في فترة قبل
   * وصول البضاعة). الكمية بتتخصم من الطبقة الأحدث عشان المخزون يفضل مطابق للرف، بس الجزء ده
   * بيتوسم «بضاعة لسه ما وصلتش» وتكبفته **مجهولة** — مش رقم من مستقبل الفاتورة.
   */
  options: { atSaleTime?: boolean; notAfterDate?: string } = {}
): { layers: InventoryLayer[]; averageCost: number; costUnknown: boolean; costEstimated: boolean; shortfall: number; futureStockQty: number; consumed: ConsumedLayerPart[] } {
  const wanted = toAmount(quantity);
  const fallback = toAmount(fallbackUnitCost);
  // tip25 (حكم المالك): كمية صفر أو أقل = لا شيء استُهلك، فلا تكلفة معروفة. إرجاع الـfallback
  // هنا كان يصنع رقماً من غير طلب — فخ لأي نداء قادم يكتب ما يرجعه.
  if (!(wanted > 0)) {
    return { layers: layers.map(l => ({ ...l })), averageCost: 0, costUnknown: true, costEstimated: false, shortfall: 0, futureStockQty: 0, consumed: [] };
  }
  const cloned = layers.map(l => ({ ...l, quantity: toAmount(l.quantity), unitCost: toAmount(l.unitCost) }));
  let remaining = wanted;
  let costSum = 0;
  // tip25 (الجولة الثانية، حكم المالك): تكلفة السطر معروفة فقط لو **كل** طبقة استهلكها معروفة.
  // متوسط طبقة معروفة (100) وطبقة مجهولة (0) = 50، رقم نهائي موجب يبدو معروفاً وهو تخمين.
  // كان ده يمحو الجهالة قبل أن تصل الفاتورة، فما ينفعش أي إصلاح بعد كده يسترجعها.
  let touchedUnknown = false;
  let shortfall = 0;
  // AG-P2-M81: كل جزء اتخصم من طبقة بعينها — اللي بيرجع يتعرف هويته، مش متوسط.
  const consumed: ConsumedLayerPart[] = [];

  const productLayers = cloned
    .filter(l => l.productId === productId && l.quantity > 0)
    .sort((a, b) => {
      const byDate = a.date.localeCompare(b.date);
      if (byDate !== 0) return byDate;
      const bySeq = (a.seq ?? 0) - (b.seq ?? 0);
      if (bySeq !== 0) return bySeq;
      const byCreated = (a.createdAt || '').localeCompare(b.createdAt || '');
      if (byCreated !== 0) return byCreated;
      return a.id.localeCompare(b.id);
    });

  // PC-063: الحد الزمني للمستند — الطبقة اللي تاريخها بعده «لسه ما وصلتش» وقت المستند.
  const cutoff = String(options.notAfterDate || '').slice(0, 10);
  const isFutureLayer = (layer: any): boolean => {
    if (!cutoff) return false;
    // R-058: طبقة مرتجع بتاريخ الطبقة الأصلية لكنها لا تُتاح قبل تاريخ المرتجع.
    const avail = String(layer?.availableFrom || '').slice(0, 10);
    if (avail && avail > cutoff) return true;
    const d = String(layer?.date || '').slice(0, 10);
    if (!d) return false;
    return d > cutoff;
  };
  let futureStockQty = 0;
  const consumeLayer = (layer: any, take: number, future: boolean) => {
    // طبقة مجهولة: موسومة costUnknown، أو تكلفتها ليست رقماً أكبر من صفر
    const layerUnknown = !costValueIsKnown(layer, layer.unitCost);
    if (layerUnknown) touchedUnknown = true;
    if (future) {
      // PC-063: الوحدة اللي من طبقة لسه ما وصلتش بتتخصم من الرف (المخزون يفضل صح)
      // وتكلفتها **مجهولة** للفترة دي — مش صفر معلوم ولا سعر من المستقبل.
      futureStockQty += take;
      touchedUnknown = true;
    } else {
      costSum += take * layer.unitCost;
    }
    layer.quantity -= take;
    remaining -= take;
    consumed.push({
      layerId: String(layer.id),
      productId: String(layer.productId),
      quantity: take,
      unitCost: Number(layer.unitCost) || 0,
      // الانحدار المقاس (١٤ ديسمبر): الجزء اللي جاي من طبقة أحدث كان بيتوسم `costUnknown`،
      // فرجوعه للطبقة (تعديل الفاتورة) بيكتب تكلفة **صفر** على طبقة قيمتها ١٠٠. الوسم
      // `costUnknown` مكانه **السطر** (الحكم على ربح الفترة)، والجزء بيحمل تكلفة طبقته الحقيقية
      // عشان الرف ما يتصفّرش. `futureStock` بيفضل علامة الجزء.
      costUnknown: layerUnknown,
      ...(isExplicitZeroCost(layer, layer.unitCost) ? { costKnownZero: true } : {}),
      date: String(layer.date || ''),
      ...(typeof layer.seq === 'number' ? { seq: layer.seq } : {}),
      // كسر المراجع (١٤ ديسمبر): هوية الاستلام بتمشي مع الجزء، فالطبقة لما ترجع ترجع لأصلها.
      ...(String((layer as any).receiptId || '') ? { receiptId: String((layer as any).receiptId) } : {}),
      ...(future ? { futureStock: true } : {})
    } as ConsumedLayerPart);
  };
  // الجولة ١: الطبقات اللي كانت موجودة في تاريخ المستند (أو قبله) — هي وحدها اللي بتقيّم.
  for (const layer of productLayers) {
    if (remaining <= 0) break;
    if (isFutureLayer(layer)) continue;
    consumeLayer(layer, Math.min(layer.quantity, remaining), false);
  }
  // الجولة ٢: الباقي من طبقات وصلت بعد تاريخ المستند — كمية تخصم، وتكلفة مجهولة.
  for (const layer of productLayers) {
    if (remaining <= 0) break;
    if (!isFutureLayer(layer) || !(layer.quantity > 0)) continue;
    consumeLayer(layer, Math.min(layer.quantity, remaining), true);
  }

  // كمية بلا طبقة. حكم المالك (10 ديسمبر): سعر الشراء المقروء **وقت البيع** شرعي — addInvoice
  // شغال في يوم البيع، وسعر الصنف في اللحظة دي هو تكلفة الشراء المقروءة وقت البيع، لا سعر اليوم
  // بعد سنوات. الممنوع هو قراءة سعر اليوم **بعد كده** لتقييم بيع قديم، وده مش هنا: القراءة
  // المتأخرة (E) تفضل مجهولة، والـfallback يُستخدم هنا فقط لو النداء معلَّم `atSaleTime`.
  // AG-P2-M75 (تقرير ١٢ ديسمبر): الرقم ده **تقدير** — الكمية دي ملهاش طبقة ولا فاتورة شراء.
  // فالسطر بيتوسم `costEstimated` ويخرج من الربح المؤكد (ورقمه بيفضل معروضاً باسمه)، بدل ما
  // يتقرا تكلفة مقاسة.
  let costEstimated = false;
  if (remaining > 0) {
    shortfall = remaining;
    // الشرط `atSaleTime`: الرقم الممرَّر لازم يكون تكلفة وقت البيع نفسها. تعديل فاتورة قديمة كان
    // بيمرّر سعر شراء النهاردة هنا، فيقيّم بيع قديم بسعر جديد.
    if (options.atSaleTime === true && fallback > 0) {
      costSum += remaining * fallback;
      costEstimated = true;
    } else {
      touchedUnknown = true;
      costSum += remaining * fallback;
    }
  }

  const cleaned = cloned.filter(l => l.quantity > 0.00001);
  const rawAverage = wanted > 0 ? costSum / wanted : fallback;
  const averageCost = touchedUnknown ? 0 : rawAverage;
  return { layers: cleaned, averageCost, costUnknown: touchedUnknown, costEstimated: costEstimated && !touchedUnknown, shortfall, futureStockQty, consumed };
}

/**
 * 1.7.56 (تسوية عجز مختلط): بيع ٨ (٥×١٠٠ من طبقة + عجز ٣) ثم استلام/دفعة
 * افتتاحية ١٠×١٢٠ — التكلفة الصح ٥×١٠٠+٣×١٢٠=٨٦٠ والربح ٢٤٠٠−٨٦٠=١٥٤٠
 * والمجهول صفر. قفل وسم العجز وحده كان يترك `consumedLayers` على ٥ فقط،
 * فيقرأ `splitLineCostParts` الباقي ٣ مجهولاً رغم أن تكلفته وصلت فعلاً.
 * الحكم الموحد لكل باب دخول مخزون (استلام/أول مدة/تسوية): الجزء المسدد
 * يُضاف إلى `consumedLayers` بهوية طبقته، الأقدم فاتورةً أولاً، وتُعاد
 * كتابة الوسوم من الأجزاء نفسها — لا من متوسط يبتلع جزءاً.
 */
export function settleShortfallParts<T extends { id?: string; date?: string; createdAt?: string; items?: any[] }>(
  invoices: T[],
  productId: string,
  settledParts: ConsumedLayerPart[]
): { invoices: T[]; settledQty: number } {
  const queue = (settledParts || [])
    .filter(p => p && String(p.productId) === String(productId) && toAmount(p.quantity) > 0.000001)
    .map(p => ({ ...p, quantity: roundQty4(toAmount(p.quantity)) }));
  if (!queue.length) return { invoices, settledQty: 0 };
  const order = [...(invoices || [])]
    .filter(inv => (inv.items || []).some((it: any) => String(it?.productId) === String(productId) && toAmount(it?.stockShortfall) > 0.000001))
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))
      || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      || String(a.id || '').localeCompare(String(b.id || '')))
    .map(inv => String(inv.id));
  const rank = new Map(order.map((id, i) => [id, i]));
  let settledQty = 0;
  const takeParts = (need: number): ConsumedLayerPart[] => {
    const out: ConsumedLayerPart[] = [];
    let left = need;
    while (left > 0.000001 && queue.length) {
      const head = queue[0];
      const take = Math.min(head.quantity, left);
      out.push({ ...head, quantity: roundQty4(take) });
      head.quantity = roundQty4(head.quantity - take);
      if (!(head.quantity > 0.000001)) queue.shift();
      left = roundQty4(left - take);
      settledQty = roundQty4(settledQty + take);
    }
    return out;
  };
  // التوزيع بترتيب الأقدمية، والإخراج بترتيب القائمة الأصلي.
  const byId = new Map<string, T>();
  for (const inv of [...(invoices || [])].sort((a, b) => (rank.get(String(a.id)) ?? 9999) - (rank.get(String(b.id)) ?? 9999))) {
    if (!rank.has(String(inv.id)) || !queue.length) { byId.set(String(inv.id), inv); continue; }
    const items = (inv.items || []).map((it: any) => {
      if (!queue.length || String(it?.productId) !== String(productId)) return it;
      const sh = toAmount(it?.stockShortfall);
      if (!(sh > 0.000001)) return it;
      const parts = takeParts(sh);
      if (!parts.length) return it;
      const taken = parts.reduce((s, p) => s + p.quantity, 0);
      const rest = roundQty4(Math.max(0, sh - taken));
      const merged: any[] = [...(Array.isArray(it.consumedLayers) ? it.consumedLayers : [])];
      for (const part of parts) {
        const at = merged.findIndex((p: any) => String(p?.layerId || '') === String(part.layerId)
          && toAmount(p?.unitCost) === toAmount(part.unitCost)
          && (p?.costUnknown === true) === (part.costUnknown === true)
          && !(p as any)?.futureStock);
        if (at >= 0) merged[at] = { ...merged[at], quantity: roundQty4(toAmount(merged[at].quantity) + part.quantity) };
        else merged.push(part);
      }
      const qty = Math.max(0, toAmount(it.quantity));
      const knownParts = merged.filter((p: any) => !(p as any)?.futureStock && costValueIsKnown(p, p?.unitCost));
      const knownQty = knownParts.reduce((s: number, p: any) => s + toAmount(p.quantity), 0);
      const knownValue = knownParts.reduce((s: number, p: any) => s + toAmount(p.quantity) * toAmount(p.unitCost), 0);
      const unknownPartsQty = merged
        .filter((p: any) => (p as any)?.futureStock === true || !costValueIsKnown(p, p?.unitCost))
        .reduce((s: number, p: any) => s + toAmount(p.quantity), 0);
      const settledKnown = parts.filter(p => costValueIsKnown(p, p.unitCost));
      const settledAvg = settledKnown.length
        ? settledKnown.reduce((s, p) => s + p.quantity * toAmount(p.unitCost), 0)
          / settledKnown.reduce((s, p) => s + p.quantity, 0)
        : 0;
      const unknownQty = roundQty4(rest + unknownPartsQty);
      const { stockShortfall: _sh, ...others } = it;
      return {
        ...others,
        consumedLayers: merged,
        ...(qty > 0 ? { costAtSale: Math.round(((knownValue + rest * settledAvg) / qty) * 1e10) / 1e10 } : {}),
        ...(rest > 0.000001 ? { stockShortfall: rest } : {}),
        ...(unknownQty > 0.000001 || knownQty < qty - 0.000001
          ? { costUnknown: true, unknownQty: Math.max(unknownQty, roundQty4(qty - knownQty)) }
          : { costUnknown: undefined, unknownQty: undefined }),
        ...(rest > 0.000001 ? { costEstimated: true } : { costEstimated: undefined })
      };
    });
    byId.set(String(inv.id), { ...inv, items });
  }
  return { invoices: (invoices || []).map(inv => byId.get(String(inv.id)) || inv), settledQty };
}

/**
 * AG-P2-M81 (حكم المراجع): تكلفة الكمية الراجعة هي تكلفة سطرها وقت البيع (`costAtSale`) وحدها،
 * بتاريخ الطبقة الأصلية. سعر البيع ليس تكلفة، وسعر شراء اليوم يعيد تقييم تاريخ، ومتوسط الطبقات
 * تكلفة بضاعة أخرى. المفقود أو غير المقروء = مجهول: الكمية ترجع، والقيمة لا تُختلق.
 */
/**
 * تدقيق مستقل (١٤ ديسمبر، عيب «الطبقات الشبحية»): الكمية اللي ترجع للرف من سطر بيع = الكمية
 * ناقص `stockShortfall` (الوحدات اللي اتباعت من رصيد مش موجود). الوحدات دي مكانت أصلًا في طبقة،
 * فترجيعها بيكوّن طبقة بقيمة مخترَعة (مقاس: 5 من صفر ⇒ تعديل لـ3 ⇒ طبقة 2@40 وتقييم 1,080 بدل 1,000).
 */
export function restorableQuantityOf(item: any): number {
  const qty = toAmount(item && (item as any).quantity);
  const shortfall = Math.max(0, toAmount(item && (item as any).stockShortfall));
  const rest = Math.round((qty - shortfall) * 10000) / 10000;
  return rest > 0 ? rest : 0;
}

export function restoreCostOf(item: any): { cost: number; unknown: boolean } {
  // الوسم غلاب (حكم المالك 11 ديسمبر): سطر متوسّم «التكلفة غير معروفة» ما بيرجعش بتكلفة،
  // حتى لو خانة الرقم فيها حاجة. الرقم أثر تخزين، مش دليل.
  if (item && (item as any).costUnknown === true) return { cost: 0, unknown: true };
  // تكلفة **تقديرية** (سطر اتباع من رصيد غير كافٍ) مش تكلفة مقاسة: ترجع الكمية بلا قيمة مخترَعة.
  if (item && (item as any).costEstimated === true) return { cost: 0, unknown: true };
  const raw = item ? (item as any).costAtSale : undefined;
  if (raw === null || raw === undefined) return { cost: 0, unknown: true };
  if (isAmountUnreadable(raw)) return { cost: 0, unknown: true };
  const n = toAmount(raw);
  if (!(n > 0) && !isExplicitZeroCost(item, raw)) return { cost: 0, unknown: true };
  return { cost: n, unknown: false };
}

/** طبقة إرجاع: بالتكلفة إن كانت معروفة، وبوسم `costUnknown` إن كانت مجهولة (الكمية ترجع، القيمة لا تُختلق) */
export function pushRestoredLayer(
  layers: InventoryLayer[],
  productId: string,
  quantity: number,
  item: any,
  receiptId: string,
  date: string
): InventoryLayer[] {
  const { cost, unknown } = restoreCostOf(item);
  const next = pushInventoryLayer(layers, productId, quantity, cost, receiptId, date, false, isExplicitZeroCost(item));
  if (!unknown || next.length === layers.length) return next;
  const out = next.slice();
  out[out.length - 1] = { ...out[out.length - 1], costUnknown: true } as InventoryLayer;
  return out;
}

/**
 * AG-P2-M81: إرجاع الأجزاء اللي اتخصمت من الطبقات **بعينها** — عند حذف مرتجع مندوب.
 *
 * العيب المقيس (تقرير ١٢ ديسمبر): المرتجع كان بيخصم طبقات FIFO ويرمي هويتها، فالترجيع بعد كده
 * بيخمّن: `restoreCostOf` مش بتلاقي `costAtSale` على سطر المرتجع (مش مكتوب أصلاً) فبترجع مجهولة،
 * فالكمية ترجع للرف بقيمة غير معروفة والقيمة تُفقد. وكان ممكن كمان ترجع بسعر بيع أو بمتوسط طبقات
 * تانية — وده يقيّم بضاعة بضاعةً أخرى.
 *
 * الدالة بترجع كل جزء لطبقته: نفس الـid والتكلفة والتاريخ والترتيب. الطبقة اللي لسه ليها رصيد
 * بتاخد الكمية فوق رصيدها، واللي اختفت بترجع بنفس هويتها. `maxQuantity` سقف أمان ضد انحراف
 * الطبقات (ما نضيفش وحدات فوق الرصيد المعدود)، والقص من آخر الأجزاء (الأحدث) عشان الأقدم — هو
 * اللي أغلب الظن لسه موجود — يتعاد كامل.
 */
export function restoreConsumedLayers(
  layers: InventoryLayer[],
  parts: ConsumedLayerPart[] | undefined,
  receiptId: string,
  maxQuantity = Number.POSITIVE_INFINITY,
  fallbackProductId = ''
): { layers: InventoryLayer[]; restored: number } {
  // 1.7.58: جزء قديم بلا productId (عيب مرتجع المندوب) يأخذ صنف سطره من المستدعي،
  // وطبقة متضررة productId='undefined' تُرمَّم في مكانها بدل إنشاء معرّف مكرر.
  const validPid = (v: any) => { const t = String(v ?? '').trim(); return t && t !== 'undefined' && t !== 'null' ? t : ''; };
  const out = (layers || []).map(l => ({ ...l }));
  const list = Array.isArray(parts) ? parts : [];
  const total = list.reduce((s, p) => s + toAmount(p && p.quantity), 0);
  // سقف الأمان: ما يتعادش أكتر من المطلوب ولا أكتر من الفجوة بين الطبقات والرصيد
  let budget = Math.max(0, Math.min(total, Number.isFinite(maxQuantity) ? maxQuantity : total));
  let restored = 0;
  for (const part of list) {
    if (!(budget > 0)) break;
    const take = Math.min(toAmount(part.quantity), budget);
    if (!(take > 0)) continue;
    const partAvail = String((part as any).availableFrom || '').slice(0, 10);
    const partProductId = validPid(fallbackProductId) || validPid((part as any).productId); // صنف السطر سلطة
    const sameId = out.filter(l => String(l.id) === String(part.layerId));
    let existingFound = sameId.find(l => validPid(l.productId) === partProductId && partProductId !== '')
      || sameId.find(l => !validPid(l.productId));
    if (existingFound && !validPid(existingFound.productId) && partProductId) existingFound.productId = partProductId;
    // دمج صفوف متضررة مكررة بنفس الهوية والصنف والتكلفة والاستلام والتاريخ قبل الإضافة.
    if (existingFound) {
      for (let i = out.length - 1; i >= 0; i--) {
        const dup: any = out[i];
        if (dup === existingFound || String(dup.id) !== String(part.layerId)) continue;
        if ((validPid(dup.productId) || partProductId) !== partProductId) continue;
        if (toAmount(dup.unitCost) !== toAmount(part.unitCost)) continue;
        if (String(dup.receiptId || '') !== String((part as any).receiptId || dup.receiptId || '')) continue;
        existingFound.quantity = Math.round((toAmount(existingFound.quantity) + toAmount(dup.quantity)) * 10000) / 10000;
        if (dup.costUnknown === true) (existingFound as any).costUnknown = true;
        out.splice(i, 1);
      }
    }
    // U01 وجه الدمج: كمية متاحة من تاريخ لاحق لا تندمج في طبقة متاحة قبله،
    // وإلا صارت متاحة قبل رجوعها. تُفصل طبقة بنفس الهوية والتكلفة وتاريخ الإتاحة.
    const existingAvail = existingFound ? String((existingFound as any).availableFrom || existingFound.date || '').slice(0, 10) : '';
    const existing = existingFound && (!partAvail || existingAvail === partAvail)
      && ((existingFound as any).costUnknown === true) === (part.costUnknown === true)
      && Math.abs(toAmount(existingFound.unitCost) - toAmount(part.unitCost)) < 0.000001 ? existingFound : undefined;
    if (existing) {
      existing.quantity = Math.round((toAmount(existing.quantity) + take) * 10000) / 10000;
      if (part.costUnknown && (existing as any).costUnknown !== true) {
        (existing as any).costUnknown = true;
      }
    } else {
      out.push({
        id: (existingFound && partAvail) || sameId.length > 0 ? generateId() : (String(part.layerId) || generateId()),
        productId: partProductId,
        quantity: take,
        unitCost: toAmount(part.unitCost),
        ...(part.costUnknown ? { costUnknown: true } : {}),
        // هوية الاستلام الأصلية للجزء أولاً — `receiptId` الممرَّر بديل احتياطي للأجزاء القديمة.
        receiptId: String((part as any).receiptId || receiptId || ''),
        date: String(part.date || ''),
        ...(partAvail ? { availableFrom: partAvail } : {}),
        ...(typeof part.seq === 'number' ? { seq: part.seq } : {}),
        createdAt: new Date().toISOString()
      } as InventoryLayer);
    }
    budget -= take;
    restored += take;
  }
  return { layers: out, restored: Math.round(restored * 10000) / 10000 };
}

/**
 * M1/M2 (مراجعة خارجية ١٨ ديسمبر، وقرار المالك على الهاتف): اتفاقية توزيع المرتجع مسمّاة —
 * **العجز (بيع فوق المخزون) أولًا، ثم أجزاء التكلفة المجهولة، ثم أجزاء `consumedLayers`
 * المعروفة بترتيب استهلاكها الأصلي (الأقدم أولًا)**. التوزيع تراكمي: دفتر المرتجعات السابقة
 * على سطر الفاتورة (`ledger` بفهرس السطر) هو الإزاحة، فمرتجعان جزئيان بيكملوا بعض ولا
 * يعيدان تخصيص نفس الوحدة. كل جزء بيحمل هويته (طبقة/استلام/تاريخ/تكلفة) عشان الوحدة
 * ترجع لطبقتها الأصلية، وجزء العجز مالوش طبقة أصلًا فما بيخلقش قيمة على الرف.
 */
export interface ReturnCostPart {
  quantity: number;
  unitCost: number | null;
  unknown?: boolean;
  estimated?: boolean;
  shortfall?: boolean;
  layerCostUnknown?: boolean;
  layerId?: string;
  receiptId?: string;
  date?: string;
  seq?: number;
  invoiceLineIndex?: number;
  invoiceId?: string;
}

const roundQty4 = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;

/** شرائح سطر فاتورة واحدة بترتيب اتفاقية المرتجع (عجز ← مجهول ← معروف بترتيب الاستهلاك). */
export function returnSegmentsForLine(line: any, invoiceLineIndex: number, invoiceDate = ''): ReturnCostPart[] {
  const qty = Math.max(0, toAmount(line?.quantity));
  if (!(qty > 0)) return [];
  const shortfall = Math.min(qty, Math.max(0, toAmount(line?.stockShortfall)));
  const unknownQtyField = Math.min(qty, Math.max(0, toAmount(line?.unknownQty)));
  const consumed = (Array.isArray(line?.consumedLayers) ? line.consumedLayers : [])
    .filter((p: any) => p && toAmount(p.quantity) > 0);
  const consumedQty = consumed.reduce((s: number, p: any) => s + toAmount(p.quantity), 0);
  const knownConsumedValue = consumed
    .filter((p: any) => costValueIsKnown(p, p.unitCost))
    .reduce((s: number, p: any) => s + toAmount(p.quantity) * toAmount(p.unitCost), 0);
  const lineCost = toAmount(line?.costAtSale);
  // تكلفة وحدة العجز التقديرية = الباقي من قيمة السطر بعد أجزائه المعروفة (سعر وقت البيع
  // اللي اتقيّم بيه العجز أصلًا)، لا متوسط السطر كله.
  // 1.7.49 (A1/PC-018): الباقي ده صالح بس لو `costAtSale` متوسط السطر كله شاملًا
  // قيمة العجز المقدَّرة (بيع اليوم M-75، ووسمه تقديري لا مجهول). سطر موسوم
  // «مجهول» (عجز جزئي بعد إعادة تخصيص) تكلفته متوسط الجزء المعروف وحده،
  // فالباقي بيخترع تكلفة تقديرية للجزء المجهول ويبلع عدّه — العجز يفضل مجهولاً.
  let shortfallUnitCost: number | null = null;
  if (shortfall > 0 && lineCost > 0 && line?.costUnknown !== true) {
    const residual = (qty * lineCost - knownConsumedValue) / shortfall;
    if (residual > 0.000001) shortfallUnitCost = Math.round(residual * 1e10) / 1e10; // XLSX33-29: مشتق من باقي قيمة — دقة تحفظ الإجمالي
  }
  const unknownSegments: ReturnCostPart[] = [];
  const knownSegments: ReturnCostPart[] = [];
  if (shortfall > 0) {
    unknownSegments.push({
      quantity: shortfall, unitCost: shortfallUnitCost, shortfall: true,
      estimated: shortfallUnitCost !== null, unknown: shortfallUnitCost === null,
      invoiceLineIndex
    });
  }
  for (const part of consumed) {
    const unitCost = toAmount(part.unitCost);
    const layerUnknown = !costValueIsKnown(part, part.unitCost);
    const future = (part as any).futureStock === true;
    const seg: ReturnCostPart = {
      quantity: toAmount(part.quantity),
      unitCost: layerUnknown ? null : unitCost,
      unknown: layerUnknown || future,
      // جزء مختوم مقدَّر (تعديل كمية أبقى وحدات قديمة مقدَّرة): التقدير
      // على الجزء نفسه، فلا يقرأه الربح المؤكد تكلفة مقاسة.
      estimated: !layerUnknown && !future && (part as any).estimated === true,
      layerCostUnknown: layerUnknown,
      ...(String(part.layerId || '') ? { layerId: String(part.layerId) } : {}),
      ...(String(part.receiptId || '') ? { receiptId: String(part.receiptId) } : {}),
      date: String(part.date || invoiceDate || ''),
      ...(typeof part.seq === 'number' ? { seq: part.seq } : {}),
      invoiceLineIndex
    };
    (seg.unknown ? unknownSegments : knownSegments).push(seg);
  }
  const accounted = consumedQty + shortfall;
  if (accounted < qty - 0.000001) {
    const remainder = roundQty4(qty - accounted);
    if (consumed.length === 0) {
      // سطر قديم بلا أجزاء: الجزء المجهول الموسوم أولًا، والباقي بمتوسط تكلفة السطر
      // إن كانت معروفة — بلا هوية طبقة مخترعة (تاريخه تاريخ الفاتورة).
      const unkRem = Math.min(remainder, Math.max(0, unknownQtyField - shortfall));
      if (unkRem > 0.000001) unknownSegments.push({ quantity: unkRem, unitCost: null, unknown: true, invoiceLineIndex });
      const knownRem = roundQty4(remainder - unkRem);
      if (knownRem > 0.000001) {
        // جزئي بلا شرائح (كمية ٢، تكلفة ٦٠، unknownQty ١): الرقم
        // المختوم متوسط الجزء المعروف وحده، ووسم costUnknown يفسّره
        // الجزء المجهول المسمّى — فالمعروف ١×٦٠ لا يُبتلع (ربح مؤكد
        // ٤٠ ومجهول ١٠٠، لا صفر و٢٠٠). بلا جزء مجهول يفسّر الوسم،
        // الحكم الغلّاب تحت يحوّل الكل مجهولاً كما كان.
        const rawScalar = line?.costAtSale;
        const scalarKnown = rawScalar !== null && rawScalar !== undefined
          && String(rawScalar).trim() !== '' && !isAmountUnreadable(rawScalar)
          && (lineCost > 0 || (lineCost === 0 && line?.costKnownZero === true));
        if (scalarKnown) {
          knownSegments.push({ quantity: knownRem, unitCost: lineCost, date: String(invoiceDate || ''), invoiceLineIndex });
        } else {
          unknownSegments.push({ quantity: knownRem, unitCost: null, unknown: true, invoiceLineIndex });
        }
      }
    } else {
      // أجزاء ناقصة عن كمية السطر بلا عجز يفسرها: الباقي مجهول الهوية، لا قيمة مخترعة.
      unknownSegments.push({ quantity: remainder, unitCost: null, unknown: true, invoiceLineIndex });
    }
  }
  // وسم «مجهول» على السطر بلا جزء مجهول يفسره: الوسم غلّاب، فالمعروف ظاهريًا يبقى مجهولًا.
  if (line?.costUnknown === true && unknownSegments.length === 0) {
    for (const seg of knownSegments) { seg.unknown = true; seg.layerCostUnknown = true; }
    return [...knownSegments];
  }
  const ordered = [...unknownSegments, ...knownSegments];
  const out: ReturnCostPart[] = [];
  let left = qty;
  for (const seg of ordered) {
    if (!(left > 0.000001)) break;
    const take = Math.min(seg.quantity, left);
    out.push({ ...seg, quantity: roundQty4(take) });
    left = roundQty4(left - take);
  }
  return out;
}

/**
 * تخصيص مرتجع على سطور فاتورته بالاتفاقية المسمّاة فوق. `ledger` (فهرس السطر ← كمية
 * سبق إرجاعها) بيتحرك مع التخصيص، فبنود نفس المرتجع والمرتجعات الجزئية اللي بعده
 * بيكملوا من حيث وقف اللي قبلهم. سطور السعر المطابق أولًا (ترتيب فقط)، ثم باقي سطور الصنف.
 */
export function allocateReturnCostParts(
  invoiceItems: any[],
  ledger: Record<string, number>,
  productId: string,
  unitPrice: number,
  quantity: number,
  invoiceDate = ''
): { parts: ReturnCostPart[]; allocated: number } {
  let left = Math.max(0, toAmount(quantity));
  const parts: ReturnCostPart[] = [];
  const candidates = (invoiceItems || [])
    .map((line: any, idx: number) => ({ line, idx }))
    .filter(({ line, idx }) => line && String(line.productId || '') === String(productId || '')
      && Math.max(0, toAmount(line.quantity) - Math.max(0, toAmount(ledger[String(idx)]))) > 0.000001);
  const priceMatches = candidates.filter(({ line }) =>
    Math.round(toAmount(line.unitPrice) * 100) === Math.round(toAmount(unitPrice) * 100));
  const ordered = [...priceMatches, ...candidates.filter((c) => !priceMatches.includes(c))];
  for (const { line, idx } of ordered) {
    if (!(left > 0.000001)) break;
    const before = Math.max(0, toAmount(ledger[String(idx)]));
    const free = Math.max(0, toAmount(line.quantity) - before);
    const takeLine = Math.min(free, left);
    if (!(takeLine > 0.000001)) continue;
    let skip = before;
    let takeLeft = takeLine;
    for (const seg of returnSegmentsForLine(line, idx, invoiceDate)) {
      if (!(takeLeft > 0.000001)) break;
      if (skip >= seg.quantity - 0.000001) { skip = roundQty4(skip - seg.quantity); continue; }
      const segFree = roundQty4(seg.quantity - skip);
      skip = 0;
      const take = Math.min(segFree, takeLeft);
      if (take > 0.000001) parts.push({ ...seg, quantity: roundQty4(take) });
      takeLeft = roundQty4(takeLeft - take);
    }
    ledger[String(idx)] = roundQty4(before + takeLine);
    left = roundQty4(left - takeLine);
  }
  return { parts, allocated: roundQty4(toAmount(quantity) - left) };
}

/**
 * آخر سعر بيع مسجل للصنف عند العميل نفسه (حكم المالك 2026-12-20): مرتجع العميل
 * غير المرتبط بفاتورة يُسأل صاحب المحل عن سعره قبل الحفظ — السعر ييجي من آخر
 * فاتورة بيع سابقة للعميل للصنف نفسه ويُعرض ليؤكّده أو يعدّله، ولو مفيش فاتورة
 * سابقة لا يُحفظ المرتجع حتى يدخل القيمة يدويًا. «آخر» بتاريخ الفاتورة ثم وقت
 * إنشائها؛ سطر بسعر صفر/غير مقروء لا يُقترح.
 */
export function lastCustomerSalePrice(
  invoices: any[],
  customerId: string,
  productId: string,
  returnDate = ''
): { unitPrice: number; invoiceNumber: string; date: string } | null {
  // 1.7.48: «سابقة» تعني بتاريخ المرتجع أو قبله — فاتورة أحدث من المرتجع
  // (إدخال رجعي) لا تُقترح سعرًا ولا تُورث تكلفة.
  const cutoff = String(returnDate || '').slice(0, 10);
  let best: { unitPrice: number; invoiceNumber: string; date: string; stamp: string } | null = null;
  for (const inv of invoices || []) {
    if (!inv || inv.dataDamaged === true || String(inv.customerId || '') !== String(customerId || '')) continue;
    if (cutoff && String(inv.date || '').slice(0, 10) > cutoff) continue;
    for (const line of inv.items || []) {
      if (!line || String(line.productId || '') !== String(productId || '')) continue;
      const price = toAmount(line.unitPrice);
      if (!(price > 0)) continue;
      const stamp = `${String(inv.date || '').slice(0, 10)}|${String(inv.createdAt || '')}`;
      if (!best || stamp >= best.stamp) {
        best = { unitPrice: price, invoiceNumber: String(inv.number || ''), date: String(inv.date || '').slice(0, 10), stamp };
      }
    }
  }
  return best ? { unitPrice: best.unitPrice, invoiceNumber: best.invoiceNumber, date: best.date } : null;
}

/**
 * مرتجع عميل **بلا ربط فاتورة** (حكم المالك 2026-12-20): التكلفة تُورث من سطور بيع
 * العميل نفسه المسجلة — كالسيوم تكلفته 100 وبيعه 300، بيع 5 ربحه 1000 ومرتجع 2
 * يبقى الربح 600. قبل كده المرتجع غير المرتبط تكلفته «غير معروف» رغم إدخال قيمته
 * وسعر وحدته، فصافي الربح المؤكد يظهر 1000 كأن المرتجع ما حصلش.
 * التوزيع: فواتير العميل الأقدم أولًا (مطابقة سعر الوحدة أولًا داخل الترتيب)،
 * ودفتر الاستهلاك يشمل المرتجعات المرتبطة وغير المرتبطة السابقة بإعادة تشغيلها
 * بنفس القاعدة، فلا تُخصَّص نفس الوحدة مرتين. ما لا مصدر بيع له يبقى مجهولًا —
 * لا اختراع بسعر شراء اليوم.
 */
export function allocateCustomerReturnCostParts(
  customerInvoices: any[],
  priorReturns: any[],
  productId: string,
  unitPrice: number,
  quantity: number,
  returnDate = ''
): { parts: ReturnCostPart[]; allocated: number } {
  const ledgers = customerReturnLedgers(customerInvoices, priorReturns, productId);
  return allocateAcrossCustomerInvoices(customerInvoices, ledgers, productId, unitPrice, quantity, returnDate);
}

function sortedCustomerInvoices(customerInvoices: any[], productId: string, returnDate = ''): any[] {
  const cutoff = String(returnDate || '').slice(0, 10);
  return (customerInvoices || [])
    .filter((inv) => inv && inv.dataDamaged !== true
      && (!cutoff || String(inv.date || '').slice(0, 10) <= cutoff)
      && (inv.items || []).some((it: any) => String(it?.productId || '') === String(productId)))
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.number || '').localeCompare(String(b.number || ''), undefined, { numeric: true }));
}

function allocateAcrossCustomerInvoices(
  customerInvoices: any[],
  ledgers: Map<string, Record<string, number>>,
  productId: string,
  unitPrice: number,
  quantity: number,
  returnDate = ''
): { parts: ReturnCostPart[]; allocated: number } {
  const invoices = sortedCustomerInvoices(customerInvoices, productId, returnDate);
  // الترتيب بسعر **هذا** المرتجع: مطابقة السعر أولًا ثم الأقدم.
  const priceMatch = (inv: any) => (inv.items || []).some((it: any) =>
    String(it?.productId || '') === String(productId)
    && Math.round(toAmount(it.unitPrice) * 100) === Math.round(toAmount(unitPrice) * 100));
  const ordered = [...invoices.filter(priceMatch), ...invoices.filter((inv) => !priceMatch(inv))];
  let left = Math.max(0, toAmount(quantity));
  const parts: ReturnCostPart[] = [];
  for (const inv of ordered) {
    if (!(left > 0.000001)) break;
    const key = String(inv.id);
    if (!ledgers.has(key)) ledgers.set(key, {});
    const alloc = allocateReturnCostParts(inv.items as any[], ledgers.get(key) as Record<string, number>, productId, unitPrice, left, String(inv.date || ''));
    parts.push(...alloc.parts.map((part) => ({ ...part, invoiceId: key })));
    left = roundQty4(left - alloc.allocated);
  }
  return { parts, allocated: roundQty4(toAmount(quantity) - left) };
}

/**
 * دفتر استهلاك سطور بيع العميل من كل مرتجعاته السابقة — مرتبط وغير مرتبط معًا،
 * وكل مرتجع سابق يُعاد تشغيله بترتيب سعره هو. ده الدفتر الواحد اللي السقف
 * والتكلفة والخصم وقفل الفاتورة بيقروا منه، فلا تُخصَّص نفس الوحدة مرتين.
 */
export function customerReturnLedgers(
  customerInvoices: any[],
  priorReturns: any[],
  productId: string
): Map<string, Record<string, number>> {
  const invoices = sortedCustomerInvoices(customerInvoices, productId);
  const ledgers = new Map<string, Record<string, number>>();
  const ledgerFor = (inv: any) => {
    const key = String(inv.id);
    if (!ledgers.has(key)) ledgers.set(key, {});
    return ledgers.get(key) as Record<string, number>;
  };
  const prior = [...(priorReturns || [])].sort((a, b) =>
    String(a?.date || '').localeCompare(String(b?.date || '')) || String(a?.createdAt || '').localeCompare(String(b?.createdAt || '')));
  for (const ret of prior) {
    for (const item of (ret?.items || [])) {
      if (String(item?.productId || '') !== String(productId)) continue;
      const qty = Math.max(0, toAmount(item.quantity));
      if (!(qty > 0)) continue;
      if (ret.invoiceId) {
        const inv = invoices.find((i) => String(i.id) === String(ret.invoiceId));
        // مرتجع سابق بتاريخ قبل فاتورته لا يستهلك سطورها في الدفتر.
        if (inv && (!ret.date || String(inv.date || '').slice(0, 10) <= String(ret.date).slice(0, 10))) {
          allocateReturnCostParts(inv.items as any[], ledgerFor(inv), productId, toAmount(item.unitPrice), qty, String(inv.date || ''));
        }
      } else {
        // كل مرتجع سابق يُعاد بحدّ تاريخه هو، لا بتاريخ اليوم ولا بلا حدّ.
        allocateAcrossCustomerInvoices(customerInvoices, ledgers, productId, toAmount(item.unitPrice), qty, String(ret?.date || ''));
      }
    }
  }
  return ledgers;
}

/** صافي العجز القائم (بيع فوق المخزون ناقص ما رجع منه) بالكمية والقيمة التقديرية والاسم. */
export function stockShortfallSummary(invoices: any[] = [], returns: any[] = []): {
  quantity: number; value: number; names: string[];
  byProduct: Map<string, { quantity: number; value: number; name: string }>;
} {
  const byProduct = new Map<string, { quantity: number; value: number; name: string }>();
  const add = (pid: string, name: string, qty: number, value: number) => {
    if (!pid) return;
    const cur = byProduct.get(pid) || { quantity: 0, value: 0, name: name || pid };
    cur.quantity = roundQty4(cur.quantity + qty);
    cur.value = roundMoney(cur.value + value);
    if (name) cur.name = name;
    byProduct.set(pid, cur);
  };
  for (const inv of invoices || []) {
    if (!inv || inv.dataDamaged === true) continue;
    (Array.isArray(inv.items) ? inv.items : []).forEach((it: any, idx: number) => {
      const short = Math.max(0, toAmount(it?.stockShortfall));
      if (!(short > 0)) return;
      const seg = returnSegmentsForLine(it, idx, String(inv.date || '')).find((s) => s.shortfall);
      add(String(it.productId || ''), String(it.productName || ''), short, short * (seg?.unitCost || 0));
    });
  }
  for (const ret of liveReturns(returns || [])) {
    for (const it of ((ret as any)?.items || [])) {
      const parts = Array.isArray(it?.returnCostParts) ? it.returnCostParts : null;
      if (parts) {
        for (const part of parts) {
          if (!part?.shortfall) continue;
          add(String(it.productId || ''), String(it.productName || ''),
            -toAmount(part.quantity), -toAmount(part.quantity) * (toAmount(part.unitCost) || 0));
        }
      } else {
        const short = Math.max(0, toAmount(it?.shortfallQty));
        if (short > 0) add(String(it.productId || ''), String(it.productName || ''), -short, -short * toAmount(it.costAtSale));
      }
    }
  }
  let quantity = 0; let value = 0; const names: string[] = [];
  for (const [, row] of byProduct) {
    if (row.quantity > 0.000001) { quantity += row.quantity; value += row.value; names.push(row.name); }
  }
  return { quantity: roundQty4(quantity), value: roundMoney(value), names, byProduct };
}

/** العجز المفسِّر لفرق الرصيد عن الطبقات، صافيًا بعد مرتجعات العجز السارية. */
export function explainedShortfallByProduct(invoices: any[] = [], returns: any[] = []): Map<string, number> {
  const out = new Map<string, number>();
  for (const [pid, row] of stockShortfallSummary(invoices, returns).byProduct) {
    if (row.quantity > 0.000001) out.set(pid, row.quantity);
  }
  return out;
}

/**
 * M6: الفواتير اللي تكلفتها اتحركت فعلًا بين قبل/بعد (إعادة تسعير استلام رجعي أو تسوية
 * عجز) — بالرقم والمبلغ قبل/بعد، لا قائمة كل فواتير الصنف.
 */
export function repricedInvoiceMoves(before: any[] = [], after: any[] = []): Array<{
  id: string; number: string; beforeCost: number; afterCost: number; delta: number;
  unknownBefore: number; unknownAfter: number;
  profitBefore: number; profitAfter: number; unknownSalesBefore: number; unknownSalesAfter: number;
  unknownQtyBefore: number; unknownQtyAfter: number;
  estimatedSalesBefore: number; estimatedSalesAfter: number;
  estimatedQtyBefore: number; estimatedQtyAfter: number;
}> {
  const measure = (inv: any) => {
    let cost = 0; let unknown = 0; let knownSales = 0; let unknownSales = 0; let unknownQty = 0;
    let estimatedSales = 0; let estimatedQty = 0;
    // أساس صافي الخصم: ربح المعاينة على صافي بيع الفاتورة بعد خصمها، لا الإجمالي
    // قبل الخصم.
    // D1 (1.7.53): القياس بنفس تقسيم ملخص الربح (`splitLineCostParts`) حرفيًا —
    // سطر مختلط معروف/مجهول كان بيتحسب كله مجهولًا في المعاينة والتدقيق بينما
    // المطبَّق بيحتفظ بجزئه المعروف، فالمالك يؤكد على أرقام غير التي تحدث.
    // التكلفة المعروفة = مقاسة الأجزاء المعروفة، والمقدَّرة خارج المؤكد باسمها،
    // والإيراد بيتقسم بنسبة الكمية زي الملخص بالضبط.
    const netLines = netLineSales(inv?.items || [], inv);
    (inv?.items || []).forEach((it: any, idx: number) => {
      const qty = toAmount(it.quantity);
      const lineSales = netLines[idx] ?? roundMoney(qty * toAmount(it.unitPrice));
      const split = splitLineCostParts(it, 'sale');
      cost += split.knownCost;
      if (split.hasUnknown) unknown += 1;
      unknownQty += split.unknownQty;
      estimatedQty += split.estimatedQty;
      if (qty > 0) {
        knownSales += lineSales * (split.knownQty / qty);
        unknownSales += lineSales * (split.unknownQty / qty);
        estimatedSales += lineSales * (split.estimatedQty / qty);
      }
    });
    return { cost: roundMoney(cost), unknown, profit: roundMoney(knownSales - cost),
      unknownSales: roundMoney(unknownSales), unknownQty: Math.round(unknownQty * 10000) / 10000,
      estimatedSales: roundMoney(estimatedSales), estimatedQty: Math.round(estimatedQty * 10000) / 10000 };
  };
  const beforeById = new Map((before || []).map((inv: any) => [String(inv?.id || ''), inv]));
  const out: Array<{ id: string; number: string; beforeCost: number; afterCost: number; delta: number; unknownBefore: number; unknownAfter: number; profitBefore: number; profitAfter: number; unknownSalesBefore: number; unknownSalesAfter: number; unknownQtyBefore: number; unknownQtyAfter: number; estimatedSalesBefore: number; estimatedSalesAfter: number; estimatedQtyBefore: number; estimatedQtyAfter: number }> = [];
  for (const inv of after || []) {
    const prev = beforeById.get(String(inv?.id || ''));
    if (!prev) continue;
    const b = measure(prev); const a = measure(inv);
    const delta = roundMoney(a.cost - b.cost);
    if (Math.abs(delta) < 0.005 && a.unknown === b.unknown
      && Math.abs(a.unknownSales - b.unknownSales) < 0.005
      && Math.abs(a.unknownQty - b.unknownQty) < 0.000001
      && Math.abs(a.estimatedSales - b.estimatedSales) < 0.005
      && Math.abs(a.estimatedQty - b.estimatedQty) < 0.000001
      && Math.abs(a.profit - b.profit) < 0.005) continue;
    out.push({
      id: String(inv.id || ''), number: String(inv.number || inv.id || ''),
      beforeCost: b.cost, afterCost: a.cost, delta,
      unknownBefore: b.unknown, unknownAfter: a.unknown,
      profitBefore: b.profit, profitAfter: a.profit,
      unknownSalesBefore: b.unknownSales, unknownSalesAfter: a.unknownSales,
      unknownQtyBefore: b.unknownQty, unknownQtyAfter: a.unknownQty,
      estimatedSalesBefore: b.estimatedSales, estimatedSalesAfter: a.estimatedSales,
      estimatedQtyBefore: b.estimatedQty, estimatedQtyAfter: a.estimatedQty
    });
  }
  return out.sort((x, y) => x.number.localeCompare(y.number));
}

/**
 * M5: إجمالي سطر فاتورة لا يساوي الكمية×السعر — رفض صريح بالاسم والرقمين بدل الاستبدال
 * الصامت. سطر مخزَّن قديم لم يتغيّر في التعديل لا يقفل تعديل ملاحظة؛ أي سطر جديد أو متغيّر يُفحص.
 */
export function invoiceLineTotalMismatch(items: any[] = [], storedItems?: any[]): string | null {
  for (let i = 0; i < (items || []).length; i++) {
    const it = items[i];
    if (!it || it.total === null || it.total === undefined || String(it.total).trim() === '') continue;
    if (isAmountUnreadable(it.total) || isAmountUnreadable(it.unitPrice)) continue;
    const qty = toAmount(it.quantity);
    const price = toAmount(it.unitPrice);
    if (!(qty > 0)) continue;
    const expected = roundMoney(qty * price);
    const sent = roundMoney(toAmount(it.total));
    if (Math.abs(sent - expected) < 0.005) continue;
    // إجمالي صفر مع سعر موجب = إجمالي مشتق لم يُرسل (المسار بيحسبه كمية×سعر)،
    // مش خصم سطر مدّعى — الرفض هنا كان بيكسر المعدلات الدقيقة (D3c).
    if (sent === 0 && price > 0) continue;
    const stored = storedItems ? storedItems[i] : undefined;
    if (stored && String(stored.productId || '') === String(it.productId || '')
      && Math.abs(toAmount(stored.quantity) - qty) < 0.000001
      && Math.abs(toAmount(stored.unitPrice) - price) < 0.000001
      && Math.abs(roundMoney(toAmount(stored.total)) - sent) < 0.005) continue;
    // تعديل سعر وإجمالي قديم لم يُحدَّث (يساوي المخزَّن حرفيًا): مشتق يُعاد حسابه
    // من السعر الجديد (إصلاح سعر غير مقروء)، مش خصم سطر جديد مدّعى.
    if (stored && String(stored.productId || '') === String(it.productId || '')
      && Math.abs(roundMoney(toAmount(stored.total)) - sent) < 0.005
      && Math.abs(toAmount(stored.unitPrice) - price) >= 0.000001) continue;
    return `إجمالي بند «${it.productName || i + 1}» (${sent}) لا يساوي الكمية × السعر (${qty} × ${price} = ${expected}) — لم تُحفظ الفاتورة. صحّح إجمالي البند أو سعره، والخصم يتسجّل في خانة خصم الفاتورة لا داخل إجمالي البند.`;
  }
  return null;
}

/** وحدات رجعت للرف بتكلفة غير معروفة — تُعدّ وتُسمّى على شاشة المخزون، ولا تدخل قيمة المخزون */
export function collectUnknownCostLayers(layers: InventoryLayer[] = []) {
  const rows = layers
    .filter(l => (l as any).costUnknown === true && Number(l.quantity) > 0)
    .map(l => ({
      id: String(l.id || ''), productId: l.productId, quantity: Number(l.quantity),
      unitCost: Number(l.unitCost) || 0, receiptId: l.receiptId, date: l.date,
      availableFrom: (l as any).availableFrom || undefined
    }));
  return {
    count: rows.length,
    quantity: roundMoney(rows.reduce((s, r) => s + r.quantity, 0)),
    rows
  };
}

/** إضافة طبقة مخزون (عند الاستلام أو إعادة كمية من فاتورة محذوفة/معدّلة أو مرتجع عميل) */
export function pushInventoryLayer(
  layers: InventoryLayer[],
  productId: string,
  quantity: number,
  unitCost: number,
  receiptId: string,
  date: string,
  costUnknown = false,
  costKnownZero = false
): InventoryLayer[] {
  const qty = toAmount(quantity);
  if (qty <= 0) return layers;
  // متوسط ٢٤: seq داخل الصنف وحده — طبقة جديدة تأخذ تالي صنفها، لا تالي
  // أكبر رقم في المحل كله.
  let maxSeq = 0;
  for (const l of layers) {
    if (String(l.productId || '') !== String(productId)) continue;
    if (typeof l.seq === 'number' && Number.isFinite(l.seq) && Math.floor(l.seq) > maxSeq) {
      maxSeq = Math.floor(l.seq);
    }
  }
  return [
    ...layers,
    {
      id: generateId(),
      productId,
      quantity: qty,
      unitCost: toAmount(unitCost),
      ...(costUnknown ? { costUnknown: true } : {}),
      ...(!costUnknown && costKnownZero && toAmount(unitCost) === 0 ? { costKnownZero: true, costUnknown: false } : {}),
      receiptId,
      date,
      seq: maxSeq + 1,
      createdAt: new Date().toISOString()
    }
  ];
}

/**
 * AG-P2-بند5: بضاعة أول المدة — قيمة في المخزون، ومنها ما هو مسجَّل باسم مندوب.
 * M4 (قرار المالك ١٨ ديسمبر): المسجَّلة باسم مندوب شركة **دَين على المحل للمندوب/الشركة**
 * (`heldByRepsValue` = إجمالي هذا الدَين قبل المدفوعات والمرتجعات، وهو نفسه مجموع
 * `openingStockValue` لكل المندوبين في `getRepresentativeBalance`)، والباقي بلا مندوب
 * رأس مال المحل في المخزون. القيمة في المخزون والالتزام منفصلان: لا ربح ولا خسارة من التسجيل.
 * مصدر واحد للرقم: كل صفحة تعرضه تقرأ من هنا، مفيش حساب تاني في الشاشة. السطر اللي تكلفته مجهولة
 * بيتعدّ ويُسمّى، وما بيدخلش في القيمة كأنه صفر (قاعدة م4).
 */
export function getOpeningStockSummary(data: { openingInventoryDocs?: any[] }): {
  value: number; units: number; lines: number;
  heldByRepsValue: number; heldByRepsUnits: number;
  inStoreValue: number; unknownLines: number;
} {
  const docs = (data.openingInventoryDocs || []).filter((d: any) => isOpeningDocApproved(d));
  let value = 0, units = 0, lines = 0, heldByRepsValue = 0, heldByRepsUnits = 0, unknownLines = 0;
  for (const d of docs) {
    for (const it of (d?.items || [])) {
      lines += 1;
      const qty = toAmount(it?.quantity);
      const lineCost = readOpeningLineCost(it);
      const costKnown = lineCost.kind === 'number';
      const lineValue = costKnown ? qty * (lineCost as { value: number }).value : 0;
      if (!costKnown) unknownLines += 1;
      units += qty;
      value += lineValue;
      if (String(it?.representativeId || '').trim()) {
        heldByRepsUnits += qty;
        heldByRepsValue += lineValue;
      }
    }
  }
  return { value, units, lines, heldByRepsValue, heldByRepsUnits, inStoreValue: value - heldByRepsValue, unknownLines };
}

/**
 * tip30-٦ (حكم المالك، 11 ديسمبر): تقييم المخزون **في لحظة** — أول المدة وآخر المخزون على حدود
 * الفترة. مفيش لقطة تقييم محفوظة في البيانات، فالرقم ده **إعادة بناء** مش قراءة:
 *
 *   قيمة المخزون في T = (طبقات بتاريخ ≤ T بقيمتها المتبقية الآن) + (تكلفة المبيعات اللي حصلت بعد T)
 *
 * السبب إن ده مش تخمين: الـFIFO بيستهلك الأقدم أولاً، فالوحدات اللي اتباعت بعد T كانت فعلاً على
 * الرف في T وخصمها واقع في «المتبقي الآن» — فبنرجّعها. والأهم إن الفرق بين قيمتين محسوبتين بنفس
 * القاعدة بيتشال فيه الخطأ المشترك، فالمعادلة الرباعية بتقفل على أي فترة، واللي بيفضل ظاهر هو
 * الفرق الحقيقي بس (استلام محذوف مابيسيبش طبقة أصلاً).
 *
 * الحدود المعروفة، وبتتقال على الورق: الطبقات المجهولة التكلفة والمستندات التالفة خارج الطرفين،
 * ولو الرصيد خرج سالب في أي يوم بيظهر فرق مش بيتخبى.
 */
/**
 * «إعادة تخصيص طبقات صنف واحد من المستندات» (س٥٠، ١٤ ديسمبر).
 *
 * العيب المقاس: لما استلام يوصل بتاريخ **أقدم** من حركات موجودة، الفواتير القديمة كانت بتفضل
 * مخصَّصة على الطبقات اللي كانت موجودة وقتها. مقاس: فاتورة ١ اتخصّصت لطبقة ١٣٩، وبعد استلام
 * ٥×٨٣ بتاريخ أقدم بقت الطبقات ١×٨٣ + ١×١٣٩ = ٢٢٢ والفيفو الصح ٢×١٣٩ = ٢٧٨.
 *
 * الدالة بتعيد تشغيل الفيفو لصنف واحد من المستندات (أول المدة + استلامات + مرتجعات عميل = داخل،
 * فواتير + مرتجعات مندوب = خارج) **بالترتيب الزمني**، وبترجّع: الطبقات النهائية + تكلفة كل سطر
 * بيع + الأجزاء اللي اتخصمت من كل سطر (هويتها من مستندها، عشان أي تعديل/حذف بعد كده يرجّعها صح).
 */
export interface ReallocLineCost {
  costAtSale: number;
  costUnknown: boolean;
  stockShortfall: number;
  /** PC-063: وحدات من طبقات وصلت **بعد** تاريخ المستند — كمية تخصم وتكلفتها مجهولة */
  futureStockQty: number;
  consumedLayers: ConsumedLayerPart[];
}
/**
 * تكلفة جزء مرتجع مخصص بهوية استلامه: تكلفة الاستلام **الحالية** لا لقطة وقت
 * البيع — تصحيح تكلفة الاستلام لازم يوصل للطبقة الراجعة (PC-064ب) وإلا
 * التقييم يفضل بالتكلفة القديمة وربح مخترع من الفرق. مطابقة بسطور الاستلام
 * لنفس الصنف؛ لو التكاليف متعددة ومختلفة في نفس الاستلام تبقى اللقطة.
 */
export function currentReceiptPartCost(receipts: any[] | undefined, part: any, productId: string): number | null {
  const rid = String(part?.receiptId || '');
  if (!rid) return null;
  const receipt = (receipts || []).find((r: any) => String(r?.id || '') === rid);
  if (!receipt) return null;
  const costs = new Set<number>();
  for (const it of ((receipt as any).items || [])) {
    if (String(it?.productId || '') !== String(productId || '')) continue;
    const c = toAmount(it?.unitCost);
    if (c > 0 && (it as any)?.costUnknown !== true) costs.add(Math.round(c * 10000) / 10000);
  }
  return costs.size === 1 ? [...costs][0] : null;
}

export function reallocateProductFifo(params: {
  productId: string;
  invoices?: any[];
  receipts?: any[];
  openingDocs?: any[];
  returns?: any[];
  repReturns?: any[];
  /** PC-017ب (قرار ١٤ ديسمبر): تسويات الجرد بتدخل إعادة بناء الطبقات ككمية بتكلفة غير معروفة */
  adjustments?: any[];
  /**
   * PC-063 (١٤ ديسمبر): الطبقات الحالية نفسها. الطبقة اللي مصدرها مستند متمرَّر بتتحسب من
   * المستند (مصدر واحد، بلا عدّ مزدوج)، والطبقة اللي ملهاش مستند (نسخة قديمة/استيراد) بتتحسب
   * أصل — وإلا تغيير تاريخ فاتورة على بيانات بلا مستندات كان بيمسح الرف كله (مقاس: ٥ وحدات
   * ⇒ طبقات فاضية وتقييم صفر).
   */
  layers?: any[];
}): { layers: InventoryLayer[]; lineCosts: Map<string, ReallocLineCost> } {
  const pid = String(params.productId || '');
  const lineCosts = new Map<string, ReallocLineCost>();
  if (!pid) return { layers: [], lineCosts };

  // داخل: أول المدة (قبل استلامات نفس اليوم) ثم الاستلامات ثم مرتجعات العميل — بترتيب (تاريخ، نوع، مصدر)
  // PC-019 (١٥ ديسمبر): صنفين بنفس التكلفة في نفس الاستلام كانوا بياخدوا نفس مفتاح الطبقة
  // (`receipt::date::cost`) ⇒ الطبقتين بيندمجوا، الكمية الكلية بتقل، وحماية «ما نمسحش وحدات»
  // بتوقف التخصيص فيترفض الحفظ كله. `lineKey` بيفرّق السطور من غير ما يلمس `srcId`.
  type InSlice = { date: string; sortDate: string; order: number; srcId: string; qty: number; cost: number; unknown: boolean; lineKey: string; createdAt: string; availableFrom?: string };
  const ins: InSlice[] = [];
  const addIn = (date: string, order: number, srcId: string, qty: number, cost: number, unknown: boolean, lineKey: string, createdAt = '', sortDate?: string, availableFrom?: string) => {
    if (!(qty > 0)) return;
    const d = String(date || '').slice(0, 10);
    ins.push({ date: d, sortDate: String(sortDate || d).slice(0, 10), order, srcId, qty, cost, unknown, lineKey, createdAt: String(createdAt || ''), ...(availableFrom ? { availableFrom } : {}) });
  };
  for (const d of params.openingDocs || []) {
    if (!d || !isOpeningDocApproved(d)) continue;
    const items = (Array.isArray(d.items) ? d.items : []) as any[];
    for (let li = 0; li < items.length; li++) {
      const it = items[li];
      if (String(it?.productId || '') !== pid) continue;
      const cost = toAmount(it?.unitCost);
      const openingDocDate = String((d as any).openingDate || (d as any).date || '').trim();
      // R-016: مفتاح سطر فريد لكل مصدر (أول مدة/مرتجع/تسوية/يتيم) لا للاستلام فقط.
      addIn(openingDocDate, -2, String(d.id || ''), toAmount(it?.quantity), cost, !costValueIsKnown(it, cost), 'o' + li, String((d as any).createdAt || ''));
    }
  }
  for (const r of params.receipts || []) {
    const rItems = (r?.items || []) as any[];
    for (let li = 0; li < rItems.length; li++) {
      const it = rItems[li];
      if (String(it?.productId || '') !== pid) continue;
      const cost = toAmount(it?.unitCost);
      addIn(r.date, -1, String(r.id || ''), toAmount(it?.quantity), cost, !costValueIsKnown(it, cost), 'l' + li, String((r as any).createdAt || ''));
    }
  }
  // R-014/N2-04: الملغي لا يدخل إعادة التخصيص أبدًا — الفلترة داخل الدالة نفسها.
  for (const ret of liveReturns(params.returns || [])) {
    const items = (Array.isArray((ret as any)?.items) ? (ret as any).items : []) as any[];
    for (let li = 0; li < items.length; li++) {
      const it = items[li];
      if (String(it?.productId || '') !== pid) continue;
      // M1/M2: مرتجع بأجزاء مخصصة — الوارد هو الأجزاء اللي رجعت طبقة فعلًا بهويتها
      // وتاريخها الأصلي، وجزء العجز مالوش وارد (هو بيقلل الرصيد السالب بس). بلا ده
      // إعادة التخصيص كانت بتخلق طبقة للعجز وبتعيد تسعير البيع نفسه منها.
      const allocParts = Array.isArray((it as any)?.returnCostParts) ? (it as any).returnCostParts : null;
      if (allocParts) {
        allocParts.forEach((part: any, pi: number) => {
          if (!part || part.shortfall === true || !(toAmount(part.quantity) > 0)) return;
          const origDate = String(part.date || '').slice(0, 10);
          addIn((ret as any).date, 0,
            String(part.receiptId || '') || `ret-${String((ret as any).id || '')}`,
            toAmount(part.quantity),
            currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost),
            part.layerCostUnknown === true || (!((currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost)) > 0) && !isExplicitZeroCost(part, currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost))),
            `r${li}-${pi}`, String((ret as any).createdAt || ''),
            origDate || undefined,
            origDate ? String((ret as any).date || '').slice(0, 10) : undefined);
        });
        continue;
      }
      const rc = restoreCostOf(it);
      // R-058: ترتيب FIFO بتاريخ الطبقة الأصلية، والإتاحة من تاريخ المرتجع.
      const parts = Array.isArray((it as any)?.consumedLayers) ? (it as any).consumedLayers : [];
      const origDate = parts.map((x: any) => String(x?.date || '')).filter(Boolean).sort()[0] || '';
      addIn((ret as any).date, 0, `ret-${String((ret as any).id || '')}`, toAmount(it?.quantity), toAmount(rc.cost), rc.unknown === true, 'r' + li, String((ret as any).createdAt || ''), origDate || undefined, origDate ? String((ret as any).date || '').slice(0, 10) : undefined);
    }
  }
  for (const adj of (params.adjustments || [])) {
    const items = (adj?.items || []) as any[];
    for (let li = 0; li < items.length; li++) {
      const it = items[li];
      if (String(it?.productId || '') !== pid) continue;
      const qty = toAmount(it?.deltaQuantity);
      if (!(qty > 0)) continue;
      const cost = toAmount(it?.unitCost);
      const unknown = !costValueIsKnown(it, cost);
      addIn(adj.date, -0.5, `adj-${String(adj.id || '')}`, qty, cost, unknown, 'a' + li, String((adj as any).createdAt || ''));
    }
  }
  {
    const docKeys = new Set(ins.map((i) => i.srcId));
    for (const l of (params.layers || [])) {
      if (String((l as any)?.productId || '') !== pid) continue;
      const rawRid = String((l as any)?.receiptId || '').trim();
      // R-128: طبقة التسوية receiptId=opening-adj:<id> هي نفس adj-<id> — لا تُعدّ مرتين.
      const rid = rawRid.replace(/^opening:/, '').replace(/^opening-adj:/, 'adj-');
      if (rid && (docKeys.has(rid) || docKeys.has(`ret-${rid}`) || docKeys.has(rawRid))) continue;
      const cost = toAmount((l as any)?.unitCost);
      const qty = toAmount((l as any)?.quantity);
      if (!(qty > 0)) continue;
      addIn(String((l as any)?.date || ''), -0.9, rawRid || String((l as any)?.id || ''), qty, cost,
        !costValueIsKnown(l, cost), 'x' + String((l as any)?.id || ''), String((l as any)?.createdAt || ''), undefined,
        (l as any)?.availableFrom ? String((l as any).availableFrom).slice(0, 10) : undefined);
    }
  }
  // R-016: نفس اليوم بترتيب الإنشاء الحقيقي لا أبجديًا بالمعرّف.
  ins.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.order - b.order
    || a.createdAt.localeCompare(b.createdAt) || a.srcId.localeCompare(b.srcId) || a.lineKey.localeCompare(b.lineKey));

  type Out = { date: string; order: number; srcId: string; qty: number; invId?: string; lineIndex?: number; createdAt: string };
  const outs: Out[] = [];
  for (const inv of (params.invoices || [])) {
    if (inv?.dataDamaged === true) continue;
    (Array.isArray(inv.items) ? inv.items : []).forEach((it: any, idx: number) => {
      if (String(it?.productId || '') !== pid) return;
      const qty = toAmount(it?.quantity);
      if (!(qty > 0)) return;
      outs.push({ date: String(inv.date || '').slice(0, 10), order: 0, srcId: String(inv.id || ''), qty, invId: String(inv.id || ''), lineIndex: idx, createdAt: String((inv as any).createdAt || '') });
    });
  }
  for (const rr of (params.repReturns || [])) {
    for (const it of (rr?.items || [])) {
      if (String(it?.productId || '') !== pid) continue;
      const qty = toAmount(it?.quantity);
      if (!(qty > 0)) continue;
      outs.push({ date: String(rr.date || '').slice(0, 10), order: 1, srcId: String(rr.id || ''), qty, createdAt: String((rr as any).createdAt || '') });
    }
  }
  for (const adj of (params.adjustments || [])) {
    for (const it of (adj?.items || [])) {
      if (String(it?.productId || '') !== pid) continue;
      const qty = toAmount(it?.deltaQuantity);
      if (!(qty < 0)) continue;
      outs.push({ date: String(adj.date || '').slice(0, 10), order: 2, srcId: `adj-${String(adj.id || '')}`, qty: Math.abs(qty), createdAt: String((adj as any).createdAt || '') });
    }
  }
  outs.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.srcId.localeCompare(b.srcId));

  const qty0 = ins.map(sl => sl.qty);
  // PC-063 (قرار ١٤ ديسمبر): التخصيص يحترم ترتيب التواريخ. المستند بتاريخ D ما بياخدش تكلفة
  // طبقة وصلت بعد D. الكمية بتتخصم منها (الرف يفضل مطابق) لكن الجزء ده بيتوسم «بضاعة لسه ما
  // وصلتش» وتكبفته مجهولة — فمستند في الماضي ما بيتقيّمش ببضاعة المستقبل.
  for (const out of outs) {
    let left = out.qty;
    let costSum = 0;
    let taken = 0;
    let futureQty = 0;
    let touchedUnknown = false;
    const parts: ConsumedLayerPart[] = [];
    const takeFrom = (idx: number, future: boolean) => {
      const sl = ins[idx];
      const avail = qty0[idx];
      if (!(avail > 0.000001) || !(left > 0.000001)) return;
      const take = Math.min(avail, left);
      qty0[idx] = Math.round((avail - take) * 10000) / 10000;
      left = Math.round((left - take) * 10000) / 10000;
      taken = Math.round((taken + take) * 10000) / 10000;
      if (future) { futureQty = Math.round((futureQty + take) * 10000) / 10000; touchedUnknown = true; }
      else if (sl.unknown) touchedUnknown = true; else costSum += take * sl.cost;
      parts.push({
        layerId: `${sl.srcId}::${sl.sortDate}::${sl.cost}#${sl.lineKey}`,
        productId: pid,
        quantity: take,
        unitCost: sl.cost,
        // نفس قاعدة consumeFifoLayers: تكلفة الطبقة الحقيقية على الجزء، والجهالة على السطر.
        costUnknown: sl.unknown,
        date: sl.sortDate,
        receiptId: sl.srcId,
        ...(future ? { futureStock: true } : {})
      } as ConsumedLayerPart);
    };
    const notYet = (sl: InSlice) => !!(out.date && ((sl.availableFrom && sl.availableFrom > out.date) || (sl.date && sl.date > out.date)));
    for (let i = 0; i < ins.length && left > 0.000001; i++) {
      if (!(qty0[i] > 0.000001)) continue;
      if (notYet(ins[i])) continue;
      takeFrom(i, false);
    }
    for (let i = 0; i < ins.length && left > 0.000001; i++) {
      if (!(qty0[i] > 0.000001)) continue;
      if (!notYet(ins[i])) continue;
      // M2: شريحة مرتجع متاحة من تاريخ الرجوع بس — بيع قبلها ما يستهلكهاش حتى
      // كـ«مستقبل»، وإلا وحدات العجز بتاكل الطبقة الراجعة وبيختفي الرف (رف ٢×٦٠،
      // بيع ٥، مرتجع ٥ ⇒ طبقات صفر بدل ٢×٦٠). طبقة استلام مستقبلية بس هي اللي
      // بتتخصم كميةً وتتوسم futureStock.
      const availFrom = ins[i]?.availableFrom;
      if (availFrom && out.date && availFrom > out.date) continue;
      takeFrom(i, true);
    }
    if (out.invId) {
      const avg = taken > 0 ? Math.round((costSum / taken) * 1e10) / 1e10 : 0; // XLSX33-29: متوسط مشتق — دقة تحفظ الإجمالي بالقرش، لا تقريب قرشين
      lineCosts.set(`${out.invId}#${out.lineIndex}`, {
        costAtSale: avg,
        // R-015: عجز جزئي = تكلفة غير مؤكدة للسطر كله، لا «معروفة» بمتوسط الجزء.
        costUnknown: touchedUnknown || left > 0.000001,
        stockShortfall: Math.round(left * 10000) / 10000,
        futureStockQty: futureQty,
        consumedLayers: parts
      });
    }
  }

  const layers: InventoryLayer[] = [];
  ins.forEach((sl, i) => {
    const q = qty0[i];
    if (!(q > 0.000001)) return;
    layers.push({
      id: `${sl.srcId || 'L'}::${sl.sortDate}::${sl.cost}#${sl.lineKey}`,
      productId: pid,
      quantity: Math.round(q * 10000) / 10000,
      unitCost: sl.cost,
      ...(sl.unknown ? { costUnknown: true } : {}),
      receiptId: sl.srcId,
      date: sl.sortDate,
      seq: i + 1,
      ...(sl.createdAt ? { createdAt: sl.createdAt } : {}),
      ...(sl.availableFrom ? { availableFrom: sl.availableFrom } : {})
    } as InventoryLayer);
  });
  return { layers, lineCosts };
}

export function getInventoryValuationAsOf(params: {
  layers?: any[];
  invoices?: any[];
  receipts?: any[];
  openingDocs?: any[];
  /**
   * تدقيق مستقل (١.٧.٣٤): المرتجعات اللي رجعت للمخزون. مش لازم تكون طبقتها موجودة —
   * استعادة نسخة قديمة أو استيراد JSON بدون جدول الطبقات بيسيب مرتجعاً بلا طبقة، والتقييم
   * كان بيتجاهله فيطلع ناقصاً بقيمته (مقاس: ١٨٠٠ بدل ١٩٠٠ على مرتجع ١٠٠).
   */
  returns?: any[];
  /**
   * كسر المراجع (١٤ ديسمبر): مرتجعات المندوب كانت **غايبة** عن إعادة البناء خالص — استلامين
   * ٢٠ وحدة ← مرتجع مندوب ٣ ⇒ الطبقات ١١٢٠ وإعادة البناء ٢٣٠٠. الوحدات اللي خرجت من عهدة
   * المندوب لازم تخرج من الأصل زي البيع بالظبط.
   */
  repReturns?: any[];
  adjustments?: any[];
  products?: Product[];
  /** تاريخ الحد بصيغة YYYY-MM-DD */
  date: string;
  /** start: ما قبل التاريخ (بداية الفترة) — end: حتى التاريخ (آخر الفترة) */
  boundary?: 'start' | 'end';
}): {
  value: number;
  unknownLayers: number;
  layers: number;
  unknownLayerProductIds: string[];
  /** تكلفة مبيعات بعد الحد اللي اترجعت للقيمة — بيان على الورق */
  addedBackSales: number;
  addedBackInvoices: number;
  /** وحدات اتعادت بناؤها من الاستلامات/أول المدة عشان الـFIFO يشتغل على الأصل مش على المتبقي */
  reconstructedUnits: number;
  /** تكلفة المبيعات على أساس الـFIFO (من الطبقات) لحد الحد — بتتقارن بالمخزَّنة في سطر الفرق */
  fifoCostOfSales: number;
} {
  const day = String(params.date || '').slice(0, 10);
  const boundary = params.boundary === 'start' ? 'start' : 'end';
  const layers = (params.layers || []).filter((l) => l && String(l.productId || ''));
  const inScope = (d: string) => {
    const dd = String(d || '').slice(0, 10);
    if (!day) return true;
    if (!dd) return true; // طبقة بلا تاريخ مالها موضع على الخط الزمني — تتعدّ في الطرفين
    return boundary === 'start' ? dd < day : dd <= day;
  };

  // tip30-٦ (تصحيح): القيمة في لحظة = إعادة تشغيل الـFIFO من الأصل، مش «المتبقي الآن + مبيعات بعد الحد».
  // الطريقة القديمة كانت بتضيف مبيعات بعد الحد من غير ما تعرف طبقة إيه اللي باعت، فاستلام جوه
  // الفترة كان بيتحسب مرتين: مرة في أول المدة (عن طريق مبيعاته) ومرة في المشتريات.
  // الأصل هنا من مستند الاستلام/أول المدة (الكمية اللي دخلت)، والمتبقي من الطبقة نفسها لما مفيش مستند.
  const originQty = new Map<string, number>();
  const addDoc = (docId: string, doc: any) => {
    for (const it of (doc?.items || [])) {
      const pid = String(it?.productId || '');
      if (!pid) continue;
      const key = `${docId}|${pid}`;
      originQty.set(key, (originQty.get(key) || 0) + (Number(it?.quantity) || 0));
    }
  };
  for (const r of params.receipts || []) if (r && r.id) addDoc(String(r.id), r);
  for (const d of params.openingDocs || []) if (d && d.id && isOpeningDocApproved(d)) addDoc(String(d.id), d);

  type Ev = { date: string; order: number; kind: 'in' | 'out'; productId: string; qty: number; cost: number; unknown: boolean; layerId?: string; sortDate?: string; tie?: string };
  const events: Ev[] = [];
  // ١٢ ديسمبر (مراجعة 1.7.33): نفس عيب بادئة `opening:` اللي اتصلح في getStockLayerDrift،
  // لسه هنا. طبقة أول المدة بتتكتب بـ`receiptId = 'opening:' + doc.id`، والمقارنة كانت بالمفتاح
  // الخام — فالمستند ما كانش بيتطابق وبيتضاف تاني كأصل (٢٣٠٠ و١٣٠ وحدة بدل ١١٥٠ و٦٥).
  const originDocKey = (receiptId: unknown) => String(receiptId || '').replace(/^opening:/, '');
  // كسر المراجع (١٤ ديسمبر، مسار التاريخ): أي عملية بتعيد ترقيم الطبقة (تعديل فاتورة، مرتجع مندوب)
  // بتخلّي الطبقة تحمل رقم الفاتورة/المرتجع بدل رقم الاستلام — فالمستند مبقاش له طبقة مطابقة
  // وبيتضاف كأصل **جنب** الطبقة. مقاس: فاتورة ١٢ بتاريخ ١١/١٢ ← تعديل لـ١٠ ⇒ تقييم ١١/١٢
  // ١٣١٦٫٦٧ والصح ٧٠٠ (+٦١٦٫٦٧ = قيمة الطبقة نفسها).
  // القاعدة: **المستندات هي الأصل** لأي صنف ليه مستند (استلام أو أول مدة). الطبقة بتدخل كأصل
  // للصنف اللي مالهوش مستند بس (نسخة قديمة/استيراد بلا مستندات). كده مستحيل يتحسب الاتنين مع بعض.
  const documentedProductIds = new Set<string>();
  for (const r of params.receipts || []) for (const it of ((r as any)?.items || [])) {
    const pid = String(it?.productId || '');
    if (pid) documentedProductIds.add(pid);
  }
  for (const d of params.openingDocs || []) {
    if (!d || !isOpeningDocApproved(d)) continue;
    for (const it of ((d as any)?.items || [])) {
      const pid = String(it?.productId || '');
      if (pid) documentedProductIds.add(pid);
    }
  }
  // طبقة المرتجع `ret-<id>` بتتحسب من طبقتها لما المرتجع نفسه مش متمرَّر للدالة (نداء قديم
  // مايمرّرش `returns`) — وإلا الوحدات الراجعة تتوه. لما المرتجع متمرَّر، مستنده هو الأصل.
  const providedReturnIds = new Set<string>();
  for (const r of params.returns || []) {
    const rid = String((r as any)?.id || '');
    if (rid) { providedReturnIds.add(rid); providedReturnIds.add(`ret-${rid}`); }
  }
  // مفاتيح المستندات المعروفة (استلام/أول مدة/فاتورة) — الطبقة اللي مفتاحها معروف متبقيه،
  // والطبقة اللي مفتاحها مش معروف (مرتجع بمعرّف مختلف، أو مصدر قديم) بتتحسب أصل عشان ما تتوهش.
  const knownDocKeys = new Set<string>();
  for (const r of params.receipts || []) if ((r as any)?.id) knownDocKeys.add(String((r as any).id));
  for (const d of params.openingDocs || []) if ((d as any)?.id) knownDocKeys.add(String((d as any).id));
  for (const inv of params.invoices || []) {
    if ((inv as any)?.id) knownDocKeys.add(String((inv as any).id));
    if ((inv as any)?.number) knownDocKeys.add(String((inv as any).number));
  }
  for (const l of layers) {
    const pid = String(l.productId);
    const layerReceiptId = String((l as any).receiptId || '');
    const isReturnLayer = layerReceiptId.startsWith('ret-');
    const returnDocProvided = isReturnLayer && providedReturnIds.has(layerReceiptId.slice(4));
    const knownDoc = knownDocKeys.has(layerReceiptId) || knownDocKeys.has(originDocKey(layerReceiptId)) || providedReturnIds.has(layerReceiptId);
    if (documentedProductIds.has(pid) && knownDoc) continue; // ليه مستند — المستند هو الأصل، والطبقة متبقيه
    const cost = toAmount(l.unitCost);
    const unknown = !costValueIsKnown(l, cost);
    events.push({ date: String(l.date || '').slice(0, 10), order: Number(l.seq ?? 0), kind: 'in', productId: pid, qty: toAmount(l.quantity), cost, unknown, layerId: String(l.id || '') });
  }
  // تدقيق مستقل (١٣ ديسمبر، 1.7.38): الاستلام اللي **طبقته اتستهلكت بالكامل** (اتشالت من جدول
  // الطبقات لما خلصت) كان بيختفي من الأصل خالص — فالبيع اللي استهلكه بيتخصم من الاستلام اللي بعده،
  // والتقييم يطلع أقل من الحقيقة لحد ما يوصل صفر. مقاس: استلامان 5@60 و5@70 ثم بيع 5 ⇒ الطبقات
  // على الرف 5×70 = 350 والتقييم بيرجع 0؛ وبيع 3 (أقدم طبقة فاضل منها) ⇒ 470 صح.
  // المستند نفسه أصل زي مستند أول المدة بالظبط: بيتضاف مرة واحدة لما ميكونش له طبقة.
  const receiptLayerKeys = new Set(layers.map((l) => `${String((l as any).receiptId || '')}|${String(l.productId || '')}`));
  for (const r of params.receipts || []) {
    if (!r || !r.id) continue;
    for (const it of ((r as any).items || [])) {
      const pid = String(it?.productId || '');
      const qty = toAmount(it?.quantity);
      if (!pid || !(qty > 0)) continue;
      // (١٤ ديسمبر) المستند هو الأصل دايماً للصنف اللي ليه مستند — الطبقة متبقيه مش أصله،
      // فما ينفعش الاستلام يتخطى لما يلاقي طبقة مطابقة ولا يتضاف جنبها.
      const cost = toAmount(it?.unitCost);
      const unknown = !costValueIsKnown(it, cost);
      const layerSeqs = layers.filter((l) => String((l as any).receiptId || '') === String((r as any).id) && String(l.productId || '') === pid && Number.isFinite(Number((l as any).seq))).map((l) => Number((l as any).seq));
      events.push({ date: String((r as any).date || '').slice(0, 10), order: layerSeqs.length ? Math.min(...layerSeqs) : 0, kind: 'in', productId: pid, qty, cost, unknown, tie: `${String((r as any).createdAt || '')}|${String((r as any).id || '')}` });
    }
  }
  // tip30-١١ (حكم المالك، 11 ديسمبر): مستند أول المدة اللي **مالوش طبقة** كان قيمته بتضيع في صمت
  // في التقييم المفلتر، والمعادلة كانت بتقفل على صفر وهي ناقصة. المستند بيدخل كأصل (كمية + تكلفة)
  // زي الاستلام بالظبط — مرة واحدة بس، وحدود الفترة هي اللي تحدد يقع في أول المدة ولا في الوارد.
  const layerKeys = new Set(layers.map((l) => `${originDocKey(l.receiptId)}|${String(l.productId || '')}`));
  for (const d of params.openingDocs || []) {
    if (!d || !d.id || !isOpeningDocApproved(d)) continue;
    for (const it of (d.items || [])) {
      const pid = String(it?.productId || '');
      if (!pid) continue;
      // نفس قاعدة الاستلام: مستند أول المدة أصل مرة واحدة، والطبقة متبقيه.
      const qty = toAmount(it?.quantity);
      if (!(qty > 0)) continue;
      const cost = toAmount(it?.unitCost);
      const unknown = !costValueIsKnown(it, cost);
      // (١٤ ديسمبر) أول المدة بتسبق أي استلام في نفس اليوم — هي أول رصيد في الخط الزمني.
      // ترتيبها بعد الاستلام كان بيخلّي الـFIFO ياخد من الاستلام الأول ويحسب الوحدة الرخيصة
      // متأخرة (مقاس: ورقة ديسمبر 1840 بدل 1940 و«أول المدة» 1500 بدل 1600).
      // AGP-069 (C-NEW-6 · R-131): مستند أول المدة مالوش حقل `date` — بيكتب `openingDate`.
      // القراية من `d.date` لوحدها كانت بترجّع تاريخاً فاضياً، فالمستند كان بيقع في كل الفترات
      // (تقييم آخر يناير كان بيشمّل أول مدة فبراير). نفس قاعدة السطر 1807.
      events.push({ date: String((d as any).openingDate || (d as any).date || '').slice(0, 10), order: -1, kind: 'in', productId: pid, qty, cost, unknown });
    }
  }
  // مرتجع المندوب: بضاعة خرجت من المخزون (راجعة للمورد) — بتتخصم من الأصل زي البيع.
  for (const rr of params.repReturns || []) {
    for (const it of ((rr as any)?.items || [])) {
      const pid = String(it?.productId || '');
      const qty = toAmount(it?.quantity);
      if (!pid || !(qty > 0)) continue;
      events.push({ date: String((rr as any).date || '').slice(0, 10), order: 0, kind: 'out', productId: pid, qty, cost: 0, unknown: false });
    }
  }
  for (const inv of params.invoices || []) {
    if (inv?.dataDamaged === true) continue;
    for (const it of (inv?.items || [])) {
      const pid = String(it?.productId || '');
      const qty = toAmount(it?.quantity);
      if (!pid || !(qty > 0)) continue;
      events.push({ date: String(inv.date || '').slice(0, 10), order: 0, kind: 'out', productId: pid, qty, cost: 0, unknown: false });
    }
  }
  // تدقيق مستقل (١.٧.٣٤): المرتجع اللي **مالوش طبقة مستعادة** (استعادة/استيراد قديم/جدول طبقات
  // ناقص) كان بيضيع من التقييم: الكمية على الرف والورقة ناقصة بقيمتها، والمعادلة بتفتح بفرق
  // مالوش سبب مسمّى. بيتضاف كأصل زي مستند أول المدة بالظبط — مرة واحدة بس، ومش بيتعدّ مرتين
  // لو الطبقة `ret-<id>` موجودة (البرنامج بيكتبها في مسار المرتجع العادي).
  const returnLayerKeys = new Set(layers.map((l) => `${String((l as any).receiptId || '')}|${String((l as any).productId || '')}`));
  for (const ret of liveReturns(params.returns)) {
    if (!ret || (ret as any).dataDamaged === true) continue;
    const retId = String((ret as any).id || '');
    for (const it of ((ret as any).items || [])) {
      const pid = String(it?.productId || '');
      const qty = toAmount(it?.quantity);
      if (!pid || !(qty > 0)) continue;
      // (١٤ ديسمبر) نفس قاعدة الاستلام: المرتجع أصل مرة واحدة من مستنده، والطبقة `ret-<id>`
      // متبقيه — ما تمنعش المستند ولا تتضاف جنبه.
      // M1/M2: بأجزاء مخصصة، الوارد أجزاء الطبقات الراجعة فقط (العجز بلا وارد)،
      // كل جزء بتكلفته وتاريخه الأصلي في ترتيب FIFO وإتاحته من تاريخ المرتجع.
      const allocParts = Array.isArray((it as any)?.returnCostParts) ? (it as any).returnCostParts : null;
      if (allocParts) {
        for (const part of allocParts) {
          if (!part || part.shortfall === true || !(toAmount(part.quantity) > 0)) continue;
          events.push({
            date: String((ret as any).date || '').slice(0, 10), order: 0, kind: 'in', productId: pid,
            qty: toAmount(part.quantity),
            cost: currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost),
            unknown: part.layerCostUnknown === true || (!((currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost)) > 0) && !isExplicitZeroCost(part, currentReceiptPartCost(params.receipts, part, pid) ?? toAmount(part.unitCost))),
            sortDate: String(part.date || '').slice(0, 10) || String((ret as any).date || '').slice(0, 10)
          });
        }
        continue;
      }
      const { cost, unknown } = restoreCostOf(it);
      const parts = Array.isArray((it as any)?.consumedLayers) ? (it as any).consumedLayers : [];
      const origDate = parts.map((x: any) => String(x?.date || '')).filter(Boolean).sort()[0] || '';
      events.push({ date: String((ret as any).date || '').slice(0, 10), order: 0, kind: 'in', productId: pid, qty, cost, unknown, sortDate: origDate || String((ret as any).date || '').slice(0, 10) });
    }
  }
  // نفس اليوم: الداخل قبل الخارج (استلام وبيع في نفس اليوم = البيع بياخد من الاستلام)
  // R-059/R-060: تسويات الجرد وارد/صادر بتاريخها في إعادة البناء.
  for (const adj of params.adjustments || []) {
    for (const it of ((adj as any)?.items || [])) {
      const pid = String(it?.productId || '');
      const delta = toAmount(it?.deltaQuantity);
      if (!pid || delta === 0) continue;
      const cost = toAmount(it?.unitCost);
      events.push({
        date: String((adj as any)?.date || '').slice(0, 10), order: -0.5,
        kind: delta > 0 ? 'in' : 'out', productId: pid, qty: Math.abs(delta),
        cost, unknown: !costValueIsKnown(it, cost)
      });
    }
  }
  events.sort((a, b) => (a.date || '').localeCompare(b.date || '')
    || (a.kind === b.kind ? a.order - b.order : (a.kind === 'in' ? -1 : 1))
    || (a.tie || '').localeCompare(b.tie || '')
    || (a.layerId || '').localeCompare(b.layerId || ''));

  const queues = new Map<string, Array<{ qty: number; cost: number; unknown: boolean; productId: string; sortDate: string; tie: string }>>();
  let reconstructedUnits = 0;
  let fifoCostOfSales = 0;
  for (const ev of events) {
    if (day && ev.date && (boundary === 'start' ? ev.date >= day : ev.date > day)) continue;
    const q = queues.get(ev.productId) || [];
    if (ev.kind === 'in') {
      q.push({ qty: ev.qty, cost: ev.cost, unknown: ev.unknown, productId: ev.productId, sortDate: ev.sortDate || ev.date, tie: ev.tie || '' });
      q.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.tie.localeCompare(b.tie)); // R-058
      reconstructedUnits += ev.qty;
    } else {
      let left = ev.qty;
      while (left > 0.000001 && q.length > 0) {
        const head = q[0];
        const take = Math.min(head.qty, left);
        head.qty -= take;
        left -= take;
        if (!head.unknown) fifoCostOfSales += take * head.cost;
        if (head.qty <= 0.000001) q.shift();
      }
      // بيع بلا رصيد كافٍ: مفيش وحدات تتخصم — الفرق بيظهر في المعادلة مش بيتخبى
    }
    queues.set(ev.productId, q);
  }

  let value = 0, unknownLayers = 0, counted = 0;
  const unknownLayerProductIds: string[] = [];
  for (const [, q] of queues) {
    for (const unit of q) {
      if (!(unit.qty > 0.000001)) continue;
      counted += 1;
      if (unit.unknown) {
        unknownLayers += 1;
        if (unit.productId && !unknownLayerProductIds.includes(unit.productId)) unknownLayerProductIds.push(unit.productId);
        continue;
      }
      value += unit.qty * unit.cost;
    }
  }
  const inScopeLayers = layers.filter((l) => inScope(String(l.date || '')));
  // كسر المراجع (١٤ ديسمبر): أي عملية **بتعيد ترقيم الطبقة** (تعديل فاتورة، مرتجع مندوب) بتخلّي
  // طبقة الاستلام تحمل رقم الفاتورة/المرتجع بدل رقم الاستلام — فمستند الاستلام مبقاش له طبقة
  // بيتطابق معاها، وبيتضاف تاني كأصل. مقاس: استلام ١٠×٦٠ + ١٠×٧٠ ← فاتورة ١٢ ← تعديل لـ١٠ ⇒
  // الرف ٦١٦٫٦٧ والتقييم ١٣١٦٫٦٧ (+٧٠٠)، وتقرير الفترة يقول آخر المخزون ١٣٣٠ بدل ٦٣٠.
  // القاعدة: **الطبقات هي الحقيقة** لما مجموع كميتها يساوي كمية الإعادة — إعادة البناء للاستلام
  // اللي طبقته اتشالت بالكامل بس (الكمية أقل)، مش لتسعير طبقة اتعاد ترقيمها.
  let layerQty = 0;
  let layerValue = 0;
  let layerUnknown = 0;
  for (const l of inScopeLayers) {
    const qty = Number(l.quantity) || 0;
    if (!(qty > 0.000001)) continue;
    const cost = toAmount(l.unitCost);
    if (!costValueIsKnown(l, cost)) { layerUnknown += 1; continue; }
    layerQty += qty;
    layerValue += qty * cost;
  }
  let replayQty = 0;
  for (const [, q] of queues) {
    for (const unit of q) if (unit.qty > 0.000001) replayQty += unit.qty;
  }
  // «الآن»: الطبقات هي الحقيقة — هي اللي على الرف بتكلفتها المخزَّنة (بما فيها طبقة اتعاد
  // ترقيمها/تسعيرها بتعديل فاتورة أو مرتجع مندوب). إعادة البناء من المستندات لازمة **للتاريخ**
  // (تقييم لحظة فاتت)، لأن الطبقة بتحمل المتبقي النهارده مش المتبقي وقتها.
  const localToday = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  // (١٤ ديسمبر) مفيش «الطبقات هي الحقيقة» في اللحظة الحالية: الطبقة كاش للمتبقي، وإعادة البناء
  // من المستندات هي اللي بتعرف تسدّد عجز قديم (استلام بتاريخ أقدم من فاتورة بيع من صفر) —
  // مقاس: صنف صفر ← بيع ١ ⇒ -1، ثم استلام ٦×١١٠ بتاريخ ١٢/١٢ ⇒ الطبقات ٦ (٦٦٠) والصح ٥ (٥٥٠).
  void layerValue; void layerUnknown; void replayQty; void localToday;
  return {
    value: roundMoney(value),
    unknownLayers,
    layers: inScopeLayers.length,
    unknownLayerProductIds,
    addedBackSales: 0,
    addedBackInvoices: 0,
    reconstructedUnits: roundMoney(reconstructedUnits),
    fifoCostOfSales: roundMoney(fifoCostOfSales)
  };
}

/**
 * tip30-٦: أساس الورقة على فترة — أول المدة وآخر المخزون على حدودها. دالة واحدة بيستخدمها
 * الورق والتست، عشان الرقم اللي بيتقاس هو الرقم اللي بيطبع مش نسخة تانية منه.
 */
export function getPeriodValuationBasis(params: {
  layers?: any[];
  invoices?: any[];
  products?: Product[];
  receipts?: any[];
  openingDocs?: any[];
  returns?: any[];
  repReturns?: any[];
  adjustments?: any[];
  fromDate?: string;
  toDate?: string;
}): {
  rebuilt: boolean;
  // `opening`/`closing` هما نفسهما اللي `getInventoryValuationAsOf` بترجّعه — فالنوع هو نوعها،
  // مش مجموعة فرعية مكتوبة بإيد بتنقص حقول (`fifoCostOfSales`, `reconstructedUnits`) الشاشة بتقراها.
  opening: ReturnType<typeof getInventoryValuationAsOf> | null;
  closing: ReturnType<typeof getInventoryValuationAsOf> | null;
} {
  const from = String(params.fromDate || '').trim();
  const to = String(params.toDate || '').trim();
  if (!from && !to) return { rebuilt: false, opening: null, closing: null };
  const base = {
    layers: params.layers, invoices: params.invoices, products: params.products,
    receipts: (params as any).receipts, openingDocs: (params as any).openingDocs,
    returns: (params as any).returns, repReturns: (params as any).repReturns, adjustments: (params as any).adjustments
  };
  const opening = from ? getInventoryValuationAsOf({ ...base, date: from, boundary: 'start' }) : null;
  const closing = to ? getInventoryValuationAsOf({ ...base, date: to, boundary: 'end' }) : null;
  return { rebuilt: true, opening, closing };
}

/**
 * tip30-١١: قيمة مستندات أول المدة **داخل الفترة** — المستند اللي تاريخه جوه الفترة مش أول مدة،
 * ده وارد الفترة. بيدخل في طرف المشتريات مرة واحدة، وإلا المعادلة بتبقى ناقصة بمقداره وهي مقفولة.
 */
export function getOpeningDocsValueInPeriod(
  docs: any[] | undefined,
  fromDate?: string,
  toDate?: string
): { value: number; docs: number; names: string[] } {
  const from = String(fromDate || '').trim();
  const to = String(toDate || '').trim();
  if (!from && !to) return { value: 0, docs: 0, names: [] };
  let value = 0, count = 0;
  const names: string[] = [];
  for (const d of docs || []) {
    if (!d || !isOpeningDocApproved(d)) continue;
    // AGP-069: نفس الحقل — `openingDate` هو تاريخ المستند، و`date` مش موجود عليه.
    const day = String((d as any).openingDate || (d as any).date || '').slice(0, 10);
    if (!day) continue;
    if (from && day < from) continue;
    if (to && day > to) continue;
    count += 1;
    const label = String(d.number || d.id || '').trim();
    if (label) names.push(label);
    for (const it of (d.items || [])) {
      const qty = toAmount(it?.quantity);
      if (!(qty > 0)) continue;
      if (!isKnownUnitCost(it?.unitCost, it?.costUnknown, it)) continue;
      value += qty * toAmount(it.unitCost);
    }
  }
  return { value: roundMoney(value), docs: count, names };
}

/** PC-111: حالة رصيد الصنف في تقرير المخزون. السالب حالة تالتة، مش «منخفض». */
/**
 * PC-111 (قرار ١٤ ديسمبر): أعمدة ورقة المخزون في مكان واحد. كانت ٧ أعمدة مبنية داخل الشاشة —
 * رصيد ورقم وسعر بلا طبقات ولا قيمة، فالمحل يقرا «١٠ وحدات» ومش عارف منها كام بلا تكلفة معروفة.
 * الأعمدة الزيادة بتتحسب من الطبقات نفسها (نفس مصدر التقييم).
 */
export function buildStockReportRows(products: any[] = [], layers: any[] = []): { headers: string[]; rows: any[][] } {
  const today = todayLocalDate();
  const totals = new Map<string, { qty: number; value: number; unknownQty: number; futureQty: number; futureValue: number }>();
  for (const l of layers || []) {
    const pid = String((l && l.productId) || '');
    if (!pid) continue;
    const cur = totals.get(pid) || { qty: 0, value: 0, unknownQty: 0, futureQty: 0, futureValue: 0 };
    const qty = toAmount(l && l.quantity);
    const d = String((l && (l.availableFrom || l.date)) || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > today) {
      // R-132: المستقبلية مستبعدة من القيمة ومسمّاة بكمية وقيمة.
      cur.futureQty += qty;
      if (isKnownUnitCost(l && l.unitCost, l && l.costUnknown, l)) cur.futureValue += qty * toAmount(l.unitCost);
      totals.set(pid, cur);
      continue;
    }
    cur.qty += qty;
    if (isKnownUnitCost(l && l.unitCost, l && l.costUnknown, l)) cur.value += qty * toAmount(l.unitCost);
    else cur.unknownQty += qty;
    totals.set(pid, cur);
  }
  const headers = ['الصنف', 'التجاري', 'المخزون', 'الحد الأدنى', 'شراء', 'بيع', 'الحالة', 'كمية الطبقات', 'قيمة الطبقات', 'كمية بلا تكلفة معروفة', 'طبقات مستقبلية مستبعدة', 'قيمة المستقبلية المستبعدة'];
  const rows = (products || []).map((p: any) => {
    const t = totals.get(String(p.id)) || { qty: 0, value: 0, unknownQty: 0, futureQty: 0, futureValue: 0 };
    // R-102: فائض الرصيد عن الطبقات بلا تكلفة حتى لو وُجدت طبقات جزئية.
    const excess = Math.max(0, toAmount(p.currentStock) - t.qty);
    const unknownQty = roundMoney(t.unknownQty + excess);
    return [
      p.name, p.tradeName, p.currentStock, p.minStock,
      p.purchasePrice == null ? 'غير معروف' : p.purchasePrice,
      p.salePrice == null ? 'غير معروف' : p.salePrice,
      stockStateLabel(p.currentStock, p.minStock),
      roundMoney(t.qty),
      roundMoney(t.value),
      unknownQty,
      roundMoney(t.futureQty),
      roundMoney(t.futureValue)
    ];
  });
  return { headers, rows };
}

export function stockStateLabel(currentStock: number, minStock: number): 'سالب' | 'منخفض' | 'طبيعي' {
  const stock = Number(currentStock) || 0;
  const min = Number(minStock) || 0;
  if (stock < 0) return 'سالب';
  if (stock <= min) return 'منخفض';
  return 'طبيعي';
}

export function getInventoryValuation(layers: any[], products?: any[]): {
  value: number;
  unknownLayers: number;
  layers: number;
  /** أصناف الطبقات المستبعدة — عشان الورقة تسمّيها بأسمائها لا بعددها وحده */
  unknownLayerProductIds: string[];
  /** AGP-070: طبقات بتاريخ مستقبلي اتستبعدت من تقييم النهارده — بتتسمّى مش بتختفي. */
  futureDatedLayers?: number;
  futureDatedValue?: number;
  futureDatedQuantity?: number;
  futureDatedProductIds?: string[];
  /** أسماء الأصناف اللي ليها طبقة مستقبلية مستبعدة (لو الأصناف اتبعتت) — الورق بيسمّي مش برقم */
  futureDatedProductNames?: string[];
} {
  let value = 0, unknownLayers = 0;
  const unknownLayerProductIds: string[] = [];
  // ١٥ ديسمبر (مقاس البوّاب على الهاتف): طبقة بتاريخ مستقبلي كانت بتتحسب في تقييم النهارده —
  // مخزون وتكلفة مش في المحل. التقييم بيقيس النهارده، فالمستقبلية بتظهر أول ما تاريخها يجي.
  // `todayLocalDate` محلي مش UTC (التاريخ بـUTC بيقرا بكرة قبل منتصف الليل المحلي).
  const today = todayLocalDate();
  const layerDay = (l: any) => String(l?.availableFrom || l?.date || '').trim().slice(0, 10);
  const liveLayers = (layers || []).filter((l: any) => {
    const d = layerDay(l);
    return !/^\d{4}-\d{2}-\d{2}$/.test(d) || d <= today;
  });
  // AGP-070 (مقاس المشرف ١١:٢٢): الطبقة المستقبلية كانت بتتشال **بصامت** — لا عدّاد ولا اسم،
  // بينما الطبقة المجهولة بتتسمّى. المستبعد بيتعدّ ويُسمّى زي أي استبعاد تاني في البرنامج.
  const futureDated = (layers || []).filter((l: any) => {
    const d = layerDay(l);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && d > today;
  });
  for (const l of liveLayers) {
    // tip25 (حكم المالك): طبقة بلا تكلفة مقروءة أكبر من صفر مجهولة — الصفر ليس تكلفة معروفة.
    // نفس تعريف سطر أول المدة نفسه (isKnownUnitCost) — سطحان برقمين متفقين بالسكر مش برقمين
    // اتحسبوا مرتين.
    if (!isKnownUnitCost(l?.unitCost, l?.costUnknown, l)) {
      unknownLayers += 1;
      const pid = String(l?.productId || '');
      if (pid && !unknownLayerProductIds.includes(pid)) unknownLayerProductIds.push(pid);
      continue;
    }
    value += toAmount(l.quantity) * toAmount(l.unitCost);
  }
  // PC-111 (قرار ١٤ ديسمبر): صنف عليه كمية في الرف **وصفر طبقات** كان بيختفي من التقييم بلا
  // تسمية (value صفر و`unknownLayerProductIds` فاضية) — الوحدات موجودة ومحدش عارف قيمتها.
  // القاعدة: كمية بلا طبقة تُعدّ **مجهولة** وتتسمّى بصنفها، زي الطبقة المجهولة بالظبط.
  for (const p of products || []) {
    const pid = String((p as any)?.id || '');
    if (!pid) continue;
    const stock = Number((p as any)?.currentStock) || 0;
    if (!(stock > 0)) continue;
    // R-102/R-132: رصيد أكبر من طبقاته الحالية = جزء بلا تكلفة، حتى مع طبقات جزئية/مستقبلية.
    const layerQty = liveLayers.filter((l: any) => String(l?.productId || '') === pid)
      .reduce((sum: number, l: any) => sum + toAmount(l?.quantity), 0);
    if (layerQty >= stock - 0.000001) continue;
    unknownLayers += 1;
    if (!unknownLayerProductIds.includes(pid)) unknownLayerProductIds.push(pid);
  }
  // AGP-070: الطبقات المستقبلية المستبعدة بتتسمّى بالعدد والقيمة، مش بتختفي.
  return {
    value, unknownLayers, layers: (layers || []).length, unknownLayerProductIds,
    futureDatedLayers: futureDated.length,
    futureDatedValue: Math.round(futureDated.reduce((x: number, l: any) => x + toAmount(l.quantity) * toAmount(l.unitCost), 0) * 100) / 100,
    futureDatedQuantity: roundMoney(futureDated.reduce((x: number, l: any) => x + toAmount(l.quantity), 0)),
    futureDatedProductIds: Array.from(new Set(futureDated.map((l: any) => String(l?.productId || '')).filter(Boolean))),
    futureDatedProductNames: Array.from(new Set(futureDated.map((l: any) => {
      const pid = String(l?.productId || '');
      const prod = (products || []).find((x: any) => String((x as any)?.id || '') === pid) as any;
      return String(prod?.name || '');
    }).filter(Boolean)))
  };
}

/**
 * متوسط ٢٨ (R4): إسناد طبقة مجهولة — منطق نقي يقرأ منه المتجر والحارس.
 * أول إسناد (بلا صنف معروف) يدخل الكمية رصيد الصنف؛ تصحيح تكلفة طبقة
 * صنفها معروف لا يحرّك الرصيد؛ طبقة صنفها معروف لا تُنقل لصنف آخر؛
 * صفر بلا تأكيد هدية مرفوض؛ إعادة الإسناد بعد التقييم مرفوضة (ضغط مكرر).
 */
export function assignUnknownLayerInData(
  data: any, layerId: string, productId: string, unitCost: number, zeroConfirmed = false
): { ok: true; nextData: any; details: string; value: number } | { ok: false; error: string } {
  const layer = (data?.inventoryLayers || []).find((l: any) => String(l.id) === String(layerId));
  if (!layer) return { ok: false, error: 'الطبقة دي مش موجودة — حدّث الشاشة وراجع الطبقات المجهولة.' };
  const target = (data?.products || []).find((p: any) => String(p.id) === String(productId));
  if (!target) return { ok: false, error: 'اختار صنفًا موجودًا لإسناد الطبقة إليه.' };
  const qty = Number(layer.quantity) || 0;
  if (!(qty > 0)) return { ok: false, error: 'كمية الطبقة صفر أو غير صالحة — لا إسناد بلا كمية.' };
  const cost = Number(unitCost);
  if (!Number.isFinite(cost) || cost < 0) return { ok: false, error: 'أدخل تكلفة وحدة صحيحة للطبقة (صفر فقط لو هدية مؤكدة).' };
  if (cost === 0 && !zeroConfirmed) return { ok: false, error: 'التكلفة صفر — أكّد إنها هدية/بلا تكلفة قبل الحفظ.' };
  const knownProduct = (data?.products || []).some((p: any) => String(p.id) === String(layer.productId || ''));
  if (knownProduct && String(layer.productId) !== String(productId)) {
    return { ok: false, error: 'الطبقة دي صنفها معروف أصلًا — لا تُنقل لصنف آخر من شاشة الإسناد.' };
  }
  if (knownProduct && layer.costUnknown !== true) {
    return { ok: false, error: 'الطبقة دي مسندة ومقيّمة أصلًا — لا شيء يُصلح.' };
  }
  const firstAssign = !knownProduct;
  const maxSeq = (data?.inventoryLayers || [])
    .filter((l: any) => String(l.productId || '') === String(productId) && typeof l.seq === 'number' && Number.isFinite(l.seq))
    .reduce((m: number, l: any) => Math.max(m, Math.floor(l.seq)), 0);
  const inventoryLayers = (data?.inventoryLayers || []).map((l: any) => {
    if (String(l.id) !== String(layerId)) return l;
    const { costUnknown: _cu, ...rest } = l;
    return {
      ...rest,
      productId: String(productId),
      unitCost: cost,
      ...(cost === 0 ? { costKnownZero: true, costUnknown: false } : {}),
      ...(firstAssign ? { seq: maxSeq + 1 } : {})
    };
  });
  const products = firstAssign
    ? (data?.products || []).map((p: any) => String(p.id) === String(productId)
      ? { ...p, currentStock: Math.round(((Number(p.currentStock) || 0) + qty) * 10000) / 10000 }
      : p)
    : data.products;
  const value = Math.round(qty * cost * 100) / 100;
  return {
    ok: true,
    nextData: { ...data, products, inventoryLayers },
    value,
    details: `إسناد طبقة مخزون مجهولة إلى «${target.name}»: ${qty} وحدة × ${cost} = ${value}${firstAssign ? ' — الكمية دخلت رصيد الصنف' : ' — تصحيح تكلفة بلا تغيير رصيد'}`
  };
}
