import { useCallback, useEffect, useState } from 'react';
import { Smartphone, QrCode, RefreshCw, Trash2, AlertTriangle, ShieldCheck, Wifi, WifiOff, ClipboardCheck } from 'lucide-react';
import { appConfirm } from '../lib/dialogs';

interface SyncDevice {
  id: string; label: string; pairedIp: string; createdAt: string;
  lastSeenAt: string | null; lastSeq: number; appliedSeq: number; revoked: boolean;
}
interface SyncConflict {
  id: string; entity: string; entityId: string; field: string;
  localValue: string | null; remoteValue: string | null;
  localAt: string | null; remoteAt: string | null; winner: string;
  deviceLabel: string; detectedAt: string; message: string;
}
interface SyncStatus {
  success?: boolean;
  enabled: boolean;
  listening: boolean;
  host: string | null;
  port: number;
  url: string | null;
  devices: SyncDevice[];
  conflicts: SyncConflict[];
  pendingOps: number;
  stock: { ok: boolean; products: number; mismatched: Array<{ id: string; name: string; stored: number; computed: number }> };
  error?: string | null;
}
interface Pairing { code: string; expiresAt: string; qrDataUrl: string; url: string }

const FIELD_LABEL: Record<string, string> = {
  name: 'الاسم', unit: 'الوحدة', salePrice: 'سعر البيع', purchasePrice: 'سعر الشراء',
  minStock: 'حد الطلب', notes: 'ملاحظات', phone: 'التليفون', address: 'العنوان', region: 'المنطقة'
};

