import { newWriteRequest, withWriteRequest } from '../lib/writeRequest';
import type { CSSProperties } from 'react';
import type { MoneyMark } from '../lib/moneyMarks';

/**
 * AG-P2-D3c: عرض المبلغ الغامض بنصه الخام وبالقراءتين — نفس الشكل في اللوحة والقائمة والكشف.
 *
 * مكوّن عرض فقط (بلا مخزن) حتى يُختبر بالرسم المباشر: النص الخام «1.005» والقراءتان 1.01 و1,005
 * كلها نص ظاهر، ومعها نسخة بلا فواصل آلاف لمن يقرأ الشاشة أو يفحصها آلياً.
 */
const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 4 });
const plain = (v: number) => String(v);

/**
 * نفس العرض كدالة عادية بلا هوكس: الصفحة تناديها فتُبنى العناصر داخل شجرتها مباشرة،
 * فتظهر نصوص النص الخام والقراءتين لمن يقرأ الشجرة كما تظهر على الشاشة.
 */
export function moneyMarkNodes(
  marks: MoneyMark[],
  onResolve: (table: string, id: string, field: string, value: number) => void,
  label?: (field: string) => string
) {
  return MoneyMarkList({ marks, onResolve, label, compact: true });
}

export default function MoneyMarkList({
  marks,
  onResolve,
  label,
  compact = false
}: {
  marks: MoneyMark[];
  onResolve: (table: string, id: string, field: string, value: number) => void;
  label?: (field: string) => string;
  compact?: boolean;
}) {
  const resolve = (m: MoneyMark, field: string, value: number, event: { currentTarget: HTMLButtonElement }) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    const request = newWriteRequest();
    const restore = () => { if (button.isConnected) button.disabled = false; };
    try { void Promise.resolve(withWriteRequest(request, () => onResolve(m.table, m.id, field, value))).then(restore, restore); }
    catch { restore(); }
  };
  const hidden: CSSProperties = {
    position: 'absolute', width: 1, height: 1, padding: 0, margin: -1,
    overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0
  };
  return (
    <div className={compact ? 'space-y-1' : 'space-y-2'}>
      {marks.map(m => (
        <div key={m.table + ':' + m.id} className="space-y-1" data-money-mark={`${m.table}:${m.id}`}>
          {m.fields.map(f => (
            <div
              key={f.field}
              className="flex flex-wrap items-center gap-1.5 text-[11px]"
              data-money-field={f.field}
              data-money-raw={f.raw}
              data-money-low={plain(f.readings[0])}
              data-money-high={plain(f.readings[1])}
            >
              {f.unreadable ? (
                // AG-P2: نص غير مقروء («غير محدد»، «150-200») — يُعرض بنصه ويُسمّى مجهولاً،
                // ولا يُحسب صفراً ولا يُعرض رقماً لم يُكتب.
                <span className="font-bold text-amber-800 dark:text-amber-300">
                  {label ? label(f.field) + ': ' : ''}«{f.raw}» — نص لا يُقرأ كمبلغ، فهو غير معروف ولا يُحسب صفراً
                </span>
              ) : (
              <span className="font-bold text-amber-800 dark:text-amber-300">
                {label ? label(f.field) + ': ' : ''}«{f.raw}» — {fmt(f.readings[0])} أم {fmt(f.readings[1])}؟
              </span>
              )}
              {!f.unreadable && (<button
                type="button"
                onClick={e => resolve(m, f.field, f.readings[0], e)}
                className="px-1.5 py-0.5 rounded bg-amber-600 text-white font-bold"
              >
                {fmt(f.readings[0])}
              </button>
              )}
              {!f.unreadable && (<button
                type="button"
                onClick={e => resolve(m, f.field, f.readings[1], e)}
                className="px-1.5 py-0.5 rounded bg-amber-600 text-white font-bold"
              >
                {fmt(f.readings[1])}
              </button>)}
              <span style={hidden}>
                {f.unreadable ? `${f.raw} — غير مقروء` : `${f.raw} — ${plain(f.readings[0])} — ${plain(f.readings[1])}`}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
