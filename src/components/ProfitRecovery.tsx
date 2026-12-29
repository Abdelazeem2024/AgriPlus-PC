import { useState } from 'react';
const Copy = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
);
const Check = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
);
import { useApp } from '../store/AppContext';
import { MIN_PROFIT_PASSWORD_LENGTH } from '../lib/profitPassword';

/** 1.7.54: عرض كود استرداد كلمة مرور الأرباح مرة واحدة — نسخ بأيقونة وتأكيد النسخ. */
export function RecoveryCodeReveal({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 space-y-2" data-recovery-reveal="1">
      <div className="text-sm font-bold">كود استرداد كلمة مرور الأرباح — يظهر مرة واحدة فقط</div>
      <div className="flex items-center gap-2" dir="ltr">
        <code className="flex-1 text-center text-base font-bold tracking-wider bg-white dark:bg-slate-900 rounded-lg px-3 py-2 select-all">{code}</code>
        <button type="button" onClick={() => void copy()} aria-label="نسخ كود الاسترداد"
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900">
          {copied ? <Check size={18} /> : <Copy size={18} />}
        </button>
      </div>
      {copied && <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400">تم النسخ ✓</div>}
      <p className="text-xs leading-5">
        احفظ الكود في مكانين آمنين مختلفين (مثال: ورقة في خزنة المحل + صورة/ملاحظة محمية على موبايلك).
        لو نسيت كلمة المرور، الكود ده هو اللي يفتح تعيين كلمة جديدة. الكود لا يظهر مرة تانية،
        ولو ضاع مع نسيان كلمة المرور فلن تستطيع الدخول لصفحة الأرباح.
      </p>
      <label className="flex items-center gap-2 text-xs font-bold">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        حفظت الكود في مكانين آمنين
      </label>
      <button type="button" disabled={!saved} onClick={onDone}
        className="px-4 py-1.5 rounded-lg bg-accent-bg text-white text-sm font-bold disabled:opacity-40">
        تمام، أكمل
      </button>
    </div>
  );
}

/** نسيت كلمة المرور: كود الاسترداد يفتح كلمة جديدة + تأكيدها. */
export function ForgotProfitPassword({ onRecovered }: { onRecovered: (newRecoveryCode: string) => void }) {
  const { resetProfitPasswordWithRecoveryCode, resetProfitPasswordWithDeveloperCode } = useApp();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'code' | 'developer'>('code');
  const [code, setCode] = useState('');
  const [token, setToken] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    if (newPass.length < MIN_PROFIT_PASSWORD_LENGTH) { setError('كلمة المرور الجديدة ٤ أحرف على الأقل.'); return; }
    if (newPass !== confirm) { setError('تأكيد كلمة المرور مش مطابق.'); return; }
    const res = mode === 'code'
      ? await resetProfitPasswordWithRecoveryCode(code.trim(), newPass)
      : await resetProfitPasswordWithDeveloperCode(token.trim(), newPass);
    if (!res?.success) { setError(res?.error || 'الاسترداد ما تمش.'); return; }
    onRecovered(String(res.recoveryCode || ''));
  };

  const openDeveloper = () => { setMode('developer'); setError(''); };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-bold underline" data-forgot-profit="1">
        نسيت كلمة المرور؟
      </button>
    );
  }
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-surface px-4 py-3 space-y-2 w-full" data-forgot-profit-panel="1">
      <div className="text-sm font-bold">استرداد كلمة مرور الأرباح</div>
      <p className="text-xs leading-5 font-bold">
        بدون كلمة المرور أو كود الاسترداد لن تستطيع الدخول لصفحة الأرباح نهائيًا.
      </p>
      {mode === 'code' ? (
        <>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="كود الاسترداد AGP-RCV-…"
            dir="ltr" className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-sm" />
          <button type="button" onClick={openDeveloper} className="text-[11px] text-slate-500 underline">
            فقدت كود الاسترداد أيضًا
          </button>
        </>
      ) : (
        <>
          <p className="text-xs leading-5">تواصل مع المطوّر واكتب كود اليوم اللي يبعتهولك هنا. الكود صالح لليوم فقط ومرة واحدة.</p>
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="كود المطوّر اليومي"
            dir="ltr" className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-sm" />
        </>
      )}
      <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="كلمة مرور جديدة (٤+)"
        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-sm" />
      <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="تأكيد كلمة المرور الجديدة"
        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-sm" />
      {error && <div className="text-xs text-danger font-bold">{error}</div>}
      <div className="flex gap-2">
        <button type="button" onClick={() => void submit()} className="px-4 py-1.5 rounded-lg bg-accent-bg text-white text-sm font-bold">
          تعيين كلمة المرور الجديدة
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-sm font-bold">
          إلغاء
        </button>
      </div>
    </div>
  );
}
