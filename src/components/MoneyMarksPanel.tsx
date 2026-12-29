import { Link } from 'react-router-dom';
import { useApp } from '../store/AppContext';
import { allMoneyMarks } from '../lib/moneyMarks';
import MoneyMarkList from './MoneyMarkList';

/**
 * AG-P2-E/D3c: لوحة المبالغ التي تحتمل قراءتين — بطاقة اللوحة ولافتة التقارير.
 *
 * الوسوم تأتي من جدول الوسوم المخزَّن ومن نص السجلات الغامض معاً، فالمبلغ النصي القديم يظهر
 * بنصه الخام وبالقراءتين حتى لو لم يكن له سطر وسم.
 */
const TABLE_LABELS: Record<string, string> = {
  customers: 'عميل', representatives: 'مندوب', expenses: 'مصروف', products: 'صنف', invoices: 'فاتورة', collections: 'تحصيل', customerSettlements: 'تسوية عميل', returns: 'مرتجع',
  stockReceipts: 'فاتورة استلام', representativeReturns: 'مرتجع مندوب', payments: 'دفعة',
  inventoryLayers: 'طبقة تكلفة', openingInventoryDocs: 'مستند أول المدة',
  openingInventoryAdjustments: 'تسوية أول المدة'
};
const FIELD_LABELS: Record<string, string> = {
  openingBalance: 'الرصيد الافتتاحي', purchasePrice: 'سعر الشراء', salePrice: 'سعر البيع',
  amount: 'المبلغ', total: 'الإجمالي', subtotal: 'المجموع', discount: 'الخصم',
  refundAmount: 'المسترد', totalCost: 'التكلفة', totalValue: 'إجمالي القيمة', paidAmount: 'المدفوع',
  unitCost: 'تكلفة الوحدة', unitPrice: 'سعر الوحدة', totalValuedAmount: 'قيمة المستند'
};
const FIELD_TO_PATH: Record<string, string> = {
  customers: '/customers', representatives: '/representatives', expenses: '/expenses', products: '/products', invoices: '/invoices', collections: '/collections', customerSettlements: '/customers',
  returns: '/returns', stockReceipts: '/stock-receipts', representativeReturns: '/representative-returns',
  payments: '/rep-payments', openingInventoryDocs: '/opening-inventory',
  openingInventoryAdjustments: '/opening-inventory'
};

export default function MoneyMarksPanel({ title = 'مبالغ تحتمل قراءتين' }: { title?: string }) {
  const { data, resolveMoneyMark } = useApp();
  const marks = allMoneyMarks(data);
  if (marks.length === 0) return null;
  const label = (field: string) => {
    const itemMatch = /^items\[(\d+)\]\.(.+)$/.exec(field);
    if (itemMatch) return `${FIELD_LABELS[itemMatch[2]] || itemMatch[2]} (بند ${Number(itemMatch[1]) + 1})`;
    return FIELD_LABELS[field] || field;
  };
  return (
    <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-amber-800 dark:text-amber-300">{title} ({marks.length})</h3>
        <span className="text-xs text-amber-700 dark:text-amber-400">اختر القيمة الصحيحة مرة واحدة ويختفي الوسم</span>
      </div>
      {marks.map(m => (
        <div key={m.table + ':' + m.id} className="rounded-xl bg-white/70 dark:bg-slate-900/40 p-2 space-y-1">
          <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
            {TABLE_LABELS[m.table] || m.table}
            {FIELD_TO_PATH[m.table] ? (
              <Link to={FIELD_TO_PATH[m.table]} className="mr-2 text-secondary underline">افتح</Link>
            ) : null}
            <span className="mr-2 font-normal text-slate-500">معرّف {m.id}</span>
          </div>
          <MoneyMarkList marks={[{ ...m }]} onResolve={resolveMoneyMark} label={label} compact />
        </div>
      ))}
    </div>
  );
}
