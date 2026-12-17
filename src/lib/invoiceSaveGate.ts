/**
 * قرار «فاتورة بدون أصناف» قبل الحفظ.
 *
 * القرار النافذ **١٤ ديسمبر** (PC-107): مفيش فاتورة بلا سطور — المتجر بيرفض حفظها.
 * كان هنا فرع قديم (قرار ١١/١٢) بيسأل «هل تريد الاستمرار؟» لما فيه مبلغ مسدد، والموظف يدوس
 * «نعم» ثم يترفض الحفظ — وعد بمسار مسدود. الفرع اتشال، والتنبيه بقى يقول اللي بيحصل فعلاً.
 */
import { formatMoney } from './utils';

export type InvoiceItemsGate =
  | { kind: 'alert'; message: string }
  | { kind: 'confirm'; message: string }
  | null;

export function invoiceItemsGate(itemCount: number, paidNow: number): InvoiceItemsGate {
  const count = Number(itemCount) || 0;
  const paid = Number(paidNow) || 0;
  if (count > 0) return null;
  // مفيش سؤال «هل تريد الاستمرار؟» على حالة المتجر بيرفضها بعدها.
  if (paid > 0) {
    return { kind: 'alert', message: 'الفاتورة بدون أصناف مش بتتحفظ — أضف صنفاً واحداً على الأقل. المبلغ المسدد لوحده مش كفاية.' };
  }
  return { kind: 'alert', message: 'أضف صنفاً واحداً على الأقل قبل حفظ الفاتورة.' };
}

/**
 * سقف تحذيري لمبلغ الفاتورة — قرار المالك (١١/١٢ ١٤:٥٣): «٥٠٬٠٠٠٫٠٠. أي فاتورة إجماليها أكبر من
 * ٥٠٬٠٠٠٫٠٠ (أكبر تماماً — ٥٠٬٠٠٠ بالظبط مفيش تحذير) ⇒ تحذير فقط. وافق ⇒ بتتحفظ، رفض ⇒ صفر حفظ.»
 * الرقم مسمّى هنا مرة واحدة، ومش منع: القرار قرار المحل.
 */
export const LARGE_INVOICE_WARNING_THRESHOLD = 50000;

/** هل الصافي يستحق التحذير؟ أكبر من السقف تماماً — يساوي السقف مفيش تحذير. */
export function isLargeInvoiceTotal(total: number): boolean {
  return Number.isFinite(total) && total > LARGE_INVOICE_WARNING_THRESHOLD;
}

/** نص التحذير كما حدده المالك، بعملة المحل من الإعدادات وبمنزلتين زي كل أسطح الفلوس. */
export function largeInvoiceWarningMessage(total: number, currency: string): string {
  const threshold = formatMoney(LARGE_INVOICE_WARNING_THRESHOLD, '').trim();
  return `مبلغ الفاتورة ${formatMoney(total, currency)} — أكبر من ${threshold}. هل تريد الاستمرار؟`;
}

/** بوابة واحدة للحفظ: بلا أصناف أولاً، وبعدها السقف. حكم واحد على نفس الفلوس. */
export type InvoiceSaveGate =
  | { kind: 'alert'; message: string }
  | { kind: 'confirm'; message: string }
  | null;

/**
 * ١٢ ديسمبر (قارئا B وF): «المبلغ المسدد» ما كانش مسقوف بإجمالي الفاتورة خالص — فاتورة ٥٥٫٠٠
 * بمدفوع ١٬٠٠٠٫٠٠ اتحفظت بلا أي حوار والعميل بقى دائن. الخصم الأكبر من الإجمالي محروص والمسترد
 * الأكبر من المرتجع مرفوض؛ المسدد وحده كان ماشي بصامت. مش منع: دفعة مقدمة مشعة، بس بتتقال.
 */
export function paidOverTotalMessage(paid: number, total: number, currency: string): string {
  return `المبلغ المسدد ${formatMoney(paid, currency)} أكبر من إجمالي الفاتورة ${formatMoney(total, currency)} — `
    + 'هل هذا دفعة مقدمة من العميل؟';
}

export function invoiceSaveGate(input: { itemCount: number; paidNow: number; total: number; currency: string }): InvoiceSaveGate {
  const items = invoiceItemsGate(input.itemCount, input.paidNow);
  if (items) return items;
  const paid = Number(input.paidNow) || 0;
  const total = Number(input.total) || 0;
  if (paid > 0 && paid > total) {
    return { kind: 'confirm', message: paidOverTotalMessage(paid, total, input.currency) };
  }
  if (isLargeInvoiceTotal(Number(input.total))) {
    return { kind: 'confirm', message: largeInvoiceWarningMessage(Number(input.total), input.currency) };
  }
  return null;
}
