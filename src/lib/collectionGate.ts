/**
 * بوابة حفظ التحصيل: مبلغ أكبر من المستحق على العميل بيتقال صراحةً قبل الحفظ.
 *
 * ١٢ ديسمبر (قارئ B): الفاليديشن كان بيقف عند غموض السعر وقراءة المبلغ ووجود العميل والمبلغ > 0 —
 * مفيش مقارنة بالرصيد المستحق. مقاس: عميل رصيده ٥٥٫٠٠ لصالحه، اتسجل تحصيل ١٬٠٠٠٫٠٠ ⇒ اتحفظ
 * فوراً، وشاشة العملاء بقت «١٬٠٥٥٫٠٠ له»، وكشف الحساب طلع غلط. دفعة مقدمة مشعة، بس بتتقال.
 */
import { formatMoney } from './utils';

export type CollectionGate = { kind: 'alert'; message: string } | { kind: 'confirm'; message: string } | null;

/**
 * @param amount المبلغ المقروء (جنيه)
 * @param due المستحق على العميل (جنيه، موجب = مدين). صفر أو سالب = مفيش مستحق.
 */
export function collectionOverpayGate(amount: number, due: number, currency: string): CollectionGate {
  const a = Number(amount);
  const d = Number(due);
  if (!Number.isFinite(a) || a <= 0) return null;
  if (!Number.isFinite(d)) return null;
  if (d <= 0) {
    return {
      kind: 'confirm',
      message: `العميل مالوش مستحق (${d < 0 ? `رصيده ${formatMoney(-d, currency)} لصالحه` : 'رصيده صفر'}). `
        + `تحصيل ${formatMoney(a, currency)} هيزوّد رصيده الدائن. هل هذا دفعة مقدمة؟`
    };
  }
  if (a > d + 0.004) {
    return {
      kind: 'confirm',
      message: `المبلغ ${formatMoney(a, currency)} أكبر من المستحق ${formatMoney(d, currency)}. `
        + `الفرق ${formatMoney(a - d, currency)} هيبقى دفعة مقدمة. هل تريد الاستمرار؟`
    };
  }
  return null;
}
