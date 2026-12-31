import { damagedInvoicesNotice, damagedNonInvoiceNotice } from '../lib/arabicCount';
import { useState, useEffect } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import { MessageCircle, Facebook, X, Copy, Check, ExternalLink, ArrowRight, AlertTriangle, ReceiptText, UserRound } from 'lucide-react';
import facebookPageImg from '../assets/brand/facebook-page.png';
import { useApp } from '../store/AppContext';
import { setCurrentShopCurrency } from '../lib/utils';
import { requireFlushedBefore } from '../lib/flushGate';
import { appAlert, appConfirm } from '../lib/dialogs';

const WHATSAPP_NUMBER_DISPLAY = '01037235921';
const FACEBOOK_PAGE_NAME = 'برنامج Barnamgak';
const FACEBOOK_PAGE_URL = 'https://www.facebook.com/share/1BVcf9gnmD/';

export default function Layout() {
  const [tempCleanupDismissed, setTempCleanupDismissed] = useState(false);
  const [customerRelinkDismissed, setCustomerRelinkDismissed] = useState(false);
  const [openCapacityDismissed, setOpenCapacityDismissed] = useState(false);
  const { data, saveError, saveErrorRetryable, saveNotice, invoiceSeqNotice, acknowledgeInvoiceSeqNotice, retrySaveStorage, dismissSaveError, dismissSaveNotice, dismissMigrationNotice, restoreBackupNotice, dismissRestoreBackupNotice } = useApp();
  setCurrentShopCurrency(data.settings?.currency);
  const navigate = useNavigate();
  const [showAbout, setShowAbout] = useState(false);
  // D2: إقرار الختم المعلّق بكلمة سر الأرباح من التنبيه نفسه.
  const [sealPassword, setSealPassword] = useState('');
  const [sealBusy, setSealBusy] = useState(false);
  const [sealMessage, setSealMessage] = useState('');
  const [sealDone, setSealDone] = useState(false);
  const [safeBackupBusy, setSafeBackupBusy] = useState(false);
  // زر نسخة الوضع الآمن: باب نسخ كامل — تحذير غير المشفر، بوابة مزامنة
  // (نجاح + طابور فارغ)، فحص نتيجة، ✓ بعد نجاح فعلي فقط، وضغط متكرر ممنوع.
  const handleSafeModeBackup = async () => {
    if (safeBackupBusy) return;
    const api = (window as any).electronAPI;
    if (!api?.backupExportArchive) {
      appAlert('تعذّر أخذ النسخة الاحتياطية في الوضع الآمن: قناة النسخ غير متاحة في هذا التشغيل — لم تُكتب نسخة ولم تظهر علامة نجاح.');
      return;
    }
    if (!appConfirm('تحذير: نسخة كاملة غير مشفرة تشمل كل شيء — التكاليف والأرباح وكود التفعيل وكلمة سر البرنامج وتوكنات الربط. أي حد ياخد الملف يقدر يقرأها. متأكد؟')) return;
    setSafeBackupBusy(true);
    try {
      const gate = await requireFlushedBefore('النسخ الاحتياطي');
      if (!gate.ok) { appAlert(gate.message); return; }
      const res = await api.backupExportArchive({});
      if (res?.canceled) return;
      if (!res?.success) {
        appAlert('تعذّر أخذ النسخة الاحتياطية في الوضع الآمن: ' + (res?.error || 'سبب غير معروف') + ' — لم تُكتب نسخة ولم تظهر علامة نجاح.');
        return;
      }
      const tc = res.manifest?.tableCounts || {};
      appAlert(
        `✓ نجح التصدير: اتعملت النسخة الاحتياطية من قاعدة البيانات في الوضع الآمن ونجح فحصها بعد الكتابة (بصمات SHA-256)\n` +
        `المسار: ${res.filePath || ''}\n` +
        `عملاء: ${tc.customers || 0} | أصناف: ${tc.products || 0} | فواتير: ${tc.invoices || 0}`
      );
    } catch (e: any) {
      appAlert('تعذّر أخذ النسخة الاحتياطية في الوضع الآمن: ' + String((e && e.message) || e || 'سبب غير معروف') + ' — لم تُكتب نسخة ولم تظهر علامة نجاح.');
    } finally {
      setSafeBackupBusy(false);
    }
  };
  const acknowledgeSeal = async () => {
    if (sealBusy) return;
    setSealBusy(true);
    setSealMessage('');
    try {
      const res = await (window as any).electronAPI?.dbAcknowledgePendingSeal?.(sealPassword);
      if (res?.success) {
        setSealDone(true);
        setSealPassword('');
        setSealMessage('تم تأكيد الختم — الحفظ اشتغل.');
        window.setTimeout(() => window.location.reload(), 600);
      } else if (res?.needsSetup) {
        setSealMessage('عيّن كلمة مرور الأرباح أولاً من صفحة الأرباح.');
      } else {
        setSealMessage(String(res?.error || 'تعذّر تأكيد الختم.'));
      }
    } catch {
      setSealMessage('تعذّر تأكيد الختم.');
    } finally {
      setSealBusy(false);
    }
  };
  const [aboutView, setAboutView] = useState<'main' | 'facebook'>('main');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const unlock = () => {
      document.body.style.pointerEvents = 'auto';
      document.documentElement.style.pointerEvents = 'auto';
    };
    window.addEventListener('focus', unlock);
    document.addEventListener('click', unlock, true);
    return () => {
      window.removeEventListener('focus', unlock);
      document.removeEventListener('click', unlock, true);
    };
  }, []);

  const closeAbout = () => {
    setShowAbout(false);
    setAboutView('main');
    setCopied(false);
  };

  const handleCopyWhatsapp = async () => {
    try {
      await navigator.clipboard.writeText(WHATSAPP_NUMBER_DISPLAY);
    } catch {
      // بديل احتياطي في حال عدم توفر Clipboard API
      const el = document.createElement('textarea');
      el.value = WHATSAPP_NUMBER_DISPLAY;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      document.body.removeChild(el);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // h-full مش h-screen: مع شريط السلامة الغلاف عمود (شريط + flex-1)، والـ100vh جوه صندوق أقصر
  // من الشاشة بيعمل سكرول مزدوج. المحتوى بياخد اللي فاضل من العمود.
  return (
    <div className="flex h-full overflow-hidden bg-background">
      {/* ترتيب الـTab = ترتيب الـDOM، والشريط الجانبي فيه ١٤ رابط كانوا أول ١٤ وقفة Tab
          قبل أي خانة في الشاشة (فاتورة بيع: ٢٠ ضغطة للوصول لخانة الصنف). الشريط اتنقل
          آخر الـDOM و«order-last» على عمود المحتوى بيرجّعه مكانه على الشاشة زي ما هو،
          فالروابط لسه بتوصل بالكيبورد — بس بعد حقول الشاشة مش قبلها. */}
      <div className="order-last flex-1 flex flex-col overflow-hidden min-w-0">
        <TopBar />
        {saveError && (
          <div className="bg-red-50 dark:bg-red-950/70 border-b border-red-200 dark:border-red-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400" />
              <span className="whitespace-normal break-words leading-relaxed font-medium">تعذّر حفظ آخر تعديل في قاعدة البيانات: {saveError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {saveErrorRetryable && (
                <button
                  type="button"
                  onClick={() => { retrySaveStorage(); }}
                  className="px-3 py-1 rounded-lg bg-red-600 text-white hover:bg-red-700 font-medium"
                >
                  إعادة محاولة الحفظ
                </button>
              )}
              <button type="button" onClick={dismissSaveError} className="p-1 rounded hover:bg-red-200/50 dark:hover:bg-red-800/40" title="إخفاء مؤقت">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {/* ٤٢(ج): الاستعادة ما بترجّعش إعداد النسخ الاحتياطي — بنقولها بعد أي استعادة،
            بزرار واحد يفتح الإعداد. الإعداد نفسه ما بيتغيّرش من هنا؛ القرار للمالك. */}
        {restoreBackupNotice && (
          <div
            data-restore-backup-notice="1"
            className="tint-amber bg-amber-50 dark:bg-amber-950/70 border-b border-amber-300 dark:border-amber-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="whitespace-normal break-words leading-relaxed font-medium">
                {restoreBackupNotice.text.split('\n').map((line, i) => (
                  <span key={i} className={i === 0 ? 'block' : 'block mt-1'}>{line}</span>
                ))}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  navigate('/settings');
                  // الصفحة طويلة، والقسم في وسطها — بننزل عليه بعد ما الصفحة تتركّب.
                  window.setTimeout(() => {
                    document.getElementById('backup-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 120);
                }}
                className="px-3 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-medium"
              >
                افتح إعداد النسخ
              </button>
              <button
                type="button"
                onClick={dismissRestoreBackupNotice}
                className="p-1 rounded hover:bg-amber-200/50 dark:hover:bg-amber-800/40"
                title="إخفاء"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {Array.isArray((data as any).damagedInvoiceIds) && (data as any).damagedInvoiceIds.length > 0 && (
          <div className="tint-amber bg-amber-50 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="whitespace-normal break-words leading-relaxed font-medium">
                {damagedInvoicesNotice((data as any).damagedInvoiceIds.length)}
                {Number((data as any).damagedNonInvoiceCount) > 0 && (
                  <span className="block mt-1" data-damaged-non-invoice="1">
                    {damagedNonInvoiceNotice(Number((data as any).damagedNonInvoiceCount))}
                  </span>
                )}
              </span>
            </div>
          </div>
        )}
        {saveNotice && (
          <div className="tint-amber bg-amber-50 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="whitespace-normal break-words leading-relaxed font-medium">{saveNotice}</span>
            </div>
            <button
              type="button"
              onClick={dismissSaveNotice}
              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-medium shrink-0"
            >
              فهمت
            </button>
          </div>
        )}
        {/* ص13: قاعدة أخرى على الجهاز نفسه في حساب ويندوز آخر — تُقال في الشريط، لا تُترك للاكتشاف. */}
        {(data as any).otherProfileNotice && (
          <div className="bg-sky-50 dark:bg-sky-950/60 border-b border-sky-300 dark:border-sky-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-sky-900 dark:text-sky-100">
            <div className="flex items-center gap-2 min-w-0">
              <UserRound className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-300" />
              <span className="whitespace-normal break-words leading-relaxed font-medium">{(data as any).otherProfileNotice.message}</span>
            </div>
          </div>
        )}
        {/* إشعار عدّاد الفواتير: لون وأيقونة مختلفان عن لافتة الحفظ العادية، حتى لا يتعلّم المحل
            أن يضغط «فهمت» على كل شريط أصفر بالانعكاس. السلوك كما هو: لا يُمحى إلا بإقراره. */}
        {invoiceSeqNotice && (
          <div className="bg-rose-50 dark:bg-rose-950/60 border-b-2 border-rose-400 dark:border-rose-700 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-900 dark:text-rose-100">
            <div className="flex items-center gap-2 min-w-0">
              <ReceiptText className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-300" />
              <span className="whitespace-normal break-words leading-relaxed font-semibold">{invoiceSeqNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => { void acknowledgeInvoiceSeqNotice(); }}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white hover:bg-rose-700 font-medium shrink-0"
            >
              فهمت
            </button>
          </div>
        )}
        {(data as any).safeMode && (
          <div className="bg-rose-50 dark:bg-rose-950/70 border-b border-rose-200 dark:border-rose-800 px-4 py-3 flex items-center justify-between gap-3 text-sm text-rose-900 dark:text-rose-100">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-5 h-5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span className="font-semibold">{(data as any).safeMode.message}</span>
            </div>
            <button
              type="button"
              disabled={safeBackupBusy}
              onClick={() => { void handleSafeModeBackup(); }}
              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 font-medium shrink-0 disabled:opacity-50"
            >
              {safeBackupBusy ? 'جارٍ أخذ النسخة…' : 'نسخة احتياطية الآن'}
            </button>
          </div>
        )}
        {data.openCapacityNotice && data.openCapacityNotice.message && !openCapacityDismissed && (
          <div className="tint-amber bg-amber-50 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-100">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate font-medium">{data.openCapacityNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setOpenCapacityDismissed(true)}
              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-medium shrink-0"
            >
              فهمت
            </button>
          </div>
        )}
        {data.tempCleanupNotice && !tempCleanupDismissed && (
          <div className="bg-sky-50 dark:bg-sky-950/70 border-b border-sky-200 dark:border-sky-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-sky-900 dark:text-sky-100">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" />
              <span className="truncate font-medium">{data.tempCleanupNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setTempCleanupDismissed(true)}
              className="px-2.5 py-1 rounded-lg bg-sky-600 text-white hover:bg-sky-700 font-medium shrink-0"
            >
              حسناً
            </button>
          </div>
        )}
        {/* PC-031/PC-027 (قرار ١٤ ديسمبر): القاعدة اتعدّلت من برّه البرنامج — تحذير ظاهر،
            والحفظ متوقف لحد ما المحل يراجع. */}
        {(data as any).externalModification && !sealDone && (
          <div className="tint-red bg-red-50 dark:bg-red-950/70 border-b border-red-200 dark:border-red-800 px-4 py-2.5 flex flex-wrap items-center gap-3 text-xs text-red-800 dark:text-red-200" data-external-modification="1">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400" />
              <span className="font-medium">
                {(data as any).externalModification.pendingSeal
                  ? 'ختم القاعدة معلّق — الحفظ متوقف. أكّد بكلمة سر الأرباح لو البيانات دي بتاعتك.'
                  : 'البيانات اتعدّلت من برّه البرنامج — الحفظ متوقف. استرجع نسخة احتياطية.'}
              </span>
            </div>
            {(data as any).externalModification.pendingSeal && (
              <span className="flex items-center gap-2">
                <input
                  type="password"
                  value={sealPassword}
                  onChange={e => setSealPassword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void acknowledgeSeal(); }}
                  placeholder="كلمة سر الأرباح"
                  aria-label="كلمة سر الأرباح"
                  className="px-2.5 py-1 rounded-lg border border-red-300 dark:border-red-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  data-acknowledge-seal="1"
                  disabled={sealBusy || !sealPassword}
                  onClick={() => void acknowledgeSeal()}
                  className="px-3 py-1 rounded-lg bg-red-600 text-white hover:bg-red-700 font-medium disabled:opacity-50"
                >
                  تأكيد الختم
                </button>
              </span>
            )}
            {sealMessage && <span role="alert" className="font-medium">{sealMessage}</span>}
          </div>
        )}
        {sealDone && sealMessage && (
          <div className="bg-emerald-50 dark:bg-emerald-950/70 border-b border-emerald-200 dark:border-emerald-800 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 font-medium">
            {sealMessage}
          </div>
        )}
        {/* ١٥ ديسمبر: مستند بمعرّف عميل مش موجود كان بيسقط من الرصيد بلا تحذير. اللي معرّفه مش
            موجود بيتطابق بالاسم، واللي اسمه مش موجود كمان بيتسمّى هنا — مش صفراً. */}
        {(data as any).customerRelinkNotice && !customerRelinkDismissed && (
          <div className="tint-amber bg-amber-50 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200" data-testid="customer-relink-notice">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate font-medium">{String((data as any).customerRelinkNotice.message || '')}</span>
            </div>
            <button
              type="button"
              onClick={() => setCustomerRelinkDismissed(true)}
              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-medium shrink-0"
            >
              فهمت
            </button>
          </div>
        )}
        {data.migrationNotice && data.migrationNotice.count > 0 && (
          <div className="tint-amber bg-amber-50 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate font-medium">
                تنبيه ترقية البيانات: تم تعديل {data.migrationNotice.count} رقم فاتورة مكرر تلقائياً بصيغة LEGACY- لمنع التضارب (التفاصيل مسجلة في سجل التدقيق).
              </span>
            </div>
            <button
              type="button"
              onClick={() => { void dismissMigrationNotice(); }}
              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-medium shrink-0"
            >
              فهمت
            </button>
          </div>
        )}
        {/* ١٢ ديسمبر (مراجعة 1.7.33): الشريط السفلي كان بيغطي آخر صف أزرار في لوحة التحكم
            (التقارير/فاتورة جديدة). مساحة تحت المحتوى بقدر الشريط عشان ما يغطيش حاجة. */}
        <main className="flex-1 overflow-y-auto p-6 pb-16 animate-fade-in">
          <Outlet />
        </main>
        {/* شريط سفلي */}
        <footer className="shrink-0 border-t border-slate-200 dark:border-slate-700 px-4 py-2 flex items-center justify-end bg-surface/80">
          <button
            type="button"
            onClick={() => setShowAbout(true)}
            className="group relative text-xs sm:text-sm text-slate-500 dark:text-slate-400 hover:text-secondary transition-colors"
          >
            <span className="relative z-10">
              Developed by{' '}
              <span className="font-bold text-cyan-500 dark:text-cyan-400 raqnova-glow">Raqnova</span>
            </span>
            <span className="raqnova-ray pointer-events-none absolute inset-0 overflow-hidden rounded" aria-hidden />
          </button>
        </footer>
      </div>

      <Sidebar />

      {showAbout && (
        <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4" onClick={closeAbout}>
          <div
            className="bg-surface rounded-2xl p-6 w-full max-w-sm shadow-2xl border border-slate-200 dark:border-slate-600 relative"
            onClick={e => e.stopPropagation()}
          >
            <button type="button" onClick={closeAbout} className="absolute left-3 top-3 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700">
              <X className="w-5 h-5 text-slate-400" />
            </button>

            {aboutView === 'main' && (
              <div className="flex flex-col items-center text-center space-y-4 pt-2">
                <img src="./raqnova-logo.png" alt="Raqnova" className="w-28 h-28 object-contain" />
                <div>
                  <h3 className="text-xl font-bold text-cyan-500 dark:text-cyan-400">Raqnova</h3>
                  <p className="text-xs text-slate-500 mt-1">Smart Software Solutions</p>
                </div>

                <button
                  type="button"
                  onClick={handleCopyWhatsapp}
                  className="flex items-center gap-2 w-full justify-center bg-emerald-500 hover:bg-emerald-600 text-white py-2.5 rounded-xl font-medium transition-colors"
                >
                  {copied ? <Check className="w-5 h-5" /> : <MessageCircle className="w-5 h-5" />}
                  <span>{copied ? 'تم نسخ الرقم' : WHATSAPP_NUMBER_DISPLAY}</span>
                  {!copied && <Copy className="w-4 h-4 opacity-80" />}
                </button>

                <button
                  type="button"
                  onClick={() => setAboutView('facebook')}
                  className="flex items-center gap-2 w-full justify-center bg-blue-600 hover:bg-blue-700 text-white py-2.5 rounded-xl font-medium transition-colors"
                >
                  <Facebook className="w-5 h-5" />
                  فيسبوك
                </button>
              </div>
            )}

            {aboutView === 'facebook' && (
              <div className="flex flex-col items-center text-center space-y-4 pt-2">
                <button
                  type="button"
                  onClick={() => setAboutView('main')}
                  className="self-start flex items-center gap-1 text-xs text-slate-400 hover:text-secondary -mt-1"
                >
                  <ArrowRight className="w-3.5 h-3.5" /> رجوع
                </button>

                <div className="w-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-600 bg-gradient-to-b from-blue-50 to-white dark:from-slate-800 dark:to-slate-800">
                  <div className="h-14 bg-gradient-to-l from-blue-600 to-blue-500" />
                  <div className="px-5 pb-5 -mt-9 flex flex-col items-center">
                    <img
                      src={facebookPageImg}
                      alt={FACEBOOK_PAGE_NAME}
                      className="w-20 h-20 rounded-full border-4 border-white dark:border-slate-800 object-cover shadow-lg"
                    />
                    <h4 className="mt-3 font-bold text-slate-800 dark:text-slate-100">{FACEBOOK_PAGE_NAME}</h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1">
                      <Facebook className="w-3.5 h-3.5 text-blue-600" /> صفحة فيسبوك رسمية
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.electronAPI?.openExternal) {
                          void window.electronAPI.openExternal(FACEBOOK_PAGE_URL);
                        }
                      }}
                      className="mt-4 flex items-center gap-2 w-full justify-center bg-blue-600 hover:bg-blue-700 text-white py-2.5 rounded-xl font-medium transition-colors"
                    >
                      <ExternalLink className="w-4 h-4" />
                      زيارة الصفحة
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
