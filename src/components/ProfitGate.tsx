import { useState } from 'react';
import { useApp } from '../store/AppContext';
import { RecoveryCodeReveal, ForgotProfitPassword } from './ProfitRecovery';
import { MIN_PROFIT_PASSWORD_LENGTH } from '../lib/profitPassword';

/** Profit/cost gate shared by every surface that shows purchase cost or profit.
 * No password set is NOT open: it is a setup state, and cost stays masked
 * until the owner sets a password and unlocks with it. */
export function useProfitUnlock() {
  const { data, verifyProfitPassword, setProfitPassword } = useApp();
  const [unlocked, setUnlocked] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [recoveryReveal, setRecoveryReveal] = useState('');
  const hasPassword = !!(data.settings?.hasProfitPassword || String((data.settings as any)?.profitPassword || '').trim());
  const needsSetup = !hasPassword;

  const submit = async () => {
    setError('');
    if (needsSetup) {
      if (password.length < MIN_PROFIT_PASSWORD_LENGTH) { setError('كلمة المرور ٤ أحرف على الأقل.'); return; }
      if (password !== confirm) { setError('التأكيد مش مطابق.'); return; }
      const res = await setProfitPassword('', password);
      if (!res?.success) { setError(res?.error || 'ما اتحفظتش كلمة المرور.'); return; }
      if ((res as any).recoveryCode) setRecoveryReveal(String((res as any).recoveryCode));
      setUnlocked(true); setPassword(''); setConfirm('');
      return;
    }
    const res = await verifyProfitPassword(password);
    if (!res?.valid) { setError('كلمة السر غلط.'); return; }
    setUnlocked(true); setPassword('');
  };

  const bar = recoveryReveal ? (
    <RecoveryCodeReveal code={recoveryReveal} onDone={() => setRecoveryReveal('')} />
  ) : unlocked ? null : (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-surface px-4 py-3 flex flex-wrap items-center gap-2" data-profit-gate={needsSetup ? 'setup' : 'locked'}>
      <span className="text-sm font-bold">{needsSetup ? 'عيّن كلمة مرور الأرباح لعرض التكلفة' : 'التكلفة مقفولة بكلمة مرور الأرباح'}</span>
      <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
        placeholder={needsSetup ? 'كلمة مرور جديدة (٤+)' : 'كلمة المرور'}
        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-sm" />
      {needsSetup && (
        <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
          placeholder="تأكيد كلمة المرور"
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-transparent text-sm" />
      )}
      <button type="button" onClick={() => void submit()} className="px-3 py-1.5 rounded-lg bg-accent-bg text-white text-sm font-bold">
        {needsSetup ? 'تعيين وفتح' : 'فتح'}
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
      {!needsSetup && <ForgotProfitPassword onRecovered={(code) => { if (code) setRecoveryReveal(code); setUnlocked(true); }} />}
    </div>
  );

  return { unlocked, needsSetup, hasPassword, bar, setUnlocked };
}
