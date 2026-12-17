/**
 * إلغاء مرتجع بحركة تصحيح — قرار المالك (١٣ ديسمبر، الخيار ٢): المرتجع **ما بيتمسحش أبداً**.
 * بيفضل ظاهر موسوم «ملغي» مع حركة تصحيح مسمّاة تصلّح رصيد العميل والمخزون.
 *
 * ليه مش حذف: المرتجع الغلط اللي البضاعة بتاعته اتباعت تاني كان بيقف قدام الحذف، فيفضل على رصيد
 * العميل بلا علاج. والإلغاء لازم يبقى متاح دايماً — حتى لو البضاعة اتباعت — لأن سجل بيتقال
 * فيه «مرتجع اترجع» وهو مش حاصل أسوأ من تصحيح مسمّى.
 *
 * الوسم بيتكتب في `notes` لأن ده العمود الوحيد الحر في جدول المرتجعات، وبيعيش عبر الحفظ والتحميل
 * (`db.cjs` بيقرا `notes` ويرجّعه). مفيش عمود جديد ومفيش هجرة قاعدة — القاعدة ومخططها خارج نطاق
 * تعديلي، وأي لمس لـ`db.cjs` بيخلّي ملف السلامة يقول «متلاعب به» ويقفل الحفظ كله.
 */

const MARKER = '[ملغي';

export interface ReturnCancellation {
  cancelled: true;
  /** التاريخ كما اتكتب في الوسم (نص حر) */
  at: string;
  /** السبب كما كتبه المستخدم */
  reason: string;
}

/** نص الملاحظات بعد الإلغاء: الأصل زي ما هو + وسم واحد مسمّى. */
export function cancellationNotes(originalNotes: string, reason: string, at: string): string {
  const base = String(originalNotes || '').trim();
  const tail = `${MARKER} ${at}] ${String(reason || '').trim()}`.trim();
  return base ? `${base}\n${tail}` : tail;
}

/**
 * قرار ١٤ ديسمبر: الحالة من **عمود صريح** (`cancelled`)، مش من نص الملاحظات.
 * أي كلمة يكتبها الموظف في خانة الملاحظات ما بقتش تغيّر رصيد عميل ولا تقييم مخزون.
 */
export function isCancelledReturn(ret: { notes?: unknown } | any | null | undefined): boolean {
  return !!(ret && (ret as any).cancelled === true);
}

