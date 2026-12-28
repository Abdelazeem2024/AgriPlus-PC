import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useApp } from '../store/AppContext';
import { ensureInvoiceItems, invoiceItemsState, onInvoiceItemsLoaded } from '../db/storage';

/**
 * Band B: بوابة بنود كسولة تطلق التحميل بنطاقها عند الدخول —
 * شاملة للتقارير/الأرباح/المساعد، ومحدودة للفاتورة/العميل.
 * لا حساب على بنود فارغة، والفشل مسمّى مع إعادة محاولة.
 */
export function ItemsGate({ children, label, scope }: {
  children: ReactNode;
  label?: string;
  scope?: 'all' | 'invoice' | 'customer';
}) {
  const { data } = useApp();
  const params = useParams();
  const [tick, setTick] = useState(0);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => onInvoiceItemsLoaded(() => setTick((t) => t + 1)), []);
  useEffect(() => {
    let alive = true;
    setDone(false);
    setError(null);
    const ids = scope === 'invoice'
      ? [String(params.id || '')].filter(Boolean)
      : scope === 'customer'
        ? (data.invoices || []).filter((i: any) => i.customerId === params.id).map((i: any) => i.id)
        : undefined;
    ensureInvoiceItems(ids, data)
      .then(() => { if (alive) setDone(true); })
      .catch((e: any) => { if (alive) setError(String(e?.message || e || 'تعذّرت قراءة بنود الفواتير')); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, params.id, retry]);

  void tick;
  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3 text-sm text-red-600 dark:text-red-400 px-6 text-center" data-items-error="1">
        <div>{error}</div>
        <button
          type="button"
          className="rounded-lg border border-red-300 px-4 py-1.5"
          onClick={() => setRetry((t) => t + 1)}
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }
  if (!done && !invoiceItemsState().ready) {
    return (
      <div className="flex items-center justify-center h-64 text-sm text-slate-500" data-items-loading="1">
        جاري تحميل بنود الفواتير{label ? ` — ${label}` : ''}…
      </div>
    );
  }
  if (!done) {
    return (
      <div className="flex items-center justify-center h-64 text-sm text-slate-500" data-items-loading="1">
        جاري تحميل بنود الفواتير{label ? ` — ${label}` : ''}…
      </div>
    );
  }
  return <>{children}</>;
}
