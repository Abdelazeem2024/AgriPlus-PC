/**
 * رصيد دائن للعميل على فاتورة واحدة — قرار المالك (١٣ ديسمبر): **يتعرض، ما يتحذّرش، ما يتحجبش**.
 *
 * الرصيد الدائن حقيقة محاسبية: العميل دفع أكتر من قيمة الفاتورة (مثلاً بعد تخفيض الإجمالي).
 * الغلط مش في الرقم، الغلط إنه يعدّي **بصامت**. فالرقم بيتسمّى بكلامه في شاشة التعديل وفي كشف
 * العميل، وبلا سؤال وبلا منع — الحجب هنا هيخلّي تصحيح الغلط أصعب من الغلط نفسه.
 */

const CENT = 0.005;

/** المبلغ المدفوع زيادة عن قيمة الفاتورة. صفر لو مش مدفوع زيادة (أو مسدَّد بالظبط). */
export function customerCreditOnInvoice(total: number, paid: number): number {
  const t = Number(total);
  const p = Number(paid);
  if (!Number.isFinite(t) || !Number.isFinite(p)) return 0;
  const diff = Math.round((p - t) * 100) / 100;
  return diff > CENT ? diff : 0;
}

/** سطر الشاشة: فاضي لو مفيش رصيد دائن — مفيش سطر «0.00 دائن» بلا معنى. */
export function invoiceCreditLine(total: number, paid: number, format: (n: number) => string): string {
  const credit = customerCreditOnInvoice(total, paid);
  return credit > 0 ? `رصيد دائن للعميل: ${format(credit)}` : '';
}
