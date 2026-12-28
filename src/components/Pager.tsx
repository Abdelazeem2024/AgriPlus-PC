import { useEffect, useMemo, useState } from 'react';

/** M07: ترقيم القوائم الكبيرة — 100 صف في الشاشة، والإجماليات على المجموعة المصفّاة كلها. */
export const PAGE_SIZE = 100;
const PAGE_NF = new Intl.NumberFormat('ar-EG');

export function usePaged<T>(rows: T[], resetKey: string): {
  pageRows: T[]; page: number; pages: number; setPage: (p: number) => void; total: number;
} {
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [resetKey]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const pageRows = useMemo(
    () => rows.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE),
    [rows, safePage]
  );
  return { pageRows, page: safePage, pages, setPage, total: rows.length };
}

export function Pager({ page, pages, total, onPage }: {
  page: number; pages: number; total: number; onPage: (p: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 text-sm" data-pager="1">
      <span className="text-slate-500">
        صفحة {PAGE_NF.format(page + 1)} من {PAGE_NF.format(pages)} — {PAGE_NF.format(total)} صف
      </span>
      <div className="flex gap-2">
        <button type="button" disabled={page <= 0} onClick={() => onPage(page - 1)}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 disabled:opacity-40">السابق</button>
        <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 disabled:opacity-40">التالي</button>
      </div>
    </div>
  );
}
