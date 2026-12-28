/**
 * عدّاد الجرس الأحمر (حكم المالك ١٩ ديسمبر): يظهر فقط بعدد الإشعارات
 * الجديدة غير المقروءة (تحديث/إعلان)، ويختفي بعد فتح الإشعارات.
 * تنبيهات نقص المخزون تظهر داخل القائمة بلا عدد أحمر وبلا صوت.
 */
import { notifyUiPreferencesChanged } from './uiPreferencesSync.ts';

export const READ_NOTIFICATIONS_KEY = 'agri-read-notifications-v1';

type Store = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
function defaultStore(): Store | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}
function readIds(store: Store | null): string[] {
  if (!store) return [];
  try {
    const raw = store.getItem(READ_NOTIFICATIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch { return []; }
}
export function countUnreadNotifications(ids: string[], store: Store | null = defaultStore()): number {
  const clean = Array.from(new Set((ids || []).map(id => String(id || '').trim()).filter(Boolean)));
  // M24: أول تشغيل/مخزن فاضي يزرع الموجود مقروءاً بصمت — لا أحمر على قديم.
  let raw: string | null = null;
  try { raw = store ? store.getItem(READ_NOTIFICATIONS_KEY) : null; } catch { raw = null; }
  if (store && (raw == null || raw === '[]')) {
    if (clean.length) markNotificationsRead(clean, store);
    return 0;
  }
  const read = new Set(readIds(store));
  return clean.filter(id => !read.has(id)).length;
}
export function markNotificationsRead(ids: string[], store: Store | null = defaultStore()): void {
  if (!store) return;
  const clean = Array.from(new Set((ids || []).map(id => String(id || '').trim()).filter(Boolean)));
  const merged = Array.from(new Set([...readIds(store).filter(id => !clean.includes(id)), ...clean])).slice(-500);
  try { store.setItem(READ_NOTIFICATIONS_KEY, JSON.stringify(merged)); notifyUiPreferencesChanged(); } catch { /* العدد مش عرض حياة */ }
}
