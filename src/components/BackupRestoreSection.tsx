import { toAmount } from '../lib/amounts';
import { useWriteForm } from '../lib/useWriteForm';
import { useState, useEffect, useCallback } from 'react';
import {
  Download, Upload, FolderOpen, Clock, PlayCircle, ShieldCheck,
  Lock, Unlock, AlertTriangle, CheckCircle2, RefreshCw, HardDrive,
  FileArchive, Eye, EyeOff, X
} from 'lucide-react';
import { useApp } from '../store/AppContext';
import { exportToJSONAsync, exportJsonFileAsync, flushToSqlite, importFromJSONAsync, absentTablesInImportJson, importPreview, WEB_JSON_MAX_BYTES } from '../db/storage';
import { todayLocalDate } from '../lib/utils';
import { hasUnsavedWork } from '../lib/unsavedWork';
import { requireFlushedBefore } from '../lib/flushGate';
import { collectUiPreferences } from '../lib/uiPreferencesSync';
import { appAlert, appConfirm } from '../lib/dialogs';
import { futureDatesWarning, invalidDatesMessage, ancientDatesWarning } from '../lib/importDates';
import { restoreSuccessMessage, restoreWarningLines, restoreUnsavedWorkQuestion, 
  restoreDateWarning,
  restoreDeletionWords,
  restoreWarningsNotice,
  postRestoreRemovedNotice,
  safetyCopyOnlyWayBack,
  noSafetyCopyWarning,
  restoreFailureMessage
} from '../lib/restoreDisclosure';

interface BackupConfig {
  backupPath: string;
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  scheduledTime: string;
  retentionCount: 7 | 15 | 30;
  backupBeforeRestore: boolean;
  backupBeforeMigrate: boolean;
  lastBackupDate: string;
  lastBackupAt: string;
  lastBackupFile: string;
  lastBackupOk: boolean | null;
  lastBackupStale?: boolean | null;
  lastBackupStatus: string;
  lastError: string;
  nextScheduledText?: string;
  folderCount?: number;
  folderTotalSizeBytes?: number;
  encryptAutoBackup?: boolean;
  hasAutoBackupPassword?: boolean;
  safeStorageAvailable?: boolean;
}

interface BackupFileEntry {
  name: string;
  filePath: string;
  sizeBytes: number;
  modifiedAt: string;
  format: 'agpbackup' | 'legacy-json';
  isAuto: boolean;
  /** ملاحظات النسخة نفسها (روابط مندوبين اتفضّت فيها) — تُقرأ من ملف صغير جنب الأرشيف */
  notes?: { warnings: string[] };
}

function formatBytesAr(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 بايت';
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

function formatDateTimeAr(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('ar-EG', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  });
}

