/**
 * سقوف الأرقام (قرار المالك ١٥ ديسمبر ١١:٤٨): «محل مبيدات حقيقي أرقامه أقل من كده بكتير، والسقف
 * ده بيمنع غلطة خانة (١٠^١٢) من غير ما يضايق حد».
 *
 * العيب المقاس (محاكاة الزيب): مبلغ ١٠^١٢ و١,٠٠٠,٠٠٠,٠٠١ وكمية ١,٠٠٠,٠٠١ اتقبلوا واتحفظوا من
 * شاشة البيع — مفيش أي سقف على مسار الحفظ. القاعدة: السقف بيتقاس **في الستور** (نفس باب الشاشة
 * والمزامنة والمساعد)، والرفض برسالة بتسمّي الخانة والرقم والسقف — مش رفض صامت.
 */
export const MAX_LINE_VALUE = 1_000_000;
export const MAX_LINE_QUANTITY = 100_000;
export const MAX_INVOICE_TOTAL = 50_000_000;
export const MAX_UNIT_PRICE = 1_000_000;
export const MAX_PAYMENT_AMOUNT = 50_000_000;
import { toAmount } from './amounts';
/** N2-02: الرقم كما يقرأه البرنامج («60,000,000» و«٦٠٠٠٠٠٠٠») لا Number الخام. */
const readNum = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return toAmount(v);
  return NaN;
};

const fmt = (n: number) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 4 });

export function overLimitMessage(what: string, value: number, cap: number): string {
  return `${what} ${fmt(value)} أكبر من المسموح — أقصى قيمة ${fmt(cap)}. راجع الرقم قبل الحفظ. لم يُحفظ شيء.`;
}

/** أول خانة عدّت السقف في فاتورة (سطر · كمية · إجمالي · سعر وحدة)، أو null. */
export function invoiceLimitViolation(inv: {
  items?: Array<{ productName?: string; quantity?: unknown; unitPrice?: unknown; total?: unknown }>;
  total?: unknown;
}): { message: string } | null {
  const items = Array.isArray(inv.items) ? inv.items : [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const label = `بند «${String((it as any).productName || i + 1)}»`;
    const qty = readNum((it as any).quantity);
    if (Number.isFinite(qty) && qty > MAX_LINE_QUANTITY) {
      return { message: overLimitMessage(`كمية ${label}`, qty, MAX_LINE_QUANTITY) };
    }
    const unit = readNum((it as any).unitPrice);
    if (Number.isFinite(unit) && Math.abs(unit) > MAX_UNIT_PRICE) {
      return { message: overLimitMessage(`سعر وحدة ${label}`, Math.abs(unit), MAX_UNIT_PRICE) };
    }
    const lineTotal = readNum((it as any).total);
    if (Number.isFinite(lineTotal) && Math.abs(lineTotal) > MAX_LINE_VALUE) {
      return { message: overLimitMessage(`قيمة ${label}`, Math.abs(lineTotal), MAX_LINE_VALUE) };
    }
  }
  const total = readNum(inv.total);
  if (Number.isFinite(total) && Math.abs(total) > MAX_INVOICE_TOTAL) {
    return { message: overLimitMessage('إجمالي الفاتورة', Math.abs(total), MAX_INVOICE_TOTAL) };
  }
  return null;
}

/** مبلغ تحصيل أو دفعة فوق السقف؟ */
export function paymentLimitViolation(what: string, amount: unknown): { message: string } | null {
  const v = readNum(amount);
  if (Number.isFinite(v) && Math.abs(v) > MAX_PAYMENT_AMOUNT) {
    return { message: overLimitMessage(what, Math.abs(v), MAX_PAYMENT_AMOUNT) };
  }
  return null;
}
