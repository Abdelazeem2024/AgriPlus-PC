import { useEffect, useState } from 'react';
import { getDesktopUpdates, type UpdateState } from '../lib/desktopUpdates';
import { updateErrorText } from '../lib/updateErrorText';
export default function DesktopUpdateBanner() {
  const [state, setState] = useState<UpdateState>({ phase: 'disabled' });
  const [open, setOpen] = useState(false);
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
  const { phase, version, banner, percent = 0, error } = state;
  const busy = phase === 'checking' || phase === 'installing' || phase === 'downloading';
  const expanded = open || banner || busy;
  const btn = 'rounded-md border border-slate-300 bg-white px-2.5 py-1 text-slate-900 disabled:opacity-50';
  const act = (action: 'check' | 'dismiss' | 'download' | 'install' | 'approve') => {
    if (action !== 'dismiss') setOpen(true);
    void api[action]().then(value => { setState(value); if (action === 'dismiss' && !value.error) setOpen(false); })
      .catch(() => setState(prev => ({ ...prev, error: action === 'dismiss' ? 'savePreference' : action })));
  };
  return <section dir="rtl" aria-label="تحديثات الكمبيوتر" className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900">
    <button type="button" className="font-medium underline" aria-expanded={!!expanded} onClick={() => setOpen(!open)}>تحديثات البرنامج</button>
    {expanded && <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <span role="status" aria-live="polite">
        {phase === 'checking' ? 'جاري البحث عن تحديث...' : phase === 'current' ? 'أنت على أحدث إصدار.' :
          phase === 'available' ? `تحديث ${version} متاح.` : phase === 'ready' ? `تحديث ${version} جاهز للتثبيت.` :
          phase === 'installing' ? 'جاري التحقق وحفظ الشغل قبل التثبيت...' : phase === 'idle' && !error ? 'مفيش تحديث معروض حاليًا.' : ''}
      </span>
      {phase === 'downloading' && <><progress aria-label="تقدم تنزيل التحديث" value={percent} max={100} /><span dir="ltr">{percent}%</span></>}
      {error && <span role="alert" className="text-red-700">{updateErrorText(error)}</span>}
      {!busy && <button type="button" className={btn} onClick={() => act('check')}>البحث عن تحديثات</button>}
      {(phase === 'available' || phase === 'ready') && <button type="button" className={btn} onClick={() => act('approve')}>موافق</button>}
      {(phase === 'available' || phase === 'ready') && (open || banner) && <button type="button" className={btn} onClick={() => act('dismiss')}>لاحقًا</button>}
    </div>}
  </section>;
}