/** تفاصيل الإلغاء للعرض — تاريخ وسبب. بترجع null لو المرتجع مش ملغي. */
export function returnCancellation(ret: { notes?: unknown } | null | undefined): ReturnCancellation | null {
  // ١٥ ديسمبر (مقاس المشرف): الأعمدة هي مصدر الحقيقة للعرض. النص الخام بيتحفظ كأثر تدقيق،
  // لكن بعد إعادة التحميل السبب والتاريخ لازم ييجوا من `cancelReason`/`cancelledAt` — وإلا
  // وسَم الإلغاء يفضل فاضي على الشاشة لو النص اتنضّف أو اتغيّر.
  const fieldAt = String((ret && (ret as any).cancelledAt) || '').trim();
  const fieldReason = String((ret && (ret as any).cancelReason) || '').trim();
  if (fieldAt || fieldReason) return { cancelled: true, at: fieldAt, reason: fieldReason };
  const notes = String((ret && (ret as any).notes) || '');
  const at = notes.indexOf(MARKER);
  if (at < 0) return null;
  const close = notes.indexOf(']', at);
  const head = close > at ? notes.slice(at + MARKER.length, close).trim() : '';
  // ١٥ ديسمبر: وسم الكاش المحتجز نصُّه مش سبب إلغاء — بيتشال من الليبل، والمبلغ بيتعرض من
  // `cashKeptOf` (عمود `cashNotReturned`). كان بيطلع: «ملغي 13/12/2026 — [كاش لم يُرَد: 40.00]».
  // ١٥ ديسمبر (مقاس المشرف): السبب هو **باقي سطر الوسم بس**. قبل كده كان بياخد كل اللي بعد
  // القوس لآخر النص، فالليبل كان بيلتخم مع سطور المستخدم وأي وسم تاني بعده:
  // «ملغي 13/12/2026 — السبب [ملغي بلا تاريخ] كلام المستخدم …». الوقوف عند آخر السطر هو الصح.
  const reason = (close > at ? notes.slice(close + 1).split('\n')[0] : '')
    .replace(/\[كاش لم يُرَد:[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { cancelled: true, at: head, reason };
}

/**
 * قرار المشرف (١٥ ديسمبر): **المخزَّن يفضل حرفي، والعرض هو اللي ينضّف.**
 *
 * البرنامج بيكتب سطور وسوم في `notes` (وسم الإلغاء ووسم الكاش). النص ده أثر تدقيق، فما ينفعش
 * يتغيّر بصمت — لكن ما ينفعش كمان يظهر للمحل جوه خانة الملاحظات.
 *
 * التنضيف **بالنمط اللي البرنامج بيكتبه بالحرف**، مش أي حاجة بين قوسين:
 *  - `[ملغي <تاريخ>] <سبب>` — لازم يكون جوّه القوس تاريخ (`cancellationNotes`).
 *  - `[كاش لم يُرَد: <رقم>]` — لازم يكون جوّه القوس رقم (`cashKeptMarker`).
 * أي سطر تاني — حتى لو المستخدم كتبه بنفس شكل الأقواس — بيفضل زي ما هو.
 */
const CANCELLED_LINE = /^\[ملغي\s+\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}\]/;
const CASH_KEPT_LINE = /^\[كاش لم يُرَد:\s*-?[\d.,]+\]$/;

/** نص الملاحظات اللي يتعرض للمحل: نفس النص المخزَّن بدون سطور الوسوم اللي البرنامج بيكتبها. */
export function visibleNotes(ret: { notes?: unknown } | null | undefined): string {
  const raw = String((ret && (ret as any).notes) || '');
  if (!raw) return '';
  const kept = raw
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t) return true;
      if (CANCELLED_LINE.test(t)) return false;
      if (CASH_KEPT_LINE.test(t)) return false;
      return true;
    })
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return kept;
}

/** سطر العرض: «ملغي 13/12/2026 — السبب» */
export function cancellationLabel(ret: { notes?: unknown } | null | undefined): string {
  const info = returnCancellation(ret);
  if (!info) return '';
  return info.reason ? `ملغي ${info.at} — ${info.reason}` : `ملغي ${info.at}`;
}

/**
 * المرتجعات السارية فقط — اللي بتتحسب في رصيد العميل وتقييم المخزون وتقارير المرتجعات.
 * المرتجع الملغي بيفضل في السجل للعرض والتدقيق، وبس.
 */
export function liveReturns<T>(returns: T[] | null | undefined): T[] {
  return (returns || []).filter((r) => !isCancelledReturn(r as any));
}

/**
 * بند ٣ (قرار المالك ١٤ ديسمبر): إلغاء مرتجع مدفوع كاش.
 *
 * الكاش اللي خرج للعميل وقت المرتجع ما بيتمسحش صامتاً: لو العميل ما رجّعش المبلغ، بيفضل **مديونية
 * عليه**. العلامة بتتكتب في نفس `notes` جنب وسم الإلغاء، وقارئ واحد (`getCustomerBalance` والكشف)
 * بيضيف المبلغ ده للمرتجع الملغي اللي عليه العلامة.
 */
const CASH_KEPT = '[كاش لم يُرَد:';

export function cashKeptMarker(amount: number): string {
  return `${CASH_KEPT} ${Number(amount).toFixed(2)}]`;
}

