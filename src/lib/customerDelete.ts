/**
 * م11 (شرط الرابعة ١) — حذف العميل: الرسالة بتسمّي **العدد**، زي حذف الصنف.
 *
 * كان: «لا يمكن حذف هذا العميل لوجود فواتير أو تحصيلات أو مرتجعات مرتبطة به» — النوع بلا عدد.
 * بقى: «لا يمكن حذف هذا العميل: مستخدم في ١ فاتورة و٢ تحصيل» — العدد من نفس المصفوفات اللي
 * الحارس بيقراها، والكلام هنا في مكان واحد (الشاشة بتعرضه، والقاعدة عندها حارسها المستقل).
 *
 * وقاعدة المالك: **الصفر مش «غير معروف»**. الصفر يتقال صريح («مش مستخدم في أي حاجة»)،
 * والجدول اللي مش محمّل يتقال عنه «مش قادر أعدّ» — مايتقالش عنه صفر.
 *
 * ملاحظة: البرنامج مافيهوش «عرض سعر» (ولا جدول ولا شاشة)، فمفيش عدد بيتعدّ له.
 */

export interface CustomerUsageCounts {
  /** عدد صحيح، أو `null` لما الجدول مش محمّل — «مش معروف» مش صفر */
  invoices: number | null;
  returns: number | null;
  collections: number | null;
  customerSettlements: number | null;
}

type UsageSource = {
  invoices?: unknown;
  returns?: unknown;
  collections?: unknown;
  customerSettlements?: unknown;
};

const countLinked = (rows: unknown, customerId: string): number | null => {
  if (!Array.isArray(rows)) return null;
  return rows.filter((r: any) => r && String(r.customerId) === String(customerId)).length;
};

export function customerUsageCounts(data: UsageSource, customerId: string): CustomerUsageCounts {
  return {
    invoices: countLinked(data.invoices, customerId),
    returns: countLinked(data.returns, customerId),
    collections: countLinked(data.collections, customerId),
    customerSettlements: countLinked(data.customerSettlements, customerId)
  };
}

// البند 43: منشئ واحد على مستوى الوحدة
const AR_INT_FMT = new Intl.NumberFormat('ar-EG');
const nf = (n: number) => AR_INT_FMT.format(n);
const word = (n: number, one: string, few: string, many: string) =>
  (n === 1 ? one : n === 2 ? one : (n % 100 >= 3 && n % 100 <= 10) ? few : many);

const LABELS: Array<{ key: keyof CustomerUsageCounts; one: string; few: string; many: string; plural: string }> = [
  { key: 'invoices', one: 'فاتورة', few: 'فواتير', many: 'فاتورة', plural: 'الفواتير' },
  { key: 'returns', one: 'مرتجع', few: 'مرتجعات', many: 'مرتجع', plural: 'المرتجعات' },
  { key: 'collections', one: 'تحصيل', few: 'تحصيلات', many: 'تحصيل', plural: 'التحصيلات' },
  { key: 'customerSettlements', one: 'تسوية عميل', few: 'تسويات عميل', many: 'تسوية عميل', plural: 'تسويات العملاء' }
];

const USED_TAIL = '\nلإخفائه من القوائم النشطة مع الاحتفاظ بسجله الكامل، عدّل حالته إلى "غير نشط" من زر التعديل.';

/** `null` يعني: العميل مش مستخدم في أي حاجة — الحذف بيسأل ويتنفّذ. */
export function customerRefusalMessage(counts: CustomerUsageCounts): string | null {
  const used: string[] = [];
  const unknown: string[] = [];
  for (const l of LABELS) {
    const n = counts[l.key];
    if (n === null) unknown.push(l.plural);
    else if (n > 0) used.push(`${nf(n)} ${word(n, l.one, l.few, l.many)}`);
  }
  if (used.length === 0 && unknown.length === 0) return null;

  const head = used.length
    ? `لا يمكن حذف هذا العميل: مستخدم في ${used.join(' و')}`
    : 'لا يمكن حذف هذا العميل';
  const unknownPart = unknown.length
    ? ` — ومش قادر أعدّ ${unknown.join(' و')} (الجدول مش محمّل)، والحذف بلا عدّ مش أمان.`
    : ` — حذفه يقطع كشف حسابه لاحقاً.`;
  return head + unknownPart + USED_TAIL;
}

/** سؤال التأكيد: بيقول الصفر صريح، ما يسكتش عنه. */
export function customerDeleteConfirmMessage(counts: CustomerUsageCounts): string {
  const unknown = LABELS.filter(l => counts[l.key] === null).map(l => l.plural);
  if (unknown.length) {
    return `مش قادر أتأكد إن العميل مش مستخدم — ${unknown.join(' و')} مش محمّلة. أعد تحميل الشاشة قبل الحذف.`;
  }
  return 'هذا العميل مش مستخدم في أي فاتورة ولا مرتجع ولا تحصيل ولا تسوية — هل أنت متأكد من حذفه؟';
}