export default function BackupRestoreSection({ exportOnly = false }: { exportOnly?: boolean } = {}) {
  const submitWrite = useWriteForm();
  const { darkMode, applyRestoredState, data } = useApp();
  const isElectron = typeof window !== 'undefined' && !!window.electronAPI?.backupExportArchive;
  // بوابة كل باب يقرأ القاعدة/يكتب فيها: مزامنة ناجحة وطابور فارغ فعلاً،
  // وإلا رفض مسمّى بالباب والسبب بلا علامة نجاح (flushGate).
  const flushGate = async (doorPhrase: string): Promise<boolean> => {
    const gate = await requireFlushedBefore(doorPhrase, flushToSqlite);
    if (!gate.ok) appAlert(gate.message);
    return gate.ok;
  };

  const [config, setConfig] = useState<BackupConfig | null>(null);
  const [folderFiles, setFolderFiles] = useState<BackupFileEntry[]>([]);
  const [safetyFiles, setSafetyFiles] = useState<BackupFileEntry[]>([]);
  const [showFolderList, setShowFolderList] = useState(false);

  const [busy, setBusy] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ progress: number; message: string } | null>(null);

  // نافذة إعداد كلمة مرور التصدير
  const [showExportModal, setShowExportModal] = useState(false);
  const [useEncryption, setUseEncryption] = useState(true); // R-078 التشفير افتراضي
  const [archiveMode, setArchiveMode] = useState<'full' | 'sanitized'>('full');
  const [exportPassword, setExportPassword] = useState('');
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState('');
  const [showExportPwd, setShowExportPwd] = useState(false);

  // نافذة طلب كلمة مرور فك التشفير + نافذة المعاينة قبل الاستعادة
  const [pendingRestorePath, setPendingRestorePath] = useState('');
  const [needsPasswordModal, setNeedsPasswordModal] = useState(false);
  const [restorePassword, setRestorePassword] = useState('');
  const [showRestorePwd, setShowRestorePwd] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  // رسالة فشل الاستعادة ظاهرة في القسم (عرض بس).
  const [restoreError, setRestoreError] = useState('');
  // نتيجة الاستعادة الناجحة: عدّادات قصيرة في الحوار، و**التحذيرات على الشاشة** مرقّمة.
  const [restoreOutcome, setRestoreOutcome] = useState<null | {
    counters: { customers: number; products: number; invoices: number; stockMovements: number };
    safetyBackupPath?: string;
    warnings: string[];
    removedNotice: string;
    safetyNote: string;
    licenseNotice: string;
  }>(null);

  const [inspectPreview, setInspectPreview] = useState<any | null>(null);
  const [inspectPasswordUsed, setInspectPasswordUsed] = useState('');
  const [confirmSafetyBackup, setConfirmSafetyBackup] = useState(true);

  // تشفير النسخ التلقائي المجدول
  const [showAutoEncryptModal, setShowAutoEncryptModal] = useState(false);
  const [autoEncryptPwd, setAutoEncryptPwd] = useState('');
  const [autoEncryptConfirm, setAutoEncryptConfirm] = useState('');
  const [autoEncryptBusy, setAutoEncryptBusy] = useState(false);

  const refreshConfigAndFiles = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.backupConfigGet) return;
    try {
      const cfg = await api.backupConfigGet();
      setConfig(cfg);
      if (api.backupListFolder) {
        const listRes = await api.backupListFolder();
        setFolderFiles(listRes?.backupFolder?.files || []);
        setSafetyFiles(listRes?.safetyFolder?.files || []);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    refreshConfigAndFiles();
    const unsub = window.electronAPI?.onBackupProgress?.((payload) => {
      setProgressInfo({ progress: payload.progress, message: payload.message });
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [refreshConfigAndFiles]);

  // منخفض ٣٩: مجمّع واحد — سمة الجهاز لا تخرج كاختيار مستخدم.
  const uiPreferencesPayload = () => collectUiPreferences(darkMode);

  // ── التصدير الآمن (.agpbackup) ──
  const handleStartArchiveExport = () => submitWrite('handleStartArchiveExport', async () => {
    if (useEncryption) {
      if (exportPassword.length < 8) {
        appAlert('اكتب كلمة سر البرنامج — التصدير المشفر يتشفر بها');
        return;
      }
      if (exportPassword !== exportPasswordConfirm) {
        appAlert('كلمتا المرور غير متطابقتين');
        return;
      }
    }
    const api = window.electronAPI;
    if (!api?.backupExportArchive) return;

    setBusy(true);
    setProgressInfo({ progress: 5, message: 'جارٍ حفظ أحدث التغييرات إلى قاعدة البيانات...' });
    try {
      if (!(await flushGate('التصدير'))) return;
      if (!useEncryption && archiveMode === 'full' && !appConfirm('تحذير: نسخة كاملة غير مشفرة تشمل كل شيء — التكاليف والأرباح وكود التفعيل وكلمة سر البرنامج وتوكنات الربط. أي حد ياخد الملف يقدر يقرأها. متأكد؟')) return;
      const res = await api.backupExportArchive({
        mode: archiveMode,
        defaultFileName: archiveMode === 'sanitized' ? `agri-plus-sanitized-share-${todayLocalDate()}.agpbackup` : `agri-plus-full-backup-${todayLocalDate()}.agpbackup`,
        password: useEncryption ? exportPassword : '',
        uiPreferences: uiPreferencesPayload()
      });
      if (res?.canceled) return;
      if (!res?.success) {
        appAlert('فشل تصدير النسخة الاحتياطية: ' + (res?.error || 'خطأ غير معروف'));
        return;
      }
      setShowExportModal(false);
      setExportPassword('');
      setExportPasswordConfirm('');
      setUseEncryption(true);
      const tc = res.manifest?.tableCounts || {};
      // tip25: النسخة بتتفضّى فيها روابط مندوبين مقطوعة (حكم المالك: أداة الأمان ما تقفش)،
      // والتفضية كانت بتترمي هنا — فالمحل يستلم «تم بنجاح» وما يعرفش إن مستنداته بقت بلا مندوب.
      const exportWarnings = restoreWarningsNotice(res.warnings);
      appAlert(
        `✓ نجح التصدير: اتعملت النسخة الاحتياطية ونجح فحصها بعد الكتابة (بصمات SHA-256)\n` +
        (res.manifest?.encrypted ? '' : 'تنبيه: النسخة غير مشفّرة — SHA-256 يكشف التلف بس ومش إثبات مصدر (أي حد يقدر يعيد حسابه). يُنصح بالتشفير بكلمة مرور.\n') +
        `\n` +
        (exportWarnings ? `${exportWarnings}\n\n` : '') +
        `المسار: ${res.filePath}\n` +
        `الحجم: ${formatBytesAr(res.fileSize)}${res.manifest?.encrypted ? ' (مشفّرة AES-256)' : ''}\n` +
        `عملاء: ${tc.customers || 0} | أصناف: ${tc.products || 0} | فواتير: ${tc.invoices || 0} | أول المدة: ${tc.openingInventoryDocs || 0}`
      );
    } finally {
      setBusy(false);
      setProgressInfo(null);
    }
  });

  // ── التصدير النصي JSON: كامل حرفي أو منقّح للمشاركة (اختيار صريح) ──
  const handleLegacyJsonExport = (mode: 'full' | 'sanitized' = 'full') => submitWrite('handleLegacyJsonExport:' + mode, async () => {
    const proceed = appConfirm(mode === 'full'
      ? 'تحذير: ملف JSON كامل غير مشفر يشمل كل شيء — التكاليف والأرباح وكود التفعيل وكلمة سر البرنامج وتوكنات الربط. أي حد ياخد الملف يقدر يقرأها. متأكد؟'
      : 'ملف منقّح للمشاركة: منزوع التكلفة والأسرار وكود التفعيل. مش نسخة كاملة، والأرباح منه هتقرا «تكلفة غير معروفة». نكمل؟');
    if (!proceed) return;
    // زي باب الأرشيف وباب تقارير JSON بالحرف: فشل مزامنة أحدث تغييرات للقاعدة
    // يعني الملف هيخرج ناقص آخر شغل — نرفض التصدير بدل ✓ على نسخة ناقصة.
    if (!(await flushGate('التصدير'))) return;
    const defaultName = mode === 'full' ? `agri-plus-full-${todayLocalDate()}.json` : `agri-plus-sanitized-share-${todayLocalDate()}.json`;
    // Band A: في Electron الملف يُكتب بالتدفق من العملية الرئيسية لمسار
    // يختاره المحل — الواجهة لا تحمل محتواه مهما كبر عدد الفواتير.
    const fileRes = await exportJsonFileAsync(mode, uiPreferencesPayload(), defaultName);
    if (fileRes) {
      if (fileRes.canceled) return;
      if (!fileRes.success) { appAlert('فشل تصدير JSON: ' + (fileRes.error || 'سبب غير معروف')); return; }
      const counts = fileRes.sectionCounts || {};
      appAlert(
        `✓ نجح التصدير: ملف JSON ${mode === 'full' ? 'الكامل' : 'المنقّح'} ونجح فحص بصمات أقسامه بعد إعادة قراءته\n` +
        `المسار: ${fileRes.filePath}\n` +
        `الحجم: ${formatBytesAr(fileRes.fileSize || 0)}\n` +
        `عملاء: ${counts.customers || 0} | أصناف: ${counts.products || 0} | فواتير: ${counts.invoices || 0}` +
        (fileRes.safeMode ? '\nتنبيه: البرنامج في الوضع الآمن، والملف اتكتب من قاعدة البيانات نفسها كاملة لا من الشاشة.' : '') +
        (fileRes.sanitizedDropped ? `\nالمنقّح أسقط ${fileRes.sanitizedDropped.unknownCount} حقلًا مجهولًا/مستقبليًا (${(fileRes.sanitizedDropped.unknownNames || []).slice(0, 12).join('، ')}${(fileRes.sanitizedDropped.unknownNames || []).length > 12 ? '…' : ''}) — أسماء فقط بلا قيم، والكامل يحتفظ بها حرفيًا.` : '')
      );
      return;
    }
    if ((data?.invoices?.length || 0) > 20000) {
      appAlert('عدد الفواتير كبير على مسار المتصفح (بيحمل الملف كله في الذاكرة). استخدم نسخة سطح المكتب: التصدير هناك بالتدفق وبلا سقف عملي.');
      return;
    }
    const json = await exportToJSONAsync(mode, uiPreferencesPayload());
    if (mode === 'sanitized') {
      try {
        const dropped = JSON.parse(json)?.exportMeta?.sanitizedDropped;
        if (dropped) {
          appAlert(`المنقّح أسقط ${dropped.unknownCount} حقلًا مجهولًا/مستقبليًا (${(dropped.unknownNames || []).slice(0, 12).join('، ')}${(dropped.unknownNames || []).length > 12 ? '…' : ''}) — أسماء فقط بلا قيم، والكامل يحتفظ بها حرفيًا.`);
        }
      } catch { /* التقرير داخل الملف نفسه */ }
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
  });

  // ── بدء الاستعادة من ملف مختار أو من القائمة ──
  const inspectFile = async (filePath: string, pwd = '', ownConfirmed = false) => {
    const api = window.electronAPI;
    if (!api?.backupInspectArchive) return;
    setBusy(true);
    setPasswordError('');
    setProgressInfo({ progress: 25, message: 'جارٍ فحص سلامة الملف والبصمات في بيئة آمنة...' });
    try {
      let res = await api.backupInspectArchive(filePath, pwd, ownConfirmed);
      // AG-P1-س2: أرشيف فوق السقف لا يطابق سجلات هذا الجهاز — نسأل المحل بدل الرفض الصامت.
      // «لا» أو لا جواب: يبقى عند 512 كما اليوم. «نعم»: يُفكّ بعدّ حيوي بسقف 1.5 جيجابايت.
      if (res?.needsPassword) {
        setPendingRestorePath(filePath);
        setNeedsPasswordModal(true);
        return;
      }
      if (res?.wrongPassword) {
        setPendingRestorePath(filePath);
        setNeedsPasswordModal(true);
        setPasswordError(res.error || 'كلمة المرور غير صحيحة');
        return;
      }
      if (!res?.success) {
        // البند ١٨:٢٠: النص الخام يفضل في اللوج، والشاشة تشوف رسالة عربي مسمّاة — ظاهرة في
        // القسم نفسه كمان (مش حوار بيتقفل) عشان المحل يقراها ويشوف التصرف.
        try { console.error('[restore] raw error:', res?.error); } catch { /* ignore */ }
        const msg = restoreFailureMessage(res?.error);
        setRestoreError(msg);
        appAlert(msg);
        return;
      }
      setNeedsPasswordModal(false);
      setRestorePassword('');
      setPasswordError('');
      setRestoreError('');
      setInspectPasswordUsed(pwd);
      setConfirmSafetyBackup(config?.backupBeforeRestore !== false);
      setInspectPreview({ ...res, ownArchiveConfirmed: ownConfirmed });
    } finally {
      setBusy(false);
      setProgressInfo(null);
    }
  };

  const handlePickAndInspect = () => submitWrite('handlePickAndInspect', async () => {
    const api = window.electronAPI;
    if (!api?.backupPickFile) return;
    // M-109: استثناء من النداء نفسه (مش رد فاشل) كان بيطلع كوعد مرفوض بلا أي رسالة للمحل.
    try {
      const picked = await api.backupPickFile();
      if (picked?.canceled || !picked?.filePath) return;
      await inspectFile(picked.filePath, '');
    } catch (e: any) {
      const msg = restoreFailureMessage(e?.message || String(e));
      setRestoreError(msg);
      appAlert(msg);
    }
  });

  const handleConfirmRestore = () => submitWrite('handleConfirmRestore', async () => {
    const api = window.electronAPI;
    if (!api?.backupRestoreArchive || !inspectPreview) return;
    // ١١ ديسمبر (القارئ D): الاستعادة كانت بتحل محل القاعدة من غير ما تسأل عن الشغل اللي على
    // الشاشة ولسه ما اتحفظش — سطور فاتورة مفتوحة تفضل معروضة بعد الاستعادة، ولو اتحفظت بعدها
    // بتتكتب فوق القاعدة المستعادة. ونسخة الأمان بتتاخد من **القرص**، فالشغل اللي في الفورم
    // مش جواها. السؤال بيقول الحاجتين بالحرف.
    if (hasUnsavedWork()) {
      const proceed = appConfirm(restoreUnsavedWorkQuestion());
      if (!proceed) return;
    }
    // A2: فحص التواريخ وقرار المحل **قبل** استبدال القاعدة — الرفض هنا يسيب
    // البيانات الحالية زي ما هي بالحرف (كان السؤال بعد الاستبدال بلا معنى).
    const preDateReport = inspectPreview.dateReport || { future: [], ancient: [], invalid: [] };
    let acceptFutureDates = false;
    if (preDateReport.invalid.length > 0) {
      const proceed = appConfirm(`${invalidDatesMessage(preDateReport)}\n\nأكمل الاستعادة بدون الصفوف دي؟ (بياناتك الحالية لسه ما اتلمستش)`);
      if (!proceed) return;
    }
    if (preDateReport.future.length > 0) {
      const ok = appConfirm(`${futureDatesWarning(preDateReport)}\n\n(بياناتك الحالية لسه ما اتلمستش — الإلغاء يسيبها زي ما هي)`);
      if (!ok) return;
      acceptFutureDates = true;
    }
    if (preDateReport.ancient.length > 0) appAlert(ancientDatesWarning(preDateReport));
    let sanitizedRestore = false;
    // U02: أرشيف منقّح — تحذير مسمّى قبل الكتابة ونسخة أمان محفوظة.
    if (inspectPreview.manifest?.exportMode === 'sanitized' || inspectPreview.exportMode === 'sanitized') {
      const okSan = appConfirm('النسخة دي «منقّحة للمشاركة» — منزوعة التكلفة والأسرار، مش نسخة كاملة. استعادتها فوق بياناتك هتخلي التكلفة والأرباح وتقييم المخزون «غير معروفة» بدل أرقامها الحالية. هنعمل نسخة أمان من بياناتك الحالية قبل الكتابة ونحتفظ بيها.\n\nأكمل الاستعادة؟');
      if (!okSan) return;
      setConfirmSafetyBackup(true);
      sanitizedRestore = true;
    }
    // نسخة الأمان قبل الاستعادة تُبنى من القرص: آخر تغييرات الشاشة لازم
    // توصل القاعدة وطابورها يفرغ قبلها، وإلا رفض مسمّى بلا استعادة.
    if (!(await flushGate('الاستعادة'))) return;
    setBusy(true);
    setProgressInfo({ progress: 10, message: 'جارٍ بدء الاستعادة الذرية الآمنة...' });
    try {
      let res = await api.backupRestoreArchive({
        filePath: inspectPreview.filePath,
        password: inspectPasswordUsed,
        ownArchiveConfirmed: !!inspectPreview.ownArchiveConfirmed,
        backupBeforeRestore: confirmSafetyBackup || sanitizedRestore,
        currentUiPreferences: uiPreferencesPayload(),
        dateDecisions: { acceptFuture: acceptFutureDates, dropInvalid: true }
      });
      if (res?.needsOpenWallConfirmation) {
        const okWall = appConfirm(`${res.error || 'عدد الفواتير كبير على هذا الجهاز.'}\n\nأكمل الاستعادة رغم ذلك؟`);
        if (!okWall) { setRestoreError(res.error || ''); return; }
        res = await api.backupRestoreArchive({
          filePath: inspectPreview.filePath, password: inspectPasswordUsed,
          ownArchiveConfirmed: !!inspectPreview.ownArchiveConfirmed, openWallConfirmed: true,
          backupBeforeRestore: confirmSafetyBackup || sanitizedRestore, currentUiPreferences: uiPreferencesPayload(),
          dateDecisions: { acceptFuture: acceptFutureDates, dropInvalid: true }
        });
      }
      if (!res?.success) {
        // البند ١٨:٢٠ — نص V8 الخام (Expected ',' … position 27) ما يوصلش للشاشة. الرسالة عربي
        // مسمّاة، والنص الخام يفضل في اللوج بس.
        try { console.error('[restore] raw error:', res?.error); } catch { /* ignore */ }
        const applyMsg = restoreFailureMessage(res?.error);
        setRestoreError(applyMsg);
        appAlert(applyMsg);
        return;
      }
      setInspectPreview(null);
      setInspectPasswordUsed('');
      setPendingRestorePath('');

      // مزامنة الحالة الفورية في الواجهة بدون أن يكتب beforeunload الذاكرة القديمة فوق القاعدة المستعادة!
      // قسم تفضيلات حاضر بلا darkMode = متابعة جهاز (null يمسح اختيارًا
      // صريحًا سابقًا)؛ قسم غائب كله = لا مساس باختيار الجهاز الحالي.
      const restoredDark = typeof res.restoredUiPreferences?.darkMode === 'boolean'
        ? res.restoredUiPreferences.darkMode
        : (res.restoredUiPreferences && typeof res.restoredUiPreferences === 'object' ? null : undefined);
      // D3: كود دعوة المكافآت وعلم الوضع الليلي الافتراضي يرجعان لمكانهما —
      // كانا يُحملان في النسخة (أو لا يُحملان) ولا يُطبَّقان.
      try {
        const invite = res.restoredUiPreferences?.inviteCode;
        if (typeof invite === 'string' && /^AGP-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(invite)) {
          localStorage.setItem('agp_reward_invite_code_v2', invite);
        }
        const darkFlag = res.restoredUiPreferences?.darkDefaultFlag;
        if (typeof darkFlag === 'string' && darkFlag) {
          localStorage.setItem('agri-dark-default-v175', darkFlag);
        }
        // A9: فئات المصروفات وحالة الإشعارات ترجع لمكانها في localStorage.
        const putList = (key: string, value: any) => {
          if (Array.isArray(value)) localStorage.setItem(key, JSON.stringify(value.map(String).slice(-500))); // B4: حد ٥٠٠ الموحّد
        };
        putList('agri-expense-custom-categories', res.restoredUiPreferences?.expenseCustomCategories);
        putList('agri-read-notifications-v1', res.restoredUiPreferences?.readNotificationIds);
        putList('agri-seen-notifications-v1', res.restoredUiPreferences?.seenNotificationIds);
      } catch { /* التخزين المحلي غير متاح — الاستعادة نفسها نجحت */ }
      // A2: قرار التواريخ اتاخد قبل الاستبدال؛ هنا التطبيق بس.
      applyRestoredState(res.restoredData, restoredDark, { acceptFuture: true });
      await refreshConfigAndFiles();

      const tc = res.restoredStats?.tableCounts || {};
      const removedNotice = postRestoreRemovedNotice(res.removedByTable);
      // tip25: تحذيرات الاستعادة (استلام بلا مندوب، طبقات تكلفة لم تأتِ مع النسخة، مستند لمندوب
      // محذوف) كانت ترجع من الخلفية وتُرمى هنا — فيقرأ المحل «تمت بنجاح» وحدها.
      // قرار (١١ ديسمبر): الحوار **قصير** — «تمت الاستعادة» + العدّادات + مكان نسخة الأمان.
      // كان ٩٩٧ حرف · ١٥ سطر في حوار ويندوز نصي، والمحل بيقرا أول سطر ويدوس OK فكل التحذيرات
      // المالية اللي بعده بتضيع. التحذيرات بقت **لوحة على الشاشة** مرقّمة، كل سطر فيه فعل.
      setRestoreOutcome({
        counters: {
          customers: tc.customers || 0, products: tc.products || 0,
          invoices: tc.invoices || 0, stockMovements: tc.stockMovements || 0
        },
        safetyBackupPath: res.safetyBackupPath,
        warnings: restoreWarningLines(restoreWarningsNotice(res.warnings)),
        removedNotice: removedNotice || '',
        safetyNote: res.safetyBackupPath ? safetyCopyOnlyWayBack() : '',
        licenseNotice: res.licenseNotice || ''
      });
      // بند JDQ7: الحوار بياخد العدّادات وبس. المسار على الشاشة تحت، كنص قابل للتحديد —
      // حوار ويندوز بيقصّ السطر الطويل، والمسار المقطوع أسوأ من مفيش مسار.
      appAlert(restoreSuccessMessage({
        counters: {
          customers: tc.customers || 0, products: tc.products || 0,
          invoices: tc.invoices || 0, stockMovements: tc.stockMovements || 0
        }
      }));
    } catch (e: any) {
      // M-109: لو النداء نفسه وقع (استثناء مش رد فاشل)، الرسالة بتوصل للمحل والانشغال بيتفك في finally.
      const msg = restoreFailureMessage(e?.message || String(e));
      setRestoreError(msg);
      appAlert(msg);
    } finally {
      setBusy(false);
      setProgressInfo(null);
    }
  });

  // M3: استيراد JSON على سطح المكتب بالتدفق من مسار الملف (dbImportJsonFile)
  // — بلا سقف 32MB النصي وبلا تحميل الملف كله في ذاكرة الواجهة.
  const handleDesktopJsonImport = () => submitWrite('handleDesktopJsonImport', async () => {
    const api = window.electronAPI as any;
    if (!api?.dbImportJsonFile) { appAlert('استيراد JSON بالتدفق غير متاح في هذه النسخة.'); return; }
    if (!(await flushGate('الاستيراد'))) return;
    setBusy(true);
    try {
      setProgressInfo({ progress: 5, message: 'جارٍ قراءة ملف الاستيراد وفحصه...' });
      let res = await api.dbImportJsonFile({});
      if (res?.canceled) return;
      // U02/U11/U12 + الحذف الواسع: كل تأكيد قبل الكتابة، والأعلام تتراكم في إعادة النداء.
      const confirmFlags: any = {};
      for (let round = 0; round < 4 && (res?.needsImportConfirmation || res?.needsDestructiveConfirmation); round++) {
        if (res?.needsImportConfirmation) {
          if (!appConfirm(res.message || res.error || 'أكمل الاستيراد؟')) return;
          confirmFlags.sanitizedConfirmed = true;
          confirmFlags.noFingerprintConfirmed = true;
          confirmFlags.differencesConfirmed = true;
        }
        if (res?.needsDestructiveConfirmation) {
          const lines = Array.isArray(res.removal)
            ? res.removal.map((r: any) => `${r.label || r.table}: عندك ${r.before} وفي الملف ${r.inFile}`).join('\n')
            : (res.error || '');
          if (!appConfirm(`الاستيراد هيشيل صفوف موجودة عندك:\n${lines}\n\nنكمل الاستيراد؟`)) return;
          confirmFlags.destructiveConfirmed = true;
        }
        if (!(await flushGate('الاستيراد'))) return;
        res = await api.dbImportJsonFile({ filePath: res.filePath, ...confirmFlags });
      }
      if (false) {
        const lines = Array.isArray(res.removal)
          ? res.removal.map((r: any) => `${r.label || r.table}: عندك ${r.before} وفي الملف ${r.inFile}`).join('\n')
          : (res.error || '');
        if (!appConfirm(`الاستيراد هيشيل صفوف موجودة عندك:\n${lines}\n\nنكمل الاستيراد؟`)) return;
        res = await api.dbImportJsonFile({ filePath: res.filePath, destructiveConfirmed: true });
      }
      if (!res?.success) { appAlert('فشل الاستيراد: ' + (res?.message || res?.error || 'سبب غير معروف')); return; }
      const importWarnings = restoreWarningsNotice(res.warnings);
      appAlert(`✓ نجح الاستيراد\nعملاء: ${res.summary?.customers}\nأصناف: ${res.summary?.products}\nفواتير: ${res.summary?.invoices}`
        + (importWarnings ? `\n\n${importWarnings}` : ''));
      window.location.reload();
    } finally { setBusy(false); setProgressInfo(null); }
  });


  // أرشفة السنوات القديمة: طريق بدل جدار الوضع الآمن — معاينة ثم تأكيد مسمّى.
  const handleArchiveOldYears = () => submitWrite('handleArchiveOldYears', async () => {
    const api: any = window.electronAPI;
    if (!api?.dbArchiveOldYears) { appAlert('أرشفة السنوات القديمة غير متاحة في هذه النسخة.'); return; }
    const yearText = window.prompt('أرشفة السنوات القديمة: اكتب سنة القطع (مثال 2024) — المستندات قبلها تتصدّر ملف أرشيف ثم تتشال من البرنامج، وأرصدة العملاء تفضل كما هي.');
    if (!yearText) return;
    const cutoffYear = Number(String(yearText).trim());
    // الأرشفة تحذف من القاعدة بعد تصدير ملفها: آخر تغييرات الشاشة لازم
    // تكون في القاعدة قبل المعاينة وقبل التنفيذ، وإلا رفض مسمّى بلا حذف.
    if (!(await flushGate('الأرشفة'))) return;
    setBusy(true);
    try {
      let res = await api.dbArchiveOldYears({ cutoffYear });
      if (res?.needsArchiveConfirmation) {
        if (!appConfirm(res.message)) return;
        // متوسط ١٦: بكلمة سر أرباح يُشفَّر ملف الأرشيف بها؛ بلا كلمة سر
        // التحذير الصريح إنه ملف كامل غير مشفر كان في رسالة التأكيد.
        let password = '';
        if (res.hasProfitPassword) {
          password = window.prompt('اكتب كلمة سر الأرباح لتشفير ملف الأرشيف بها:') || '';
          if (!password) { appAlert('الأرشفة اتلغت — لم يُحذف شيء ولم يُكتب ملف غير مشفر.'); return; }
        }
        if (!(await flushGate('الأرشفة'))) return;
        res = await api.dbArchiveOldYears({ cutoffYear, confirmed: true, password });
      }
      if (!res?.success) { appAlert(res?.error || 'فشلت الأرشفة — لم يُحذف شيء.'); return; }
      appAlert(res.message);
      window.location.reload();
    } finally { setBusy(false); }
  });

  // متوسط ١٦: أرشفة اختيارية مسدد >٣ سنوات + استعادة الأرشيف بالدمج.
  const handleArchivePaidOld = () => submitWrite('handleArchivePaidOld', async () => {
    const api: any = window.electronAPI;
    if (!api?.dbArchivePaidOld) { appAlert('أرشفة المسدد القديم غير متاحة في هذه النسخة.'); return; }
    if (!(await flushGate('الأرشفة'))) return;
    setBusy(true);
    try {
      let res = await api.dbArchivePaidOld({});
      if (res?.needsArchiveConfirmation) {
        if (!appConfirm(res.message)) return;
        let password = '';
        if (res.hasProfitPassword) {
          password = window.prompt('اكتب كلمة سر الأرباح لتشفير ملف الأرشيف بها:') || '';
          if (!password) { appAlert('الأرشفة اتلغت — لم يُحذف شيء ولم يُكتب ملف غير مشفر.'); return; }
        }
        if (!(await flushGate('الأرشفة'))) return;
        res = await api.dbArchivePaidOld({ confirmed: true, password });
      }
      if (!res?.success) { appAlert(res?.error || 'فشلت الأرشفة — لم يُحذف شيء.'); return; }
      appAlert(res.message);
      window.location.reload();
    } finally { setBusy(false); }
  });
  const handleMergeArchive = () => submitWrite('handleMergeArchive', async () => {
    const api: any = window.electronAPI;
    if (!api?.dbMergeArchiveFile) { appAlert('دمج الأرشيف غير متاح في هذه النسخة.'); return; }
    if (!appConfirm('استعادة الأرشيف بالدمج: هتختار ملف أرشيف (JSON أو مشفر .enc)، والمستندات الناقصة بس هترجع — بلا حذف أي بيانات حالية وبلا استبدال. أكمل؟')) return;
    // الدمج يكتب في القاعدة: آخر تغييرات الشاشة قبل اختيار الملف وقبل
    // التنفيذ بكلمة السر، وإلا رفض مسمّى بلا دمج.
    if (!(await flushGate('دمج الأرشيف'))) return;
    setBusy(true);
    try {
      let res = await api.dbMergeArchiveFile({});
      if (res?.canceled) return;
      if (res?.needsArchivePassword) {
        const password = window.prompt('ملف الأرشيف مشفر — اكتب كلمة سر الأرباح لفكّه ودمجه:') || '';
        if (!password) { appAlert('الدمج اتلغى — لم يتغير شيء.'); return; }
        if (!(await flushGate('دمج الأرشيف'))) return;
        res = await api.dbMergeArchiveFile({ filePath: res.filePath, password });
      }
      if (!res?.success) { appAlert('فشل دمج الأرشيف: ' + (res?.error || res?.message || 'سبب غير معروف')); return; }
      appAlert(res.message);
      window.location.reload();
    } finally { setBusy(false); }
  });

  // ── وضع المتصفح (Web Fallback للاستيراد JSON) ──
  const handleWebImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.name.endsWith('.agpbackup')) {
      appAlert('ملفات .agpbackup الكاملة مخصصة لنسخة سطح المكتب Windows.');
      return;
    }
    if (file.size > WEB_JSON_MAX_BYTES) {
      appAlert('ملف JSON أكبر من 32 ميجا — مسار المتصفح بيحمله كله في الذاكرة فمش آمن. استخدم نسخة سطح المكتب: الاستيراد هناك بالتدفق من مسار الملف وبلا سقف عملي.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const text = reader.result as string;
      // PC-001: لو الملف ناقص جداول، الإقرار بيسمّيهم قبل أي كتابة.
      const absent = absentTablesInImportJson(text);
      const preview = importPreview(text, data);
      if (preview.length > 0) {
        const lines = preview.map((r) => `${r.table}: الحالي ${r.current} ← الوارد ${r.incoming} (${r.action === 'keep' ? 'يبقى كما هو' : 'يُستبدل'})`).join('\n');
        const settingsNote = absent.includes('settings')
          ? '\n\nالملف مش حامل إعدادات المحل — الاسم والشعار الحاليين هيفضلوا زي ما هم.'
          : '';
        if (!appConfirm(`معاينة الاستيراد:\n${lines}${settingsNote}\n\nنكمل الاستيراد؟`)) return;
      } else if (absent.length > 0) {
        const labels: Record<string, string> = {
          representatives: 'المناديب', collections: 'التحصيلات', customerSettlements: 'تسويات العملاء', returns: 'مرتجعات العملاء',
          stockReceipts: 'استلامات المخزون', representativeReturns: 'مرتجعات المناديب',
          payments: 'دفعات المناديب', stockMovements: 'حركات المخزون', inventoryLayers: 'طبقات المخزون',
          auditLogs: 'سجل التدقيق', openingInventoryDocs: 'مستندات أول المدة',
          openingInventoryAdjustments: 'تسويات أول المدة', settings: 'إعدادات المحل (الاسم/العملة/الشعار)'
        };
        const names = absent.map(k => labels[k] || k).join(' · ');
        if (!appConfirm(`الملف مش حامل: ${names}.\n\nالبيانات دي هتفضل زي ما هي عندك (مش هتتمسح)، وكل اللي في الملف هيستبدل الباقي.\n\nنكمل الاستيراد؟`)) return;
      }
      if (!(await flushGate('الاستيراد'))) return;
      const result = await importFromJSONAsync(text);
      if (result.success) {
        const importWarnings = restoreWarningsNotice(result.warnings);
        appAlert(
          `✓ نجح الاستيراد\nعملاء: ${result.summary?.customers}\nأصناف: ${result.summary?.products}\nفواتير: ${result.summary?.invoices}` +
          (importWarnings ? `\n\n${importWarnings}` : '')
        );
        window.location.reload();
      } else {
        appAlert('فشل الاستيراد: ' + result.message);
      }
    };
    reader.readAsText(file);
  };

  // ── إعدادات النسخ التلقائي ──
  const handleChooseFolder = async () => {
    const api = window.electronAPI;
    if (!api?.backupConfigChooseFolder) return;
    const res = await api.backupConfigChooseFolder();
    if (res?.rejected) {
      appAlert(res.error || 'هذا المجلد غير مسموح به');
      return;
    }
    if (res?.config) {
      setConfig(res.config);
      refreshConfigAndFiles();
    }
  };

  const updateConfigPatch = async (patch: Record<string, any>) => {
    const api = window.electronAPI;
    if (!api?.backupConfigUpdate) return;
    const updated = await api.backupConfigUpdate(patch);
    setConfig(updated);
  };

  const handleToggleAutoEnabled = (next: boolean) => submitWrite('handleToggleAutoEnabled', async () => {
    if (next && !config?.backupPath) {
      appAlert('اختر مجلد الحفظ أولاً قبل تفعيل النسخ التلقائي');
      return;
    }
    await updateConfigPatch({ enabled: next });
  });

  const handleSaveAutoEncrypt = () => submitWrite('handleSaveAutoEncrypt', async () => {
    const api = window.electronAPI;
    if (!api?.backupSetAutoPassword) return;
    if (autoEncryptPwd.length < 8) {
      appAlert('كلمة مرور النسخ التلقائي يجب أن تكون 8 أحرف على الأقل');
      return;
    }
    if (autoEncryptPwd !== autoEncryptConfirm) {
      appAlert('كلمتا المرور غير متطابقتين');
      return;
    }
    setAutoEncryptBusy(true);
    try {
      const res = await api.backupSetAutoPassword(autoEncryptPwd, true);
      if (!res?.success) {
        appAlert(res?.error || 'تعذّر حفظ تشفير النسخ التلقائي');
        return;
      }
      if (res.config) setConfig(res.config);
      setShowAutoEncryptModal(false);
      setAutoEncryptPwd('');
      setAutoEncryptConfirm('');
      appAlert('تم تفعيل تشفير النسخ التلقائي وحماية كلمة المرور عبر نظام التشغيل ✓');
    } finally {
      setAutoEncryptBusy(false);
    }
  });

  const handleDisableAutoEncrypt = () => submitWrite('handleDisableAutoEncrypt', async () => {
    const api = window.electronAPI;
    if (!api?.backupSetAutoPassword) return;
    if (!appConfirm('هل تريد إيقاف تشفير النسخ الاحتياطي التلقائي؟')) return;
    setAutoEncryptBusy(true);
    try {
      const res = await api.backupSetAutoPassword('', false);
      if (res?.config) setConfig(res.config);
    } finally {
      setAutoEncryptBusy(false);
    }
  });

  const handleRunBackupNow = () => submitWrite('handleRunBackupNow', async () => {
    const api = window.electronAPI;
    if (!api?.backupRunNow) return;
    if (!config?.backupPath) {
      appAlert('اختر مجلد الحفظ أولاً');
      return;
    }
    setBusy(true);
    setProgressInfo({ progress: 5, message: 'جارٍ حفظ أحدث البيانات وتنفيذ نسخة بفحص تلف SHA-256...' });
    try {
      // زي باقي أبواب التصدير: فشل مزامنة أحدث تغييرات للقاعدة يعني النسخة
      // هتتاخد ناقصة آخر شغل — نرفض بدل ✓ «آخر نسخة ناجحة» على نسخة ناقصة.
      if (!(await flushGate('النسخ الاحتياطي'))) return;
      const res = await api.backupRunNow(uiPreferencesPayload());
      if (res?.config) setConfig(res.config);
      await refreshConfigAndFiles();
      if (res?.success) {
        appAlert(
          `✓ نجح التصدير: آخر نسخة تلقائية ناجحة الآن (فحص تلف SHA-256)\n` + (res.plainBackupNotice ? `${res.plainBackupNotice}\n` : '') +
          `الملف: ${res.config?.lastBackupFile || ''}\n` +
          `الحجم: ${formatBytesAr(res.fileSize || 0)}`
        );
      } else {
        appAlert('تعذّر أخذ النسخة الاحتياطية: ' + (res?.error || 'خطأ غير معروف'));
      }
    } finally {
      setBusy(false);
      setProgressInfo(null);
    }
  });

  const customTimeValue = config?.scheduledTime && config.scheduledTime !== 'upon_open'
    ? config.scheduledTime
    : '20:00';

  return (
    <>
      {/* 1. النسخ الاحتياطي اليدوي الكامل والاستعادة */}
      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <ShieldCheck className="w-5 h-5 text-secondary" /> النسخ الاحتياطي الكامل والاستعادة الآمنة
            </h3>
            <details className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              <summary className="cursor-pointer">تفاصيل النسخة الكاملة</summary>
              كل البيانات + فحص سلامة
            </details>
          </div>
        </div>

        {/* فشل الاستعادة: الرسالة العربي ظاهرة في القسم، بالتصرف، ومش بتختفي مع حوار. */}
        {/* لوحة نتيجة الاستعادة: التحذيرات المالية **على الشاشة**، مرقّمة، كل سطر فيه فعل. */}
        {restoreOutcome && (
          <div data-restore-outcome="1" className="mt-4 rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-4 text-right space-y-2">
            <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
              ✓ نجح الاستيراد — عملاء {restoreOutcome.counters.customers} · أصناف {restoreOutcome.counters.products} · فواتير {restoreOutcome.counters.invoices} · حركات {restoreOutcome.counters.stockMovements}
            </p>
            {restoreOutcome.warnings.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">لازم تعمل الحاجات دي قبل ما تكمّل:</p>
                {restoreOutcome.warnings.map((w, i) => (
                  <p key={i} data-restore-warning={i + 1} className="text-sm text-amber-900 dark:text-amber-200 leading-relaxed whitespace-pre-line">{w}</p>
                ))}
              </div>
            )}
            {restoreOutcome.removedNotice && <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">{restoreOutcome.removedNotice}</p>}
            {restoreOutcome.safetyNote && <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">{restoreOutcome.safetyNote}</p>}
            {/* بند JDQ7: المسار نص قابل للتحديد على الشاشة (ينسخه ويلزقه في مستكشف الملفات)،
                ومش جوّه حوار ويندوز — الحوار بيقصّ السطر الطويل والمحل يقفل قبل ما يقرا. */}
            {restoreOutcome.safetyBackupPath && (
              <p dir="ltr" data-safety-backup-path="1" className="text-xs font-mono break-all select-all text-amber-800 dark:text-amber-300">{restoreOutcome.safetyBackupPath}</p>
            )}
            {restoreOutcome.licenseNotice && <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">{restoreOutcome.licenseNotice}</p>}
            <button type="button" onClick={() => setRestoreOutcome(null)} className="text-xs px-3 py-1.5 rounded-lg bg-amber-600 text-white hover:bg-amber-700">فهمت، اقفل التنبيه</button>
          </div>
        )}

        {restoreError && (
          <div
            role="alert"
            data-restore-error="1"
            className="bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 rounded-xl p-4 space-y-1 text-right"
            dir="rtl"
          >
            <p className="text-sm text-red-800 dark:text-red-200 whitespace-pre-line leading-relaxed text-right">{restoreError}</p>
            <button
              type="button"
              onClick={() => setRestoreError('')}
              className="text-xs underline text-red-700 dark:text-red-300"
            >
              إخفاء
            </button>
          </div>
        )}

        {progressInfo && (
          <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 space-y-1.5">
            <div className="flex justify-between text-xs font-medium text-emerald-800 dark:text-emerald-300">
              <span>{progressInfo.message}</span>
              <span>{progressInfo.progress}%</span>
            </div>
            <div className="h-2 bg-emerald-200/70 dark:bg-emerald-900 rounded-full overflow-hidden">
              <div
                className="h-full bg-accent-bg transition-all duration-300"
                style={{ width: `${progressInfo.progress}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          {isElectron ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowExportModal(true)}
                className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl text-sm font-medium hover:bg-emerald-600 disabled:opacity-50"
              >
                <FileArchive className="w-4 h-4" /> تصدير نسخة كاملة (.agpbackup)
              </button>
              {!exportOnly && (<button
                type="button"
                disabled={busy}
                onClick={handlePickAndInspect}
                className="flex items-center gap-2 bg-slate-800 text-white dark:bg-slate-700 dark:hover:bg-slate-600 px-4 py-2.5 rounded-xl text-sm font-medium hover:bg-slate-700 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" /> استعادة نسخة احتياطية (معاينة وفحص أولاً)
              </button>)}
              {!exportOnly && (<button
                type="button"
                disabled={busy}
                onClick={handleDesktopJsonImport}
                className="flex items-center gap-2 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-3.5 py-2.5 rounded-xl text-xs hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                title="يقرأ الملف بالتدفق من القرص — بلا سقف حجم عملي"
              >
                <Upload className="w-3.5 h-3.5" /> استيراد JSON
              </button>)}
              <button
                type="button"
                disabled={busy}
                onClick={() => handleLegacyJsonExport('full')}
                className="flex items-center gap-2 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-3.5 py-2.5 rounded-xl text-xs hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                title="تصدير نصي غير مشفر للتوافق القديم"
              >
                <Download className="w-3.5 h-3.5" /> JSON كامل
              </button>
              {!exportOnly && (<button
                type="button"
                disabled={busy}
                onClick={handleArchiveOldYears}
                className="flex items-center gap-2 bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200 px-3.5 py-2.5 rounded-xl text-xs hover:bg-amber-200 dark:hover:bg-amber-900 disabled:opacity-50"
                title="تصدير السنوات القديمة ملف أرشيف ثم إزالتها من البرنامج — أرصدة العملاء كما هي"
              >
                <FileArchive className="w-3.5 h-3.5" /> أرشفة السنوات القديمة
              </button>)}
              {!exportOnly && (<button
                type="button"
                disabled={busy}
                onClick={handleArchivePaidOld}
                className="flex items-center gap-2 bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 px-3.5 py-2.5 rounded-xl text-xs hover:bg-emerald-200 dark:hover:bg-emerald-900 disabled:opacity-50"
                title="أرشفة اختيارية: فواتير مسددة كاملة أقدم من ٣ سنوات فقط — العميل لا يُحذف والملف يُتحقق منه قبل الحذف"
              >
                <FileArchive className="w-3.5 h-3.5" /> أرشفة مسدد أقدم من ٣ سنوات
              </button>)}
              {!exportOnly && (<button
                type="button"
                disabled={busy}
                onClick={handleMergeArchive}
                className="flex items-center gap-2 bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200 px-3.5 py-2.5 rounded-xl text-xs hover:bg-sky-200 dark:hover:bg-sky-900 disabled:opacity-50"
                title="استعادة ملف أرشيف بالدمج: إدخال الناقص فقط بلا حذف بيانات حالية"
              >
                <Upload className="w-3.5 h-3.5" /> استعادة أرشيف بالدمج
              </button>)}
              <button type="button" disabled={busy} onClick={() => handleLegacyJsonExport('sanitized')}
                className="flex items-center gap-2 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-3.5 py-2.5 rounded-xl text-xs hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50">
                <Download className="w-3.5 h-3.5" /> JSON منقّح للمشاركة
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleLegacyJsonExport('full')}
                className="flex items-center gap-2 bg-slate-800 text-white px-4 py-2.5 rounded-xl text-sm hover:bg-slate-700"
              >
                <Download className="w-4 h-4" /> JSON كامل
              </button>
              <button type="button" onClick={() => handleLegacyJsonExport('sanitized')}
                className="flex items-center gap-2 bg-slate-100 dark:bg-slate-700 px-4 py-2.5 rounded-xl text-sm hover:bg-slate-200 dark:hover:bg-slate-600">
                <Download className="w-4 h-4" /> JSON منقّح للمشاركة
              </button>
              {!exportOnly && (
              <label className="flex items-center gap-2 bg-slate-100 dark:bg-slate-700 px-4 py-2.5 rounded-xl text-sm cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-600">
                <Upload className="w-4 h-4" /> استيراد JSON
                <input type="file" accept=".json" onChange={handleWebImport} className="hidden" />
              </label>)}
            </>
          )}
        </div>
      </div>

      {/* 2. النسخ الاحتياطي التلقائي المجدول */}
      {isElectron && !exportOnly && (
        <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-5">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <h3 className="font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Clock className="w-5 h-5 text-secondary" /> النسخ الاحتياطي التلقائي والاستعادة السريعة
            </h3>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <span className="text-sm text-slate-500 dark:text-slate-400">
                {(config as any)?.autoBackupLabel || (config?.enabled ? 'مُفعَّل' : 'موقَف')}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={!!config?.enabled}
                onClick={() => handleToggleAutoEnabled(!config?.enabled)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${config?.enabled ? 'bg-accent-bg' : 'bg-slate-300 dark:bg-slate-600'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config?.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </label>
          </div>

          <details className="text-xs text-slate-500 dark:text-slate-400">
            <summary className="cursor-pointer">تفاصيل النسخ التلقائي</summary>
            نسخة كاملة بالجدول — الحذف بعد فحص الجديدة
          </details>
          {/* 41: المفتاح مُفعَّل بلا مجلد حالة تالتة — الشاشة بتقول الناقص بدل «مُفعَّل» اللي مش صحيح. */}
          {(config as any)?.autoBackupState === 'enabled-plain' && (
            <p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2" data-auto-backup-plain="1">
              {(config as any)?.autoBackupHint}
              <button type="button" onClick={() => setShowAutoEncryptModal(true)} className="mr-2 underline font-bold">تعيين كلمة سر البرنامج وتفعيل التشفير</button>
            </p>
          )}
          {(config as any)?.autoBackupState === 'enabled-no-path' && (
            <p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2">
              {(config as any)?.autoBackupHint || 'النسخ التلقائي مُفعَّل بس مفيش مجلد حفظ متحدد، فمفيش نسخة بتتاخد. اختار مجلد الحفظ عشان الجدول يشتغل.'}
            </p>
          )}

          {/* اختيار المسار وتشغيل الآن */}
          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              disabled={busy}
              onClick={handleChooseFolder}
              className="flex items-center gap-2 bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-100 px-4 py-2.5 rounded-xl text-sm hover:bg-slate-200 dark:hover:bg-slate-600 disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4" /> {config?.backupPath ? 'تغيير مجلد الحفظ' : 'اختيار مجلد الحفظ'}
            </button>
            <button
              type="button"
              disabled={busy || !config?.backupPath}
              onClick={handleRunBackupNow}
              className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl text-sm hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <PlayCircle className="w-4 h-4" /> {busy ? 'جارٍ التنفيذ...' : 'أخذ نسخة الآن'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => { setShowFolderList(v => !v); refreshConfigAndFiles(); }}
              className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 px-4 py-2.5 rounded-xl text-sm hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw className="w-4 h-4" /> {showFolderList ? 'إخفاء قائمة النسخ' : `استعراض النسخ (${(config?.folderCount || 0) + safetyFiles.length})`}
            </button>
          </div>

          {config?.backupPath ? (
            <div className="text-xs text-slate-600 dark:text-slate-300 font-mono break-all bg-slate-50 dark:bg-slate-800 rounded-xl px-3 py-2 border border-slate-200/70 dark:border-slate-700">
              📁 {config.backupPath}
            </div>
          ) : (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              لم يتم تحديد مجلد بعد — اختر مجلداً خارج مجلد تثبيت البرنامج لتفعيل النسخ التلقائي.
            </p>
          )}

          {/* خيارات الجدولة والاحتفاظ والحماية */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div>
              <label className="text-xs text-slate-500 dark:text-slate-400 block mb-1">التكرار</label>
              <select
                value={config?.frequency || 'daily'}
                onChange={e => updateConfigPatch({ frequency: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-surface text-sm outline-none focus:ring-2 focus:ring-secondary"
              >
                <option value="daily">يومي</option>
                <option value="weekly">أسبوعي</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-500 dark:text-slate-400 block mb-1">الوقت المفضل</label>
              <div className="flex gap-1.5">
                <select
                  value={config?.scheduledTime === 'upon_open' ? 'upon_open' : 'custom'}
                  onChange={e => updateConfigPatch({ scheduledTime: e.target.value === 'upon_open' ? 'upon_open' : customTimeValue })}
                  className="flex-1 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-surface text-sm outline-none focus:ring-2 focus:ring-secondary"
                >
                  <option value="upon_open">عند فتح البرنامج</option>
                  <option value="custom">ساعة محددة</option>
                </select>
                {config?.scheduledTime && config.scheduledTime !== 'upon_open' && (
                  <input
                    type="time" lang="ar-EG"
                    value={customTimeValue}
                    onChange={e => updateConfigPatch({ scheduledTime: e.target.value })}
                    className="px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-surface text-xs outline-none focus:ring-2 focus:ring-secondary"
                  />
                )}
              </div>
            </div>

            <div>
              <label className="text-xs text-slate-500 dark:text-slate-400 block mb-1">الاحتفاظ بآخر</label>
              <select
                value={config?.retentionCount || 15}
                onChange={e => updateConfigPatch({ retentionCount: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-surface text-sm outline-none focus:ring-2 focus:ring-secondary"
              >
                <option value={7}>7 نسخ</option>
                <option value={15}>15 نسخة</option>
                <option value={30}>30 نسخة</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-4 text-xs text-slate-600 dark:text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config?.backupBeforeRestore !== false}
                onChange={e => updateConfigPatch({ backupBeforeRestore: e.target.checked })}
                className="rounded border-slate-300 text-secondary focus:ring-secondary"
              />
              نسخة أمان تلقائية قبل أي استعادة
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config?.backupBeforeMigrate !== false}
                onChange={e => updateConfigPatch({ backupBeforeMigrate: e.target.checked })}
                className="rounded border-slate-300 text-secondary focus:ring-secondary"
              />
              نسخة أمان تلقائية قبل ترقية قاعدة البيانات
            </label>
          </div>

          {/* تشفير النسخ الاحتياطي التلقائي عبر نظام التشغيل */}
          <div className="flex items-center justify-between flex-wrap gap-2 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-3.5 py-2.5 border border-slate-200/70 dark:border-slate-700 text-xs">
            <div className="flex items-center gap-2">
              {config?.encryptAutoBackup && config?.hasAutoBackupPassword
                ? <Lock className="w-4 h-4 text-emerald-500 shrink-0" />
                : <Unlock className="w-4 h-4 text-slate-400 shrink-0" />}
              <span className="text-slate-700 dark:text-slate-200 font-medium">
                تشفير النسخ التلقائي (AES-256): {config?.encryptAutoBackup && config?.hasAutoBackupPassword ? 'مُفعَّل ومحمي عبر نظام التشغيل' : 'غير مُفعَّل'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || autoEncryptBusy || config?.safeStorageAvailable === false}
                onClick={() => setShowAutoEncryptModal(true)}
                className="px-3 py-1.5 rounded-lg bg-accent-bg/10 text-secondary hover:bg-accent-bg hover:text-white font-medium transition-colors disabled:opacity-50"
              >
                {config?.encryptAutoBackup ? 'تغيير كلمة التشفير' : 'تفعيل التشفير التلقائي'}
              </button>
              {config?.encryptAutoBackup && (
                <button
                  type="button"
                  disabled={busy || autoEncryptBusy}
                  onClick={handleDisableAutoEncrypt}
                  className="tint-red px-3 py-1.5 rounded-lg bg-red-500/10 text-red-700 dark:text-red-400 hover:bg-red-500 hover:text-white font-medium transition-colors disabled:opacity-50"
                >
                  إيقاف التشفير
                </button>
              )}
            </div>
          </div>

          {/* لوحة حالة النسخ والموعد القادم */}
          <div className="bg-slate-50 dark:bg-slate-800/70 rounded-xl p-3.5 border border-slate-200/70 dark:border-slate-700 space-y-2 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                {config?.lastBackupOk === true && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
                {config?.lastBackupOk === false && <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />}
                <span>{config?.lastBackupOk === true ? '✓ آخر نسخة تلقائية ناجحة: ' : config?.lastBackupStale === true ? 'آخر نسخة ناجحة (قديمة — لم تُؤخذ نسخة مجدولة جديدة): ' : 'آخر نسخة: '}{config?.lastBackupAt ? formatDateTimeAr(config.lastBackupAt) : 'لم تُؤخذ بعد'}</span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                <span>القادمة: {config?.nextScheduledText || 'غير مُفعَّل'}</span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <HardDrive className="w-4 h-4 text-slate-400 shrink-0" />
                <span>حجم النسخ بالمجلد: {formatBytesAr(config?.folderTotalSizeBytes || 0)} ({config?.folderCount || 0} ملف)</span>
              </div>
            </div>
            {config?.lastBackupStatus && (
              <p className={config.lastBackupOk === false ? 'text-red-600 dark:text-red-400 font-medium' : 'text-slate-500 dark:text-slate-400'}>
                {config.lastBackupStatus}
              </p>
            )}
          </div>

          {/* قائمة النسخ الموجودة بالمسار ونسخ الأمان */}
          {showFolderList && (
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                النسخ الموجودة في مجلد النسخ ({folderFiles.length})
              </div>
              {folderFiles.length === 0 ? (
                <p className="text-xs text-slate-400">لا توجد نسخ احتياطية في المجلد المحدد حتى الآن.</p>
              ) : (
                <div className="space-y-1.5 max-h-52 overflow-y-auto">
                  {folderFiles.map(item => (
                    <div key={item.filePath} className="flex items-center justify-between gap-2 bg-surface px-3 py-2 rounded-lg border border-slate-200/70 dark:border-slate-700 text-xs">
                      <div className="min-w-0">
                        <div className="font-mono font-medium truncate text-slate-800 dark:text-slate-100">{item.name}</div>
                        <div className="text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>{formatDateTimeAr(item.modifiedAt)}</span>
                          <span>•</span>
                          <span>{formatBytesAr(item.sizeBytes)}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] ${item.format === 'agpbackup' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'}`}>
                            {item.format === 'agpbackup' ? 'أرشيف بفحص تلف' : 'JSON قديم'}
                          </span>
                        </div>
                        {Array.isArray(item.notes?.warnings) && item.notes!.warnings.length > 0 && (
                          <div className="mt-1 space-y-0.5" data-backup-note="1">
                            {item.notes!.warnings.map((w, i) => (
                              <p key={i} className="text-[11px] text-amber-700 dark:text-amber-400 flex items-start gap-1">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{w}</span>
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => inspectFile(item.filePath, '')}
                        className="shrink-0 px-3 py-1.5 rounded-lg bg-accent-bg/10 text-secondary hover:bg-accent-bg hover:text-white font-medium transition-colors"
                      >
                        معاينة واستعادة
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {safetyFiles.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    نسخ الأمان المسبقة للاستعادة ({safetyFiles.length})
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {safetyFiles.map(item => (
                      <div key={item.filePath} className="flex items-center justify-between gap-2 bg-surface px-3 py-2 rounded-lg border border-slate-200/70 dark:border-slate-700 text-xs">
                        <div className="min-w-0">
                          <div className="font-mono truncate text-slate-700 dark:text-slate-200">{item.name}</div>
                          <div className="text-slate-400">{formatDateTimeAr(item.modifiedAt)} • {formatBytesAr(item.sizeBytes)}</div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => inspectFile(item.filePath, '')}
                          className="shrink-0 px-3 py-1 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500 hover:text-white font-medium"
                        >
                          معاينة
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. نافذة خيارات التصدير والتشفير الاختياري */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-base flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <FileArchive className="w-5 h-5 text-secondary" /> {archiveMode === 'sanitized' ? 'تصدير نسخة منقّحة للمشاركة (.agpbackup)' : 'تصدير نسخة احتياطية كاملة (.agpbackup)'}
              </h4>
              <button type="button" onClick={() => setShowExportModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {archiveMode === 'sanitized' ? (
              <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                نسخة منقّحة للمشاركة: منزوعة التكلفة والأسرار وكود التفعيل — مش نسخة كاملة، والأرباح منها هتقرا «تكلفة غير معروفة».
              </p>
            ) : (
              <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                ملف حساس: يحمل كل شيء بما فيه كود التفعيل والصور — لا يُشارك علنًا.
              </p>
            )}

            <select value={archiveMode} onChange={e => setArchiveMode(e.target.value as 'full' | 'sanitized')}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-surface text-sm">
              <option value="full">نسخة كاملة تشمل كل شيء</option>
              <option value="sanitized">منقّحة للمشاركة (بلا تكلفة/أسرار)</option>
            </select>
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
              <input
                type="checkbox"
                checked={useEncryption}
                onChange={e => setUseEncryption(e.target.checked)}
                className="rounded text-secondary focus:ring-secondary"
              />
              <div className="flex-1">
                <div className="text-sm font-medium flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                  {useEncryption ? <Lock className="w-4 h-4 text-secondary" /> : <Unlock className="w-4 h-4 text-slate-400" />}
                  تشفير النسخة بكلمة مرور (AES-256-GCM)
                </div>
                <div className="text-[11px] text-slate-400">لا تُحفظ كلمة المرور داخل الملف — بدونها لا يمكن فتح النسخة</div>
              </div>
            </label>

            {!useEncryption && (
              <p className="text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
                بدون تشفير: فحص SHA-256 يكشف تلف الملف بس، ومش إثبات مصدر — أي حد يقدر يعدّل الملف ويعيد حساب البصمة. يُنصح بالتشفير بكلمة مرور.
              </p>
            )}
            {useEncryption && (
              <div className="space-y-2.5">
                <div className="relative">
                  <input
                    type={showExportPwd ? 'text' : 'password'}
                    value={exportPassword}
                    onChange={e => setExportPassword(e.target.value)}
                    placeholder="كلمة سر البرنامج"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowExportPwd(v => !v)}
                    className="absolute left-3 top-2.5 text-slate-400 hover:text-slate-600"
                  >
                    {showExportPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <input
                  type={showExportPwd ? 'text' : 'password'}
                  value={exportPasswordConfirm}
                  onChange={e => setExportPasswordConfirm(e.target.value)}
                  placeholder="تأكيد كلمة المرور"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleStartArchiveExport}
                className="px-5 py-2 rounded-xl bg-accent-bg text-white text-sm font-medium hover:bg-emerald-600 disabled:opacity-50"
              >
                {busy ? 'جارٍ التصدير...' : 'اختيار مكان الحفظ والتصدير'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. نافذة طلب كلمة المرور للنسخة المشفرة */}
      {needsPasswordModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-base flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <Lock className="w-5 h-5 text-amber-500" /> نسخة احتياطية مشفّرة
              </h4>
              <button
                type="button"
                onClick={() => { setNeedsPasswordModal(false); setRestorePassword(''); setPasswordError(''); }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              أدخل كلمة المرور لفك تشفير النسخة ومعاينتها قبل الاستعادة:
            </p>
            <div className="relative">
              <input
                type={showRestorePwd ? 'text' : 'password'}
                value={restorePassword}
                onChange={e => setRestorePassword(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && restorePassword) inspectFile(pendingRestorePath, restorePassword); }}
                placeholder="أدخل كلمة مرور فك التشفير"
                autoFocus
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
              />
              <button
                type="button"
                onClick={() => setShowRestorePwd(v => !v)}
                className="absolute left-3 top-2.5 text-slate-400 hover:text-slate-600"
              >
                {showRestorePwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {passwordError && (
              <p className="text-xs text-red-600 dark:text-red-400 font-medium">{passwordError}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setNeedsPasswordModal(false); setRestorePassword(''); setPasswordError(''); }}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy || !restorePassword}
                onClick={() => inspectFile(pendingRestorePath, restorePassword)}
                className="px-5 py-2 rounded-xl bg-accent-bg text-white text-sm font-medium hover:bg-emerald-600 disabled:opacity-50"
              >
                {busy ? 'جارٍ التحقق...' : 'فتح ومعاينة النسخة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. نافذة معاينة ما قبل الاستعادة الكاملة */}
      {inspectPreview && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-surface rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 space-y-4 my-6">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-lg flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <ShieldCheck className="w-5 h-5 text-secondary" /> معاينة وفحص النسخة قبل الاستعادة
              </h4>
              <button type="button" onClick={() => setInspectPreview(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-50 dark:bg-slate-800/70 p-3 rounded-xl border border-slate-200/70 dark:border-slate-700">
              <div><span className="text-slate-400 block">الشركة</span><strong className="text-slate-800 dark:text-slate-100">{inspectPreview.companyName || 'غير مسمى'}</strong></div>
              <div><span className="text-slate-400 block">تاريخ النسخة</span><strong className="text-slate-800 dark:text-slate-100">{formatDateTimeAr(inspectPreview.createdAt)}</strong></div>
              <div><span className="text-slate-400 block">الحجم / الصيغة</span><strong className="text-slate-800 dark:text-slate-100">{formatBytesAr(inspectPreview.fileSize)} • {inspectPreview.encrypted ? 'مشفّرة' : inspectPreview.format === 'legacy-json' ? 'JSON' : 'غير مشفّرة'}</strong></div>
              <div><span className="text-slate-400 block">فحص السلامة</span><strong className="text-emerald-600 dark:text-emerald-400">{inspectPreview.format === 'legacy-json' ? 'بدون فحص سلامة' : inspectPreview.encrypted ? 'مشفّرة + فحص تلف SHA-256 ✓' : 'فحص تلف SHA-256 (مش إثبات مصدر)'}</strong></div>
            </div>

            {/* بند 14: جملة الترخيص قبل التأكيد. كانت بتتحسب في الخلفية وبتتحط في التحذيرات
                في حالة «جهاز آخر» بس، والواجهة ما كانتش بترسم licenseNotice أصلاً — فالمحل
                كان بيأكد استعادة من غير أي كلمة عن مصير التفعيل. */}
            {inspectPreview.licenseNotice && (
              <div className="tint-sky bg-sky-50 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800 rounded-xl p-3">
                <p className="text-xs text-sky-900 dark:text-sky-200 leading-relaxed flex items-start gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{inspectPreview.licenseNotice}</span>
                </p>
              </div>
            )}

            {inspectPreview.settingsAbsent && (
              <div className="tint-amber bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 rounded-xl p-3">
                <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  الملف مش حامل إعدادات المحل — الاسم والشعار الحاليين هيفضلوا زي ما هم بعد الاستعادة.
                </p>
              </div>
            )}

            {Array.isArray(inspectPreview.warnings) && inspectPreview.warnings.length > 0 && (
              <div className="tint-amber bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 rounded-xl p-3 space-y-1.5">
                {inspectPreview.warnings.map((w: string, i: number) => (
                  <p key={i} className="text-xs text-amber-800 dark:text-amber-300 flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}

            {/* AG-P1-restore (أ)(ب)(د): التاريخ، وما سيُحذف بالكلمات، ومكان الرجوع الوحيد */}
            {inspectPreview.restoreImpact && (
              <div className="tint-amber bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 rounded-xl p-3 space-y-2 text-xs text-amber-900 dark:text-amber-200">
                <p className="leading-relaxed font-medium">
                  {restoreDateWarning(inspectPreview.restoreImpact.backupDate, inspectPreview.restoreImpact.liveLatestActivityAt)}
                </p>
                <p className="leading-relaxed">
                  {restoreDeletionWords(inspectPreview.restoreImpact.removedByTable)}
                </p>
                <p className="leading-relaxed font-medium">
                  {confirmSafetyBackup ? safetyCopyOnlyWayBack() : noSafetyCopyWarning()}
                </p>
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-3 py-2">البيان</th>
                    <th className="px-3 py-2">داخل النسخة</th>
                    <th className="px-3 py-2">الوضع الحالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/70">
                  {[
                    ['العملاء', inspectPreview.tableCounts?.customers, inspectPreview.currentStats?.tableCounts?.customers],
                    ['الأصناف', inspectPreview.tableCounts?.products, inspectPreview.currentStats?.tableCounts?.products],
                    ['فواتير البيع', inspectPreview.tableCounts?.invoices, inspectPreview.currentStats?.tableCounts?.invoices],
                    ['التحصيلات', inspectPreview.tableCounts?.collections, inspectPreview.currentStats?.tableCounts?.collections],
                    ['تسويات العملاء', inspectPreview.tableCounts?.customerSettlements, inspectPreview.currentStats?.tableCounts?.customerSettlements],
                    ['فواتير المشتريات', inspectPreview.tableCounts?.stockReceipts, inspectPreview.currentStats?.tableCounts?.stockReceipts],
                    ['بضاعة أول المدة', inspectPreview.tableCounts?.openingInventoryDocs, inspectPreview.currentStats?.tableCounts?.openingInventoryDocs],
                    ['المصروفات', inspectPreview.tableCounts?.expenses, inspectPreview.currentStats?.tableCounts?.expenses],
                    ['حركات المخزون والتدقيق', (inspectPreview.tableCounts?.stockMovements || 0) + (inspectPreview.tableCounts?.auditLogs || 0), (inspectPreview.currentStats?.tableCounts?.stockMovements || 0) + (inspectPreview.currentStats?.tableCounts?.auditLogs || 0)],
                    ['إجمالي المبيعات', `${toAmount(inspectPreview.financialSummary?.totalInvoicesSales).toLocaleString()} ج.م`, `${toAmount(inspectPreview.currentStats?.financialSummary?.totalInvoicesSales).toLocaleString()} ج.م`],
                    ['شعار الشركة', inspectPreview.hasLogo ? 'موجود في النسخة' : (inspectPreview.currentStats?.hasLogo ? 'غير موجود — الشعار الحالي هيتمسح' : 'غير موجود'), inspectPreview.currentStats?.hasLogo ? 'موجود' : 'غير موجود']
                  ].map(([label, incomingVal, currentVal], idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200">{label}</td>
                      <td className="px-3 py-1.5 font-mono text-emerald-700 dark:text-emerald-400">{incomingVal}</td>
                      <td className="px-3 py-1.5 font-mono text-slate-500 dark:text-slate-400">{currentVal}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmSafetyBackup}
                onChange={e => setConfirmSafetyBackup(e.target.checked)}
                className="rounded text-secondary focus:ring-secondary"
              />
              إنشاء نسخة أمان تلقائية لبياناتي الحالية قبل الاستبدال (موصى به جداً)
            </label>

            <details className="text-[11px] text-slate-500 dark:text-slate-400">
              <summary className="cursor-pointer">تفاصيل الاستعادة</summary>
              استبدال كامل + تراجع عند الخطأ
            </details>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInspectPreview(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmRestore}
                className="px-5 py-2.5 rounded-xl bg-accent-bg text-white text-sm font-bold hover:bg-emerald-600 disabled:opacity-50"
              >
                {busy ? 'جارٍ الاستعادة والتحقق...' : 'تأكيد الاستعادة الكاملة الآن'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. نافذة إعداد كلمة مرور تشفير النسخ التلقائي */}
      {showAutoEncryptModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-base flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <Lock className="w-5 h-5 text-secondary" /> تشفير النسخ الاحتياطي التلقائي
              </h4>
              <button
                type="button"
                onClick={() => { setShowAutoEncryptModal(false); setAutoEncryptPwd(''); setAutoEncryptConfirm(''); }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              احفظ كلمة المرور في مكان آمن
            </p>
            <input
              type="password"
              value={autoEncryptPwd}
              onChange={e => setAutoEncryptPwd(e.target.value)}
              placeholder="كلمة مرور التشفير (8 أحرف على الأقل)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
            />
            <input
              type="password"
              value={autoEncryptConfirm}
              onChange={e => setAutoEncryptConfirm(e.target.value)}
              placeholder="تأكيد كلمة المرور"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => { setShowAutoEncryptModal(false); setAutoEncryptPwd(''); setAutoEncryptConfirm(''); }}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={autoEncryptBusy}
                onClick={handleSaveAutoEncrypt}
                className="px-5 py-2 rounded-xl bg-accent-bg text-white text-sm font-medium hover:bg-emerald-600 disabled:opacity-50"
              >
                {autoEncryptBusy ? 'جارٍ الحفظ...' : 'حفظ وتفعيل التشفير'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
