import { useEffect, useState } from 'react';
import { getDesktopUpdates, type UpdateState } from '../lib/desktopUpdates';
import { updateErrorText } from '../lib/updateErrorText';

/**
 * زر التحديث (حكم المالك ١٨ ديسمبر): «البحث عن تحديثات» فقط لا غير.
 * الضغط: «جاري البحث»؛ أحدث نسخة: «أنت على أحدث نسخة من البرنامج»؛
 * نسخة أحدث: «يوجد تحديث، هل تريد التحديث الآن؟» موافق/لاحقًا،
 * وموافق = تنزيل وتثبيت مباشرة. بلا شرح.
 *
 * منخفض ٤٠: لا شريط دائم — زر واحد في القائمة الجانبية، والحالة
 * (بحث/أحدث نسخة/سؤال التحديث/خطأ/تقدم) تظهر عند طلب المستخدم
 * بالضغط فقط، وتختفي بـ«لاحقًا» أو إخفاء الحالة. فحص تلقائي في
 * الخلفية لا يفرض نصًا على الشاشة.
 */
export default function DesktopUpdateBanner() {
  const [state, setState] = useState<UpdateState>({ phase: 'disabled' });
  const [demanded, setDemanded] = useState(false);
  const [manualChecking, setManualChecking] = useState(false);
  const api = getDesktopUpdates();
  useEffect(() => {
    if (!api) return;
    let active = true;
    let received = false;
    const off = api.onState(value => { received = true; if (active) setState(value); });
    void api.state().then(value => { if (active && !received) setState(value); }).catch(() => {});
    const online = () => api.online();
    window.addEventListener('online', online);
    return () => { active = false; off(); window.removeEventListener('online', online); };
  }, [api]);
  if (!api || state.phase === 'disabled') return null;
  const { phase, percent = 0, error } = state;
  const busy = phase === 'checking' || phase === 'installing' || phase === 'downloading';
  const prompt = demanded && (phase === 'available' || phase === 'ready');
  const statusText = !demanded ? '' :
    (phase === 'checking' || manualChecking) ? 'جاري البحث' :
    phase === 'current' ? 'أنت على أحدث نسخة من البرنامج' :
    prompt ? 'يوجد تحديث، هل تريد التحديث الآن؟' : '';
  const showStatus = demanded && (!!statusText || !!error || phase === 'downloading' || phase === 'installing');
  const btn = 'rounded-md border border-white/30 bg-white/10 dark:bg-slate-800 px-2.5 py-1 font-medium text-white disabled:opacity-50';
  const act = (action: 'check' | 'dismiss' | 'approve') => {
    if (action === 'check') { setDemanded(true); setManualChecking(true); }
    if (action === 'dismiss') setDemanded(false);
    void api[action]().then(value => { setState(value); setManualChecking(false); })
      .catch(() => { setManualChecking(false); if (action === 'dismiss') setDemanded(true); setState(prev => ({ ...prev, error: action === 'dismiss' ? 'savePreference' : action })); });
  };
  return <div dir="rtl" aria-label="البحث عن تحديثات" className="shrink-0 px-3 py-2 text-xs text-white/80" data-update-control="1">
    <button type="button" className={btn} disabled={busy && demanded} onClick={() => act('check')}>البحث عن تحديثات</button>
    {showStatus && <div className="mt-2 flex flex-wrap items-center gap-2" data-update-status="1">
      {statusText && <span role="status" aria-live="polite">{statusText}</span>}
      {phase === 'downloading' && <><progress aria-label="تقدم تنزيل التحديث" value={percent} max={100} /><span dir="ltr">{percent}%</span></>}
      {error && <span role="alert" className="text-red-300">{updateErrorText(error)}</span>}
      {prompt && <button type="button" className={btn} disabled={busy} onClick={() => act('approve')}>موافق</button>}
      {prompt && <button type="button" className={btn} disabled={busy} onClick={() => act('dismiss')}>لاحقًا</button>}
      {!prompt && !busy && <button type="button" className={btn} aria-label="إخفاء حالة التحديث" onClick={() => setDemanded(false)}>إخفاء</button>}
    </div>}
  </div>;
}
