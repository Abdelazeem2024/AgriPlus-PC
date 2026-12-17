/** المصروفات (A-01): تعريف واحد للمجموع بالفترة يقرأ منه كل سطح. */
import { toAmount, isAmountUnreadable } from './amounts';
import { roundMoney } from './utils';
import type { Expense } from '../types';

export const EXPENSE_CATEGORIES = ['إيجار', 'رواتب', 'كهرباء', 'مياه', 'نقل', 'عمولة مندوب', 'صيانة', 'ضرائب ورسوم', 'نثريات', 'أخرى'];

export function isValidExpenseDate(raw: unknown): boolean {
  const d = String(raw || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const dt = new Date(d + 'T00:00:00Z');
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0, 10) === d;
}

export function expenseInPeriod(e: any, fromDate?: string, toDate?: string): boolean {
  const d = String(e?.date || '').slice(0, 10);
  // تاريخ مستحيل (2026-03-99 من قاعدة قديمة/معدّلة): لا ينتمي لأي فترة، فلا يدخل
  // مجموع فترة واسعة بمقارنة نصية؛ يظهر فقط في القائمة غير المفلترة ليراه المالك ويصححه.
  if (!isValidExpenseDate(d)) return !fromDate && !toDate;
  if (fromDate && d < fromDate) return false;
  if (toDate && d > toDate) return false;
  return true;
}

export function expensesInPeriod(expenses: Expense[] = [], fromDate?: string, toDate?: string): Expense[] {
  return (expenses || []).filter((e) => expenseInPeriod(e, fromDate, toDate));
}

/** مجموع المصروفات بالفترة؛ غير المقروء يُعدّ ولا يدخل صفرًا صامتًا. */
export function totalExpenses(expenses: Expense[] = [], fromDate?: string, toDate?: string): { total: number; count: number; unreadable: number; byCategory: Array<{ category: string; total: number; count: number }> } {
  const rows = expensesInPeriod(expenses, fromDate, toDate);
  let total = 0; let unreadable = 0;
  const map = new Map<string, { category: string; total: number; count: number }>();
  for (const e of rows) {
    if (isAmountUnreadable((e as any).amount) || !isValidExpenseDate((e as any).date)) { unreadable += 1; continue; }
    const amt = toAmount((e as any).amount);
    // مصروف سالب (باب الإدخال والاستيراد يرفضانه؛ قد يصل من قاعدة قديمة): جمعه كان
    // يرفع صافي الربح صامتًا — يُستبعد ويُعدّ غير مقروء ليظهر باسمه في كل سطح.
    if (!(amt >= 0)) { unreadable += 1; continue; }
    total += amt;
    const cat = String((e as any).category || 'أخرى').trim() || 'أخرى';
    const cur = map.get(cat) || { category: cat, total: 0, count: 0 };
    cur.total = roundMoney(cur.total + amt); cur.count += 1; map.set(cat, cur);
  }
  return { total: roundMoney(total), count: rows.length, unreadable, byCategory: [...map.values()].sort((a, b) => b.total - a.total) };
}
