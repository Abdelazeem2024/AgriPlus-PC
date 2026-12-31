const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  desktopUpdates: {
    state: () => ipcRenderer.invoke('agri-update:state'),
    check: () => ipcRenderer.invoke('agri-update:check'),
    dismiss: () => ipcRenderer.invoke('agri-update:dismiss'),
    download: () => ipcRenderer.invoke('agri-update:download'),
    install: () => ipcRenderer.invoke('agri-update:install'),
    approve: () => ipcRenderer.invoke('agri-update:approve'),
    setAutoUpdate: (enabled) => ipcRenderer.invoke('agri-update:set-auto', enabled === true),
    online: () => ipcRenderer.send('agri-update:online'),
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('agri-update:state', listener);
      return () => ipcRenderer.removeListener('agri-update:state', listener);
    },
    onInstallFlush: (callback) => {
      const listener = (_event, token) => {
        Promise.resolve().then(callback).then(
          (ok) => ipcRenderer.send('agri-update:flush-result', token, ok === true),
          () => ipcRenderer.send('agri-update:flush-result', token, false)
        );
      };
      ipcRenderer.on('agri-update:flush', listener);
      return () => ipcRenderer.removeListener('agri-update:flush', listener);
    }
  },
  getMachineId: () => ipcRenderer.invoke('get-machine-id'),
  getAppPath: () => ipcRenderer.invoke('get-app-path'),
  getUserDataPath: () => ipcRenderer.invoke('get-user-data-path'),
  saveFileDialog: (options) => ipcRenderer.invoke('save-file-dialog', options),
  openFileDialog: (options) => ipcRenderer.invoke('open-file-dialog', options),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),

  // SQLite Database & Auth
  dbInitStatus: () => ipcRenderer.invoke('db-init-status'),
  dbLoad: () => ipcRenderer.invoke('db-load'),
  dbSave: (data, options) => ipcRenderer.invoke('db-save', data, options),
  dbInvoiceItems: (ids) => ipcRenderer.invoke('db-invoice-items', ids),
  dbResolveMoneyMark: (table, id, field, value) => ipcRenderer.invoke('db-resolve-money-mark', table, id, field, value),
  dbIntegrityReport: () => ipcRenderer.invoke('db-integrity-report'),
  dbNextInvoiceNumber: () => ipcRenderer.invoke('db-next-invoice-number'),
  dbExportJson: (opts) => ipcRenderer.invoke('db-export-json', opts || {}),
  // Band A: مسار ملف فقط — محتوى JSON لا يعبر للواجهة
  dbExportJsonFile: (opts) => ipcRenderer.invoke('db-export-json-file', opts || {}),
  dbImportJsonFile: (opts) => ipcRenderer.invoke('db-import-json-file', opts || {}),
  dbArchivePreview: (year) => ipcRenderer.invoke('db-archive-preview', year),
  dbArchiveOldYears: (opts) => ipcRenderer.invoke('db-archive-old-years', opts || {}),
  dbArchivePaidOld: (opts) => ipcRenderer.invoke('db-archive-paid-old', opts || {}),
  dbMergeArchiveFile: (opts) => ipcRenderer.invoke('db-merge-archive-file', opts || {}),
  dbImportJson: (json, absentFromFile, opts) => ipcRenderer.invoke('db-import-json', json, absentFromFile, opts || undefined),
  // (ب-٢): تحضير الاستيراد بلا كتابة — الواجهة تعيد تخصيص التكلفة في الذاكرة ثم تحفظ مرة واحدة.
  dbPrepareImportJson: (json, absentFromFile) => ipcRenderer.invoke('db-prepare-import-json', json, absentFromFile),
  dbDismissMigrationNotice: () => ipcRenderer.invoke('db-dismiss-migration-notice'),
  dbPath: () => ipcRenderer.invoke('db-path'),
  dbRecoveryOptions: () => ipcRenderer.invoke('db-recovery-options'),
  dbRecoverFromFile: (filePath) => ipcRenderer.invoke('db-recover-from-file', filePath),
  dbRecoveryPickFile: () => ipcRenderer.invoke('db-recovery-pick-file'),
  dbRecoveryInspectFile: (filePath, password) => ipcRenderer.invoke('db-recovery-inspect-file', filePath, password),
  dbAckInvoiceSeqWarning: () => ipcRenderer.invoke('db-ack-invoice-seq-warning'),
  dbRecoverFromArchive: (filePath, password) => ipcRenderer.invoke('db-recover-from-archive', filePath, password),
  authVerifyProfitPassword: (password) => ipcRenderer.invoke('auth-verify-profit-password', password),
  authSetProfitPassword: (oldPassword, newPassword) => ipcRenderer.invoke('auth-set-profit-password', oldPassword, newPassword),
  authRegenerateProfitRecovery: (password) => ipcRenderer.invoke('auth-regenerate-profit-recovery', password),
  authResetProfitRecoveryCode: (code, newPassword) => ipcRenderer.invoke('auth-reset-profit-recovery-code', code, newPassword),
  authResetProfitDeveloperCode: (token, newPassword) => ipcRenderer.invoke('auth-reset-profit-developer-token', token, newPassword),
  authProfitRecoveryDevice: () => ipcRenderer.invoke('auth-profit-recovery-device'),
  authClearAllData: (password, opts) => ipcRenderer.invoke('auth-clear-all-data', password, opts || {}),
  // D2: إقرار الختم المعلّق (قطع كهرباء) بكلمة سر الأرباح — لقطة وتدقيق في القاعدة.
  dbAcknowledgePendingSeal: (password) => ipcRenderer.invoke('db-acknowledge-pending-seal', password),

  // ١٢ ديسمبر (قارئ L): إشعار تغيّر البيانات من نافذة تانية — الشاشة بتعيد التحميل بدل ما تفضل
  // على رقم قديم للأبد (خطر إدخال مزدوج).
  onDbChangedExternal: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('db-changed-external', handler);
    return () => ipcRenderer.removeListener('db-changed-external', handler);
  },

  // محاولة فتح نسخة تانية اتقفلت — إشعار صريح في النافذة المفتوحة.
  onSecondInstanceNotice: (callback) => {
    const handler = (_event, payload) => callback(payload && payload.message ? String(payload.message) : '');
    ipcRenderer.on('second-instance-notice', handler);
    return () => ipcRenderer.removeListener('second-instance-notice', handler);
  },

  // Close flush coordination
  onRequestFlushBeforeClose: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('app-request-flush-before-close', handler);
    return () => ipcRenderer.removeListener('app-request-flush-before-close', handler);
  },
  notifyFlushComplete: () => ipcRenderer.send('app-flush-complete'),

  // مزامنة الشاشة قبل النسخ المجدول: النتيجة الصريحة (نجاح + طابور فارغ)
  // ترجع للعملية الرئيسية، والفشل/الاستثناء يرجع فشلًا مسمّى لا نجاحًا.
  onAutoBackupFlush: (callback) => {
    const listener = (_event, token) => {
      Promise.resolve().then(callback).then(
        (result) => ipcRenderer.send('agri-auto-backup:flush-result', token, result || { success: false, drained: false }),
        (e) => ipcRenderer.send('agri-auto-backup:flush-result', token,
          { success: false, drained: false, error: String((e && e.message) || e || 'فشلت مزامنة الشاشة') })
      );
    };
    ipcRenderer.on('agri-auto-backup:flush', listener);
    return () => ipcRenderer.removeListener('agri-auto-backup:flush', listener);
  },

  // Backup & Restore (.agpbackup + Auto Backup)
  backupConfigGet: () => ipcRenderer.invoke('backup-config-get'),
  backupConfigUpdate: (patch) => ipcRenderer.invoke('backup-config-update', patch),
  backupConfigChooseFolder: () => ipcRenderer.invoke('backup-config-choose-folder'),
  backupConfigSetEnabled: (enabled) => ipcRenderer.invoke('backup-config-set-enabled', enabled),
  backupSetAutoPassword: (password, enableEncryption) => ipcRenderer.invoke('backup-set-auto-password', password, enableEncryption),
  backupRunNow: (uiPreferences) => ipcRenderer.invoke('backup-run-now', uiPreferences),
  syncUiPreferences: (uiPreferences) => ipcRenderer.invoke('ui-preferences-sync', uiPreferences),
  backupListFolder: () => ipcRenderer.invoke('backup-list-folder'),
  backupExportArchive: (options) => ipcRenderer.invoke('backup-export-archive', options),
  backupPickFile: () => ipcRenderer.invoke('backup-pick-file'),
  backupInspectArchive: (filePath, password, ownArchiveConfirmed) => ipcRenderer.invoke('backup-inspect-archive', filePath, password, ownArchiveConfirmed),
  backupRestoreArchive: (options) => ipcRenderer.invoke('backup-restore-archive', options),
  onBackupProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('backup-progress', handler);
    return () => ipcRenderer.removeListener('backup-progress', handler);
  },

  // License
  licenseValidate: (code, machineId) => ipcRenderer.invoke('license-validate', code, machineId),
  // ١٢ ديسمبر (مراجعة 1.7.33): قراءة الحافظة من العملية الرئيسية — navigator.clipboard.readText
  // بترمي NotAllowedError جوه Electron، فزرار «لصق من الحافظة» كان ميت.
  readClipboardText: () => ipcRenderer.invoke('read-clipboard-text'),
  writeClipboardText: (text) => ipcRenderer.invoke('write-clipboard-text', text),
  focusWindow: () => ipcRenderer.invoke('focus-window'),
  printToPdf: (pageSpec) => ipcRenderer.invoke('print-to-pdf', pageSpec),
  // pageSpec اختياري: { widthMicrons, heightMicrons } — ورقة الفاتورة بتبعت مقاسها (بند 14).
  // التقارير التانية بتبعت من غير البارامتر ده، فبتاخد A4 زي الأول.
  exportHtmlToPdf: (html, suggestedFileName, pageSpec) => ipcRenderer.invoke('export-html-to-pdf', html, suggestedFileName, pageSpec),
  printHtmlReport: (html, pageSpec) => ipcRenderer.invoke('print-html-report', html, pageSpec),
  saveReportBinary: (base64, suggestedFileName) => ipcRenderer.invoke('save-report-binary', base64, suggestedFileName),
  revealFile: (filePath) => ipcRenderer.invoke('reveal-file', filePath),
  showMessageSync: (message) => ipcRenderer.sendSync('show-message-sync', message),
  showConfirmSync: (payload) => ipcRenderer.sendSync('show-confirm-sync', payload),

  // ربط الموبايل
  syncStatus: () => ipcRenderer.invoke('sync-status'),
  syncEnable: (enabled) => ipcRenderer.invoke('sync-enable', enabled),
  syncPairingCode: () => ipcRenderer.invoke('sync-pairing-code'),
  syncRevokeDevice: (deviceId) => ipcRenderer.invoke('sync-revoke-device', deviceId),
  syncPendingOps: () => ipcRenderer.invoke('sync-pending-ops'),
  syncMarkApplied: (ids, failure) => ipcRenderer.invoke('sync-mark-applied', ids, failure),
  syncFailedOps: () => ipcRenderer.invoke('sync-failed-ops'),
  syncRetryFailed: (ids) => ipcRenderer.invoke('sync-retry-failed', ids),
  syncConflicts: () => ipcRenderer.invoke('sync-conflicts'),
  syncReviewConflict: (id) => ipcRenderer.invoke('sync-review-conflict', id),
  syncLedgerConsistency: () => ipcRenderer.invoke('sync-ledger-consistency'),
  onSyncEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('sync:event', handler);
    return () => ipcRenderer.removeListener('sync:event', handler);
  },

  // AI Voice & Read-only Queries
  aiVoiceStatus: () => ipcRenderer.invoke('ai-voice-status'),
  aiVoiceDownloadModel: () => ipcRenderer.invoke('ai-voice-download-model'),
  aiVoiceAvailable: () => ipcRenderer.invoke('ai-voice-available'),
  aiTranscribeAudio: (wavBase64) => ipcRenderer.invoke('ai-transcribe-audio', wavBase64),
  aiQueryStockMovements: (params) => ipcRenderer.invoke('ai-query-stock-movements', params),
  aiQueryAuditLogs: (params) => ipcRenderer.invoke('ai-query-audit-logs', params),
  onAiVoiceDownloadProgress: (callback) => {
    ipcRenderer.on('ai-voice-download-progress', (_event, received, total) => callback(received, total));
  }
});
