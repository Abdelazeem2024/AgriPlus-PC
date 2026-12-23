import { useEffect, useState } from 'react';
import { getDesktopUpdates, type UpdateState } from '../lib/desktopUpdates';
import { updateErrorText } from '../lib/updateErrorText';

/**
 * زر التحديث (حكم المالك ١٨ ديسمبر): «البحث عن تحديثات» فقط لا غير.
 * الضغط: «جاري البحث»؛ أحدث نسخة: «أنت على أحدث نسخة من البرنامج»؛
 * نسخة أحدث: «يوجد تحديث، هل تريد التحديث الآن؟» موافق/لاحقًا،
 * وموافق = تنزيل وتثبيت مباشرة. بلا شرح.
 */
export default function DesktopUpdateBanner() {
  const [state, setState] = useState<UpdateState>({ phase: 'disabled' });
  const [manualPrompt, setManualPrompt] = useState(false);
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
  const { phase, banner, percent = 0, error } = state;
  const busy = phase === 'checking' || phase === 'installing' || phase === 'downloading';
  const prompt = (phase === 'available' || phase === 'ready') && (banner === true || manualPrompt);
  const btn = 'rounded-md border border-slate-400 bg-white px-2.5 py-1 font-medium text-[#0f172a] dark:border-slate-500 dark:bg-slate-800 dark:text-[#f1f5f9] disabled:opacity-50';
  const act = (action: 'check' | 'dismiss' | 'approve') => {
    if (action === 'check') { setManualPrompt(true); setManualChecking(true); }
    if (action === 'dismiss') setManualPrompt(false);
    void api[action]().then(value => { setState(value); setManualChecking(false); })
      .catch(() => { setManualChecking(false); setState(prev => ({ ...prev, error: action === 'dismiss' ? 'savePreference' : action })); });
  };
  return <section dir="rtl" aria-label="البحث عن تحديثات" className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-[#0f172a] dark:border-slate-700 dark:bg-slate-900 dark:text-[#f1f5f9]" data-update-banner="1">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={btn} disabled={busy} onClick={() => act('check')}>البحث عن تحديثات</button>
      <span role="status" aria-live="polite">
        {(phase === 'checking' || manualChecking) ? 'جاري البحث' :
          phase === 'current' ? 'أنت على أحدث نسخة من البرنامج' :
          prompt ? 'يوجد تحديث، هل تريد التحديث الآن؟' : ''}
      </span>
      {phase === 'downloading' && <><progress aria-label="تقدم تنزيل التحديث" value={percent} max={100} /><span dir="ltr">{percent}%</span></>}
      {error && <span role="alert" className="text-red-700 dark:text-red-300">{updateErrorText(error)}</span>}
      {prompt && <button type="button" className={btn} disabled={busy} onClick={() => act('approve')}>موافق</button>}
      {prompt && <button type="button" className={btn} disabled={busy} onClick={() => act('dismiss')}>لاحقًا</button>}
    </div>
  </section>;
}
