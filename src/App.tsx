import React, { useState, lazy, Suspense, Component, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './store/AppContext';
import { getLoadStage, onLoadStage } from './db/storage';
import { licenseGateLocked, nextStartupLockDecision, TRIAL_ENDED_BAR_TEXT, trialExpiredLock } from './lib/licenseUi';
import Layout from './components/Layout';
import SplashScreen from './components/SplashScreen';
import Dashboard from './pages/Dashboard';
import Customers from './pages/Customers';
import Products from './pages/Products';
import Invoices from './pages/Invoices';
import NewInvoice from './pages/NewInvoice';
import Representatives from './pages/Representatives';
import Reports from './pages/Reports';
import Profits from './pages/Profits';
import Settings from './pages/Settings';
import Sync from './pages/Sync';
import CustomerReturns from './pages/CustomerReturns';
import CustomerStatement from './pages/CustomerStatement';
import EditInvoice from './pages/EditInvoice';
import RepPayments from './pages/RepPayments';
import StockReceipts from './pages/StockReceipts';
import Collections from './pages/Collections';
import Expenses from './pages/Expenses';
import RepresentativeReturns from './pages/RepresentativeReturns';
import RepresentativeStatement from './pages/RepresentativeStatement';
import Rewards from './pages/Rewards';
import { SavingGate } from './components/SavingGate';
import { ItemsGate } from './components/ItemsGate';
import * as licenseLockMod from './lib/licenseLock';
const AIAssistant = lazy(() => import('./pages/AIAssistant'));

declare global {
  interface Window {
    electronAPI?: {
      desktopUpdates?: import('./lib/desktopUpdates').DesktopUpdates;
      getMachineId: () => Promise<string>;
      getAppPath: () => Promise<string>;
      getUserDataPath: () => Promise<string>;
      saveFileDialog: (options: any) => Promise<any>;
      openFileDialog: (options: any) => Promise<any>;
      openExternal: (url: string) => Promise<any>;
      dbInitStatus?: () => Promise<{ ok: boolean; error?: string | null }>;
      dbLoad: () => Promise<{ success: boolean; data?: any; error?: string }>;
      dbSave: (data: any) => Promise<{ success: boolean; error?: string }>;
      dbNextInvoiceNumber?: () => Promise<{ success: boolean; number?: string; error?: string }>;
      dbIntegrityReport?: () => Promise<{ success: boolean; integrityOk?: boolean; foreignKeysOk?: boolean; foreignKeyOrphans?: any[]; relationsCheckedDocs?: number; relationsUnmeasured?: any[]; error?: string }>;
      dbExportJson: (opts?: any) => Promise<{ success: boolean; data?: string; error?: string }>;
      dbExportJsonFile?: (opts?: any) => Promise<any>;
      dbImportJsonFile?: (opts?: any) => Promise<any>;
      dbImportJson: (json: string) => Promise<{ success: boolean; message?: string; warnings?: string[]; summary?: any }>;
      dbDismissMigrationNotice?: () => Promise<{ success: boolean; error?: string }>;
      authVerifyProfitPassword?: (password: string) => Promise<{ success: boolean; valid: boolean; hasPassword: boolean; error?: string }>;
      authSetProfitPassword?: (oldPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string; hasProfitPassword?: boolean; recoveryCode?: string; hasRecoveryCode?: boolean }>;
      authRegenerateProfitRecovery?: (password: string) => Promise<any>;
      authResetProfitRecoveryCode?: (code: string, newPassword: string) => Promise<any>;
      authResetProfitDeveloperCode?: (token: string, newPassword: string) => Promise<any>;
      authProfitRecoveryDevice?: () => Promise<any>;
      authClearAllData?: (password: string, opts?: any) => Promise<{ success: boolean; data?: any; error?: string; safetyCopyPath?: string }>;
      onRequestFlushBeforeClose?: (callback: () => void) => () => void;
      notifyFlushComplete?: () => void;
      backupConfigGet?: () => Promise<any>;
      backupConfigUpdate?: (patch: any) => Promise<any>;
      backupConfigChooseFolder?: () => Promise<any>;
      backupConfigSetEnabled?: (enabled: boolean) => Promise<any>;
      backupSetAutoPassword?: (password: string, enableEncryption: boolean) => Promise<any>;
      backupRunNow?: (uiPreferences?: any) => Promise<any>;
      backupListFolder?: () => Promise<any>;
      backupExportArchive?: (options?: any) => Promise<any>;
      backupPickFile?: () => Promise<{ canceled: boolean; filePath?: string }>;
      backupInspectArchive?: (filePath: string, password?: string, ownArchiveConfirmed?: boolean) => Promise<any>;
      backupRestoreArchive?: (options: any) => Promise<any>;
      onBackupProgress?: (callback: (payload: { step: string; progress: number; message: string }) => void) => () => void;
      dbPath: () => Promise<string | null>;
      licenseValidate: (code: string, machineId?: string) => Promise<{ valid: boolean; type?: string; expiresAt?: string; message: string }>;
      // ١٢ ديسمبر: قراءة الحافظة من العملية الرئيسية (navigator بترمي NotAllowedError في Electron)
      readClipboardText?: () => Promise<{ ok: boolean; text: string }>;
      writeClipboardText?: (text: string) => Promise<{ ok: boolean; error?: string }>;
      focusWindow?: () => Promise<boolean>;
      printToPdf?: () => Promise<any>;
      exportHtmlToPdf?: (html: string, suggestedFileName?: string) => Promise<any>;
      showMessageSync?: (message: string) => boolean;
      showConfirmSync?: (message: string) => boolean;
      aiVoiceStatus?: () => Promise<any>;
      aiVoiceDownloadModel?: () => Promise<any>;
      aiVoiceAvailable?: () => Promise<boolean>;
      aiTranscribeAudio?: (wavBase64: string) => Promise<string>;
      aiQueryStockMovements?: (params: { productId?: string; fromDate?: string; toDate?: string; limit?: number; offset?: number; exportAll?: boolean }) => Promise<{ success: boolean; totalCount?: number; rows?: any[]; error?: string; truncated?: boolean; truncationNotice?: string }>;
      aiQueryAuditLogs?: (params: { entity?: string; action?: string; fromDate?: string; toDate?: string; limit?: number; offset?: number; exportAll?: boolean }) => Promise<{ success: boolean; totalCount?: number; rows?: any[]; error?: string }>;
      onAiVoiceDownloadProgress?: (callback: (received: number, total: number) => void) => void;
    };
  }
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(err: Error) {
    return { error: err?.message || 'خطأ غير معروف' };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center p-8 bg-background text-slate-900 dark:text-slate-100" style={{ direction: 'rtl', fontFamily: 'Tahoma' }}>
          <div className="bg-surface rounded-2xl p-8 shadow-xl max-w-md space-y-4 border border-slate-200 dark:border-slate-600">
            <h2 className="text-xl font-bold">حدث خطأ في الواجهة</h2>
            <p className="text-red-500 dark:text-red-400 text-sm">{this.state.error}</p>
            <button className="bg-accent-bg text-white px-5 py-2.5 rounded-xl" onClick={() => location.reload()}>إعادة فتح البرنامج</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// قرار قفل التشغيل: بيتاخد مرة واحدة، ويفضل مع المكوّن لو اترسم من جديد.
let startupLockDecision: boolean | null = null;

export function LicenseGate({ children }: { children: React.ReactNode }) {
  const { licenseValid, trialDaysLeft, storageReady, storageError, retryLoadStorage, data } = useApp();
  const [loadStage, setLoadStage] = React.useState(getLoadStage());
  React.useEffect(() => onLoadStage(setLoadStage), []);
  const location = useLocation();
  if (storageError) {
    return (
      <div className="fixed inset-0 bg-primary dark:bg-slate-950 flex items-center justify-center p-6 z-50" style={{ direction: 'rtl' }}>
        <div className="bg-surface rounded-2xl p-8 max-w-lg text-center space-y-4 shadow-2xl border border-red-300 dark:border-red-700">
          <h2 className="text-xl font-bold text-red-600 dark:text-red-400">تعذّر فتح قاعدة البيانات المحمية</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            تم إيقاف التشغيل والكتابة مؤقتاً لحماية بياناتك من الفقد أو الاستبدال. تأكد من عدم فتح نسخة أخرى من البرنامج أو إغلاق البرنامج وإعادة تشغيله.
          </p>
          <div className="bg-slate-100 dark:bg-slate-800 rounded-xl p-3 text-xs text-slate-700 dark:text-slate-300 font-mono text-left dir-ltr overflow-auto max-h-28">
            {storageError}
          </div>
          <div className="flex flex-wrap gap-3 justify-center pt-2">
            <button
              type="button"
              onClick={() => { retryLoadStorage(); }}
              className="bg-accent-bg text-white px-5 py-2.5 rounded-xl font-medium hover:bg-emerald-600 transition-colors"
            >
              إعادة المحاولة
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 px-5 py-2.5 rounded-xl font-medium"
            >
              إعادة تحميل الواجهة
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (!storageReady) {
    return (
      <div className="fixed inset-0 bg-primary dark:bg-slate-950 flex items-center justify-center z-50">
        <p className="text-white text-lg">{loadStage || 'جاري تحميل البيانات...'}</p>
      </div>
    );
  }
  // بند 7: الشريط يظهر لما الحالة نفسها مش valid — مش لما licenseValid تبقى false. كانت الشاشة
  // غير قابلة للوصول لمحل مدفوع لأن licenseValid بقى true من الصف، ورسالة «قراءة فقط» ما كانتش
  // تظهر أصلاً عند التعديل. وبند 27 اتنفّذ (حكم 22:24): الحفظ بيترفض فعلاً في طبقة البيانات،
  // فالشريط بيقول الحقيقة كاملة: البيانات سليمة، والتصدير شغال، والحفظ متوقف.
  // حكم 21:00: tampered مش قفل كامل — بياخد شريط ثابت فوق كل الشاشات (تحت)، مش شاشة بتحل محل
  // البرنامج. أي تحديث بيستبدل ملف من غير ما يجدّد البيان بيطلّع tampered على محل دافع، وممنوع
  // نخسّره فواتيره وتقاريره على سبب زي ده. القفل الكامل للحالتين اللي بتمنع العمل فعلاً:
  // expired، وneeds_reactivation بعد المهلة.
  const licenseState = data?.license?.state;
  // ١٢ ديسمبر: القرار في دالة نقية واحدة (`lib/licenseLock`) عشان يتقاس مباشرة.
  const lockInput = {
    state: licenseState,
    canWrite: data?.license?.canWrite,
    licenseValid: !!licenseValid,
    trialDaysLeft: Number(trialDaysLeft) || 0,
    activated: !!data?.license?.activated
  };
  // حارس item36-i6-evidence بيقيس السطر ده بالحرف: expired = القفل الكامل.
  // باقي الحالات (مهلة / إعادة تفعيل / صف مدفوع بلا كود) بتتحل في licenseLock بلا قفل كامل.
  const licenseBlocksWork = licenseState === 'expired' || licenseLockMod.licenseBlocksWork(lockInput);
  // الشريط: نص صادق، بلا أي صيغة قفل («قراءة فقط» ممنوعة لحد ما 27 ينفّذ canWrite)،
  // وبيبان على كل شاشة — بما فيها الإعدادات، لأنها أول شاشة محتاجة تشوفه.
  // الشريط في مسار التخطيط مش فوقه: عنصر ثابت فوق محتوى مالوش مساحة بيغطي الهيدر/القائمة.
  // أول عنصر في عمود، والمحتوى تحته في flex-1 — المحتوى بينزل لوحده بلا ما حد يعرف الارتفاع.
  // قرار المالك (١١/١٢): القفل عند بدء التشغيل بس. البرنامج الفاتح ما بيتقفلش في وش الموظف وهو
  // بيكتب فاتورة — التجربة اللي تخلص في نص الشغل بتخلّي الشاشة زي ما هي، والحفظ بيترفض بالرسالة.
  // ١٢ ديسمبر (قارئ K): ترخيص **دائم** في `needs_reactivation` (عتاد اتغيّر أو ساعة رجعت) كان
  // بيتقفل بالكامل لأن `licenseValid=false` و`trialDaysLeft=0` — والرسالة على نفس الشاشة بتقول
  // «الكتابة مسموحة ١٤ يوماً». مهلة الـ١٤ يوم معناها الشغل شغال: الحالة بتمنع القفل لوحدها،
  // والقفل بيرجع لما `canWrite` يبقى false (بعد المهلة).
  const locksWorkNow = licenseLockMod.locksWorkNow(lockInput);
  // القرار على مستوى الوحدة: لو المكوّن اترسم من جديد بعد ما التجربة خلصت، ما ينفعش القرار
  // يتاخد تاني ويقفل الشاشة في وش الموظف. القفل بيتقرر مرة واحدة في عمر التشغيل.
  // القفل ما بيبتديش أثناء التشغيل، والفتح بعد التفعيل بيحصل فوراً (عيب لحظة الدفع — ١٣ ديسمبر).
  startupLockDecision = nextStartupLockDecision(startupLockDecision, locksWorkNow);
  // حكم المالك 21 ديسمبر: انتهاء التجربة يقفل البرنامج كله فورًا، حتى لو كان مفتوحًا،
  // ولا تبقى صفحة مفتوحة إلا الإعدادات للتفعيل. مهلة إعادة تأكيد ترخيص مدفوع لا تتأثر.
  const trialLockNow = trialExpiredLock({
    activated: !!data?.license?.activated,
    licenseValid: !!licenseValid,
    trialDaysLeft: Number(trialDaysLeft) || 0,
  });
  const gateLocked = licenseGateLocked({
    startupLocked: startupLockDecision,
    activated: !!data?.license?.activated,
    licenseValid: !!licenseValid,
    trialDaysLeft: Number(trialDaysLeft) || 0,
  });
  const expiredWhileOpen = locksWorkNow && !gateLocked;

  const expiredBar = expiredWhileOpen ? (
    <div
      role="alert"
      data-license-expired-bar="1"
      className="sticky top-0 z-[60] bg-red-600 text-white text-sm px-4 py-2 text-center shadow-md font-bold"
      style={{ direction: 'rtl' }}
    >
      {TRIAL_ENDED_BAR_TEXT}
    </div>
  ) : null;
  const integrityBanner = licenseState === 'tampered' ? (
    <div
      role="status"
      className="sticky top-0 z-[60] bg-red-600 text-white text-sm px-4 py-2 text-center shadow-md"
      style={{ direction: 'rtl' }}
    >
      فشل فحص سلامة ملفات البرنامج. بياناتك سليمة ومقروءة، والتصدير والنسخة الاحتياطية شغالين من شاشة الإعدادات. الحفظ والتعديل متوقفين لحد ما تظبط الترخيص: أعد تثبيت البرنامج من المصدر الرسمي.
    </div>
  ) : null;
  // انتهاء التجربة حقيقة مستقلة عن سلامة الملفات: tampered ما بيعفيهاش. القفل الكامل لـexpired
  // وneeds_reactivation بعد المهلة وللتجربة المنتهية؛ وtampered لوحده ما بيقفلش أي شاشة (شريط بس).
  // حكم المالك 21 ديسمبر: بعد انتهاء التجربة/الترخيص لا صفحة مفتوحة إلا الإعدادات.
    if (gateLocked && location.pathname !== '/settings') {
    const gateHeading = trialLockNow
      ? 'انتهت الفترة التجريبية'
      : licenseState === 'expired'
      ? 'انتهت صلاحية الترخيص'
      : licenseState === 'needs_reactivation'
        ? 'الترخيص محتاج تفعيل تاني على الجهاز ده'
        : 'انتهت الفترة التجريبية / الترخيص';
    const gateBody = licenseState === 'expired'
        ? 'انتهت صلاحية الاستخدام. أرسل Machine ID للبائع واطلب كود التفعيل.'
        : licenseState === 'needs_reactivation'
          ? (data?.license?.stateMessage || 'بصمة الجهاز اتغيّرت. أرسل Machine ID الجديد للبائع واطلب كود تفعيل، وبياناتك موجودة زي ما هي.')
          : 'انتهت صلاحية الاستخدام. أرسل Machine ID للبائع واطلب كود التفعيل.';
    return (
      <div className={'fixed inset-0 bg-primary flex items-center justify-center p-6 z-50' + (integrityBanner ? ' pt-20' : '')}>
        {/* الشريط بيترسم جوه الشاشة الكاملة كمان: محل عنده تعديل + ترخيص منتهي لازم يشوف السببين. */}
        {integrityBanner && <div className="absolute top-0 inset-x-0">{integrityBanner}</div>}
        <div className="bg-surface rounded-2xl p-8 max-w-md text-center space-y-4 shadow-2xl border border-slate-200 dark:border-slate-600">
          <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100">{gateHeading}</h2>
          <p className="text-slate-600 dark:text-slate-300">{gateBody}</p>
          <div className="flex flex-wrap gap-3 justify-center">
            <a
              href="#/settings"
              className="inline-block bg-accent-bg text-white px-6 py-3 rounded-xl font-medium"
            >
              الذهاب لشاشة التفعيل
            </a>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="h-screen flex flex-col">
      {expiredBar}
      {integrityBanner}
      <div className="flex-1 min-h-0">{children}</div>
    </div>
  );
}

function AppRoutes() {
  return (
    <LicenseGate>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/products" element={<Products />} />
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/invoices/new" element={<SavingGate><NewInvoice /></SavingGate>} />
          <Route path="/representatives" element={<Representatives />} />
          <Route path="/reports" element={<ItemsGate label="التقارير"><Reports /></ItemsGate>} />
          <Route path="/profits" element={<ItemsGate label="الأرباح"><Profits /></ItemsGate>} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/rewards" element={<Rewards />} />
          <Route path="/sync" element={<Sync />} />
          <Route path="/customer-returns" element={<CustomerReturns />} />
          <Route path="/invoices/:id/edit" element={<ItemsGate label="تعديل الفاتورة" scope="invoice"><SavingGate><EditInvoice /></SavingGate></ItemsGate>} />
          <Route path="/rep-payments" element={<RepPayments />} />
          <Route path="/stock-receipts" element={<StockReceipts />} />
          <Route path="/collections" element={<Collections />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/customers/:id/statement" element={<ItemsGate label="كشف العميل" scope="customer"><CustomerStatement /></ItemsGate>} />
          <Route path="/representative-returns" element={<RepresentativeReturns />} />
          <Route path="/representatives/:id/statement" element={<RepresentativeStatement />} />
          <Route
            path="/ai-assistant"
            element={
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-64 text-sm text-slate-400">
                    جارٍ تحضير المساعد الذكي...
                  </div>
                }
              >
                <ItemsGate label="المساعد"><AIAssistant /></ItemsGate>
              </Suspense>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </LicenseGate>
  );
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);

  return (
    <ErrorBoundary>
      <AppProvider>
        {showSplash && <SplashScreen onFinish={() => setShowSplash(false)} />}
        {!showSplash && <AppRoutes />}
      </AppProvider>
    </ErrorBoundary>
  );
}