/** المبلغ النقدي اللي فضل مع العميل بعد إلغاء المرتجع (صفر لو رجّعه أو مفيش مسترد). */
/**
 * PC-050 (قرار المالك ١٥ ديسمبر): تاريخ سطر «الكاش المحتجز» في كشف الحساب.
 *
 * العيب المقيس: السطر كان بيتأرخ بتاريخ **المرتجع** لا تاريخ **الإلغاء**. مرتجع يناير اتلغى في
 * فبراير بكاش ١٠٠ غير مردود كان بيظهر في يناير — الشهر الغلط، ورصيد يناير يطلع ناقص ١٠٠
 * وفبراير ما بيوضّحش حاجة. التاريخ بيتاخد من عمود الإلغاء (`cancelledAt`)، وبيرجع لتاريخ
 * المرتجع لو العمود فاضي (مرتجع قديم قبل ما العمود يتولد).
 */
export function cashKeptRowDate(ret: any): string {
  const at = String((ret && (ret as any).cancelledAt) || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(at)) return at.slice(0, 10);
  return String((ret && (ret as any).date) || '');
}

export function cashKeptOf(ret: { cashNotReturned?: unknown } | any | null | undefined): number {
  if (!ret) return 0;
  const value = Number((ret as any).cashNotReturned);
  if (!Number.isFinite(value) || value <= 0) return 0;
  // وسم مكتوب بالبرنامج ومطابق للعمود بالحرف = أثر تدقيق موثوق: الكاش المحتجز
  // قد يتجاوز قيمة المرتجع الحالية (المسترد الأصلي كان أكبر قبل التعديل) — AGP-055.
  const marker = String((ret as any).notes || '').match(/\[كاش لم يُرَد:\s*(-?[\d.,]+)\]/);
  if (marker && Math.abs(Number(marker[1].replace(/,/g, '')) - value) < 0.005) {
    return Math.round(value * 100) / 100;
  }
  const refundRaw = (ret as any).refundAmount;
  const refund = refundRaw == null || refundRaw === '' ? null : Number(refundRaw);
  const totalRaw = (ret as any).total;
  const total = totalRaw == null || totalRaw === '' ? null : Number(totalRaw);
  const cancelled = isCancelledReturn(ret);
  if (cancelled) {
    // سقف الملغي بلا وسم مطابق: max(قيمة المستند، المسترد) — وسم/عمود مزوَّر محصور.
    const cap = Math.max(total !== null && Number.isFinite(total) ? total : 0, refund !== null && Number.isFinite(refund) ? refund : 0);
    if (cap > 0) return Math.round(Math.min(value, cap) * 100) / 100;
    if (total !== null || refund !== null) return 0;
    return Math.round(value * 100) / 100;
  }
  if (total !== null && Number.isFinite(total) && total > 0) {
    const cap = Math.max(0, total - Math.max(0, refund || 0));
    return Math.round(Math.min(value, cap) * 100) / 100;
  }
  if (refund !== null && Number.isFinite(refund)) {
    return Math.round(Math.min(value, Math.max(0, refund)) * 100) / 100;
  }
  // عمود وحده بلا قيمة/مسترد (بيانات قديمة): العمود هو الحقيقة.
  return Math.round(value * 100) / 100;
}

/** R-012: هل تحمل الملاحظات وسم إلغاء/كاش مكتوبًا يدويًا؟ يُرفض عند الكتابة. */
export function hasForgedReturnMarker(notes: unknown): boolean {
  const text = String(notes || '');
  return text.includes('[ملغي') || text.includes('[كاش لم يُرَد');
}

/** إجمالي الكاش اللي فضل مع عميل بعد إلغاء مرتجعاته. */
export function cashKeptByCustomer(returns: any[] | null | undefined, customerId: string): number {
  return (returns || [])
    .filter((r) => String(r && r.customerId || '') === String(customerId))
    .reduce((sum, r) => sum + cashKeptOf(r), 0);
}
