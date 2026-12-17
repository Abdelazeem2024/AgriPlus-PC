/**
 * PC-047 (قرار المالك ١٥ ديسمبر): تاريخ الدفع، مش تاريخ الفاتورة.
 *
 * الجزء الأول من العيب اتصلح قبل كده: التحصيل اللي بيتسجل مع الفاتورة بقى بتاريخ **اليوم**
 * بدل تاريخ الفاتورة. الوجه اللي كان باقي: **مفيش خانة تاريخ دفع في أي شاشة**، فدفعة حصلت
 * أمس أو الشهر اللي فات بتتسجل بتاريخ النهارده، وتقرير الفترة بيحط الفلوس في شهر غير شهرها.
 *
 * القاعدة هنا واحدة للشاشتين والستور: نص التاريخ بيتقرأ مرة واحدة، والافتراضي «اليوم»،
 * والمستقبل مرفوض (فلوس ما دخلتش ما ينفعش تتسجل)، والغياب مش خطأ — يعني اليوم.
 */
import { todayLocalDate } from './utils';

export type PaymentDateRead =
  | { ok: true; value: string; assumed: boolean }
  | { ok: false; message: string };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** تاريخ حقيقي (مش 2026-02-31) — نفس فحص `documentDateCheck` لكن مستقل عن سياق المستندات. */
export function readPaymentDate(raw: unknown, today: string = todayLocalDate()): PaymentDateRead {
  const text = String(raw ?? '').trim();
  if (text === '') return { ok: true, value: today, assumed: true };
  const m = ISO_DATE.exec(text);
  if (!m) {
    return { ok: false, message: `تاريخ الدفع «${text}» مش تاريخ صالح — اكتبه بالشكل 2026-12-15.` };
  }
  const [, y, mo, d] = m;
  const dt = new Date(Number(y), Number(mo) - 1, Number(d));
  if (dt.getFullYear() !== Number(y) || dt.getMonth() !== Number(mo) - 1 || dt.getDate() !== Number(d)) {
    return { ok: false, message: `تاريخ الدفع «${text}» مش تاريخ موجود في التقويم.` };
  }
  if (text > today) {
    return { ok: false, message: `تاريخ الدفع (${text}) بعد النهارده (${today}) — الفلوس اللي ما دخلتش ما ينفعش تتسجل محصَّلة.` };
  }
  return { ok: true, value: text, assumed: false };
}
