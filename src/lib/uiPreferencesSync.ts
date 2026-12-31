/**
 * B5 (1.7.49): مزامنة تفضيلات الواجهة للعملية الرئيسية عند **أي** تغيير،
 * مش عند تبديل الوضع الليلي بس. فئة مصروف جديدة، إشعار اتقرا/اتشاف، أو
 * كود دعوة اتولّد — كلها كانت بتفضل في localStorage لحد ما المحل يبدّل
 * الوضع الليلي، فالنسخة المجدولة تحمل حالة قديمة. أي كاتب لتفضيلة
 * بينادي `notifyUiPreferencesChanged` وAppContext بيسمع وبيزامن.
 */
export const UI_PREFERENCES_CHANGED_EVENT = 'agri-ui-preferences-changed';

export function notifyUiPreferencesChanged(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(UI_PREFERENCES_CHANGED_EVENT));
    }
  } catch { /* المزامنة مش عرض حياة */ }
}

function readList(key: string): string[] | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.map(String) : undefined;
  } catch { return undefined; }
}

/** منخفض ٣٩: اختيار السمة الصريح وحده يُحفظ ويُزامن ويُنسخ. غياب
 * `darkMode` من التخزين = متابعة الجهاز، فلا يخرج في أي حمولة كأنه
 * اختيار مستخدم — وإلا ثبّتته الاستعادة على جهاز آخر. */
export function explicitDarkModeChoice(): boolean | undefined {
  try {
    const v = localStorage.getItem('darkMode');
    return v === null ? undefined : v === 'true';
  } catch { return undefined; }
}

export function collectUiPreferences(_darkMode?: boolean): Record<string, unknown> {
  const choice = explicitDarkModeChoice();
  return {
    ...(choice !== undefined ? { darkMode: choice } : {}),
    darkDefaultFlag: localStorage.getItem('agri-dark-default-v175') || '1',
    inviteCode: localStorage.getItem('agp_reward_invite_code_v2') || undefined,
    expenseCustomCategories: readList('agri-expense-custom-categories'),
    readNotificationIds: readList('agri-read-notifications-v1'),
    seenNotificationIds: readList('agri-seen-notifications-v1')
  };
}

export function syncUiPreferencesNow(darkMode?: boolean): void {
  try {
    void (window as any).electronAPI?.syncUiPreferences?.(collectUiPreferences(darkMode));
  } catch { /* النسخ اليدوي يمرّر تفضيلاته مباشرة */ }
}