export default function Sync() {
  const api = typeof window !== 'undefined' ? (window as any).electronAPI : null;
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  // ١١ ديسمبر (تحقق مستقل): العمليات اللي وقفت بعد SYNC_MAX_ATTEMPTS بتتعرض للمحل باسمها
  // وسببها، و«أعد المحاولة» بيرجّعها pending. قبل كده كانت بتختفي من الطابور بلا أثر.
  const [failedOps, setFailedOps] = useState<Array<{ opId: string; kind: string; attempts: number; reason: string; invoiceNumber?: string; at?: string }>>([]);

  const load = useCallback(async () => {
    if (!api?.syncStatus) return;
    const res = await api.syncStatus();
    if (res && res.success !== false) setStatus(res as SyncStatus);
    else setError((res && res.error) || 'تعذّرت قراءة حالة الربط');
  }, [api]);

  const loadFailed = useCallback(async () => {
    if (!api?.syncFailedOps) return;
    const res = await api.syncFailedOps();
    if (res && res.success !== false) setFailedOps(Array.isArray(res.ops) ? res.ops : []);
  }, [api]);

  const retry = async (opId?: string) => {
    if (!api?.syncRetryFailed) return;
    setBusy(true);
    await api.syncRetryFailed(opId ? [opId] : failedOps.map((o) => o.opId));
    setBusy(false);
    await loadFailed();
    await load();
  };

  useEffect(() => { load(); loadFailed(); }, [load, loadFailed]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!api?.onSyncEvent) return;
    const unsub = api.onSyncEvent(() => { load(); });
    return () => { if (unsub) unsub(); };
  }, [api, load]);

  const toggle = async () => {
    if (!api?.syncEnable) return;
    setBusy(true);
    setError('');
    const res = await api.syncEnable(!status?.enabled);
    setBusy(false);
    if (res && res.ok === false && res.error) setError(String(res.error));
    if (!status?.enabled) setPairing(null);
    await load();
  };

  const newCode = async () => {
    if (!api?.syncPairingCode) return;
    setBusy(true);
    setError('');
    const res = await api.syncPairingCode();
    setBusy(false);
    if (res && res.ok) setPairing(res as Pairing);
    else setError((res && res.error) || 'تعذّر توليد كود الربط');
  };

  const revoke = async (device: SyncDevice) => {
    if (!appConfirm(`إلغاء ربط «${device.label}»؟ أي طلب منه هيترفض فوراً، ولازم تمسح الكود من جديد.`)) return;
    await api?.syncRevokeDevice(device.id);
    await load();
  };

  const review = async (conflict: SyncConflict) => {
    await api?.syncReviewConflict(conflict.id);
    await load();
  };

  const secondsLeft = pairing ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Smartphone className="w-7 h-7 text-secondary" />
        <div>
          <h1 className="text-2xl font-bold">ربط الموبايل</h1>
          <p className="text-sm text-slate-500">الكمبيوتر هو مصدر البيانات الوحيد — الموبايل بيقرأ ويبعت عمليات، والكمبيوتر هو اللي بيحفظ.</p>
        </div>
      </div>

      {error && (
        <div className="bg-danger/10 border border-danger/30 text-danger rounded-xl p-3 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {/* الحالة والتشغيل */}
      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-5 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            {status?.listening ? <Wifi className="w-5 h-5 text-accent" /> : <WifiOff className="w-5 h-5 text-slate-400" />}
            <div>
              <div className="font-bold">{status?.listening ? 'الربط شغّال' : 'الربط مقفول'}</div>
              <div className="text-xs text-slate-500">
                {status?.listening
                  ? `العنوان على شبكة المحل: ${status.url}`
                  : 'مفيش منفذ مفتوح ولا استقبال طلبات لحد ما تفعّله.'}
              </div>
            </div>
          </div>
          <button
            onClick={toggle}
            disabled={busy}
            className={`px-5 py-2.5 rounded-xl font-bold text-sm transition ${status?.enabled ? 'bg-danger/10 text-danger hover:bg-danger/20' : 'bg-secondary text-white hover:opacity-90'} disabled:opacity-50`}
          >
            {status?.enabled ? 'إيقاف الربط' : 'تفعيل الربط'}
          </button>
        </div>
        {status && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <div className="text-xs text-slate-500">أجهزة مربوطة</div>
              <div className="font-bold">{status.devices.filter(d => !d.revoked).length}</div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <div className="text-xs text-slate-500">عمليات في الطابور</div>
              <div className="font-bold">{status.pendingOps}</div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <div className="text-xs text-slate-500">تعارضات للمراجعة</div>
              <div className="font-bold">{status.conflicts.length}</div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <div className="text-xs text-slate-500">مطابقة المخزون</div>
              <div className={`font-bold ${status.stock?.ok ? 'text-accent' : 'text-danger'}`}>
                {status.stock?.ok ? 'مطابق' : `${status.stock?.mismatched?.length || 0} صنف مختلف`}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* كود الربط */}
      {status?.listening && (
        <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-5">
          <div className="flex items-center gap-2 mb-3">
            <QrCode className="w-5 h-5 text-secondary" />
            <h2 className="font-bold">كود ربط لمرة واحدة</h2>
          </div>
          {pairing ? (
            <div className="flex flex-col md:flex-row items-center gap-6">
              <img src={pairing.qrDataUrl} alt="QR" className="w-48 h-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-2" />
              <div className="space-y-2 text-sm">
                <div>امسح الكود بكاميرا الموبايل من جوه التطبيق.</div>
                <div className="text-3xl font-mono font-bold tracking-widest">{pairing.code}</div>
                <div className="text-slate-500">
                  {secondsLeft > 0 ? `صالح ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')} — ولمرة واحدة.` : 'انتهت صلاحيته — اطلب كود جديد.'}
                </div>
                <button onClick={newCode} disabled={busy} className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-bold flex items-center gap-2">
                  <RefreshCw className="w-4 h-4" /> كود جديد
                </button>
              </div>
            </div>
          ) : (
            <button onClick={newCode} disabled={busy} className="px-4 py-2.5 rounded-xl bg-secondary text-white text-sm font-bold flex items-center gap-2">
              <QrCode className="w-4 h-4" /> توليد كود ربط
            </button>
          )}
        </div>
      )}

      {/* الأجهزة */}
      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-5">
        <h2 className="font-bold mb-3">الأجهزة</h2>
        {(!status || status.devices.length === 0) ? (
          <p className="text-sm text-slate-500">مفيش أجهزة مربوطة.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500">
                <tr className="text-right">
                  <th className="py-2">الجهاز</th><th>العنوان</th><th>آخر ظهور</th><th>آخر عملية وصلت</th><th>آخر عملية اتطبقت</th><th></th>
                </tr>
              </thead>
              <tbody>
                {status.devices.map((d) => (
                  <tr key={d.id} className="border-t border-slate-100 dark:border-slate-700">
                    <td className="py-2 font-medium">{d.label}{d.revoked && <span className="text-xs text-danger mr-2">(ملغي)</span>}</td>
                    <td className="text-xs text-slate-500">{d.pairedIp || '—'}</td>
                    <td className="text-xs text-slate-500">{d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString('ar-EG') : '—'}</td>
                    <td className="text-xs">{d.lastSeq}</td>
                    <td className="text-xs">{d.appliedSeq}</td>
                    <td>
                      {!d.revoked && (
                        <button onClick={() => revoke(d)} className="text-danger text-xs flex items-center gap-1 hover:underline">
                          <Trash2 className="w-3.5 h-3.5" /> إلغاء
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* العمليات اللي وقفت */}
      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-5" data-sync-failed="1">
        <div className="flex items-center gap-2 mb-3">
          <AlertTriangle className="w-5 h-5 text-red-500" />
          <h2 className="font-bold">عمليات من الموبايل ما اتطبقتش</h2>
        </div>
        {failedOps.length === 0 ? (
          <p className="text-sm text-slate-500 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-accent" /> مفيش عملية واقفة.</p>
        ) : (
          <div className="space-y-3">
            {failedOps.map((o) => (
              <div key={o.opId} className="rounded-xl border border-red-300/60 bg-red-50 dark:bg-red-900/10 p-3 text-sm" data-sync-failed-op={o.opId}>
                <div className="font-bold">
                  {o.kind === 'invoice' ? 'فاتورة' : o.kind}{o.invoiceNumber ? ` · ${o.invoiceNumber}` : ''} — محاولات: {o.attempts}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">{o.reason || 'السبب مش مسجّل'}</div>
                <button
                  onClick={() => retry(o.opId)}
                  disabled={busy}
                  data-sync-retry={o.opId}
                  className="mt-2 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-xs font-bold flex items-center gap-1"
                >
                  أعد المحاولة
                </button>
              </div>
            ))}
            <button onClick={() => retry()} disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold">
              أعد محاولة الكل
            </button>
          </div>
        )}
      </div>

      {/* التعارضات */}
      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 p-5">
        <div className="flex items-center gap-2 mb-3">
          <AlertTriangle className="w-5 h-5 text-amber-500" />
          <h2 className="font-bold">تعارضات محتاجة مراجعة</h2>
        </div>
        {(!status || status.conflicts.length === 0) ? (
          <p className="text-sm text-slate-500 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-accent" /> مفيش تعارض مفتوح.</p>
        ) : (
          <div className="space-y-3">
            {status.conflicts.map((c) => (
              <div key={c.id} className="rounded-xl border border-amber-300/60 bg-amber-50 dark:bg-amber-900/10 p-3 text-sm">
                <div className="font-bold">{c.message}</div>
                <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  {c.entity === 'product' ? 'صنف' : 'عميل'} · الحقل: {FIELD_LABEL[c.field] || c.field} · الكسبان: {c.winner === 'remote' ? 'الموبايل' : 'الكمبيوتر'}
                </div>
                <div className="text-xs mt-1">
                  الكمبيوتر: <span className="font-mono">{c.localValue || '—'}</span> ({c.localAt ? new Date(c.localAt).toLocaleString('ar-EG') : '—'})
                  {' · '}
                  الموبايل: <span className="font-mono">{c.remoteValue || '—'}</span> ({c.remoteAt ? new Date(c.remoteAt).toLocaleString('ar-EG') : '—'})
                </div>
                <button onClick={() => review(c)} className="mt-2 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-xs font-bold flex items-center gap-1">
                  <ClipboardCheck className="w-3.5 h-3.5" /> راجعت
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="text-xs text-slate-500 leading-6">
        الحماية: السيرفر بيربط على عنوان شبكة المحل بس، وكل طلب محتاج رمز جهاز مربوط ومن نفس عنوانه.
        الرمز بيمشي على الواي فاي بدون تشفير — خلي شبكة المحل WPA2 بباسورد مش متشارك.
      </p>
    </div>
  );
}
