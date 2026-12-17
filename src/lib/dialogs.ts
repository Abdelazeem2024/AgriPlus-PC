/**
 * حوارات آمنة — في Electron تستخدم dialog النظامي عبر sendSync
 * ثم تعيد التركيز للنافذة (حل جذري لتجمد الإدخال)
 */

function restoreFocus() {
  setTimeout(() => {
    try {
      window.focus();
      document.body.style.pointerEvents = "auto";
      document.documentElement.style.pointerEvents = "auto";
      (window as any).electronAPI?.focusWindow?.();
    } catch { /* ignore */ }
  }, 30);
}

/**
 * خطاف قياس الحوارات (قرار ١٤ ديسمبر): أي بوابة بتسأل المستخدم (تأكيد/تحذير) لازم تتقاس —
 * «التأكيد ظهر» مش دليل إن **الرفض بيوقف الحفظ**. الخطاف ده بيزرع رد الحوار في وضع الاختبار
 * فقط، و`undefined` في الإنتاج (زي `applyQueuedSyncOps`).
 */
let confirmOverride: ((message: string) => boolean) | null = null;
let alertSink: ((message: string) => void) | null = null;

export function __setDialogSeamForTest(seam: { confirm?: ((message: string) => boolean) | null; alert?: ((message: string) => void) | null } | null): void {
  if (process.env.NODE_ENV === 'production') return;
  confirmOverride = seam && typeof seam.confirm === 'function' ? seam.confirm : null;
  alertSink = seam && typeof seam.alert === 'function' ? seam.alert : null;
}

export function appAlert(message: string): void {
  try {
    if (alertSink) { alertSink(String(message)); return; }
    const api = (window as any).electronAPI;
    if (api?.showMessageSync) {
      api.showMessageSync(String(message));
    } else {
      window.alert(String(message));
    }
  } finally {
    restoreFocus();
  }
}

export function appConfirm(message: string): boolean {
  try {
    if (confirmOverride) return !!confirmOverride(String(message));
    const api = (window as any).electronAPI;
    if (api?.showConfirmSync) {
      return !!api.showConfirmSync(String(message));
    }
    return window.confirm(String(message));
  } finally {
    restoreFocus();
  }
}

/**
 * tip30-٧ (حكم المالك، 11 ديسمبر): حوار خطر — سؤال قصير في message وتفاصيل في detail.
 * نافذة الرسائل في ويندوز مالهاش تمرير، فالنص الطويل بيتقص؛ الرسالة القصيرة هي الإصلاح
 * الحقيقي، والتفاصيل بتيجي تحتها بخط أصغر. الافتراضي في main.cjs «إلغاء» مش «احذف».
 */
export function appConfirmDanger(message: string, detail: string): boolean {
  try {
    const api = (window as any).electronAPI;
    if (api?.showConfirmSync) {
      return !!api.showConfirmSync({ message: String(message), detail: String(detail), danger: true });
    }
    return window.confirm(`${message}\n\n${detail}`);
  } finally {
    restoreFocus();
  }
}

export function closeDialog() {}
export function subscribeDialog(_fn: any) { return () => {}; }
