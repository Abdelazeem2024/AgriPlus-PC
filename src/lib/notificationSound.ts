/**
 * صوت الإشعار (F-sound، حكم المالك ١٨ ديسمبر): صوت قصير عند وصول إعلان/تحديث
 * جديد فقط — لا عند كل فتح، ولا تكرار لنفس الإشعار. المعرّفات المشاهدة بتتحفظ
 * محلياً، وأول تشغيل بيزرع الموجود بصمت (مش وصول جديد أثناء الاستخدام).
 */

import { notifyUiPreferencesChanged } from './uiPreferencesSync.ts';

export const SEEN_NOTIFICATIONS_KEY = 'agri-seen-notifications-v1';

type SeenStore = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function defaultStore(): SeenStore | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * يرجّع المعرّفات الجديدة فعلاً ويسجّل الكل كمشاهد.
 * أول مرة (مفيش مخزن): زرع صامت بلا «جديد». مخزن تالف: زرع صامت برضه.
 */
export function takeNewNotificationIds(ids: string[], store: SeenStore | null = defaultStore()): string[] {
  const clean = Array.from(new Set((ids || []).map(id => String(id || '').trim()).filter(Boolean)));
  if (!store) return [];
  let raw: string | null = null;
  try { raw = store.getItem(SEEN_NOTIFICATIONS_KEY); } catch { return []; }
  let seen: string[] | null = null;
  if (raw != null) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) seen = parsed.map(String);
    } catch { seen = null; }
  }
  // الحالية في الآخر عشان ما تتطردش من الحد وترجع تصوّت تاني (refire).
  const merged = Array.from(new Set([...(seen || []).filter(id => !clean.includes(id)), ...clean])).slice(-500);
  try { store.setItem(SEEN_NOTIFICATIONS_KEY, JSON.stringify(merged)); notifyUiPreferencesChanged(); } catch { /* الصوت مش عرض حياة */ }
  // مخزن فاضي (بعد مسح/استعادة) زرع صامت زي أول مرة — مش موجة أصوات قديمة.
  if (seen == null || seen.length === 0) return [];
  const seenSet = new Set(seen);
  return clean.filter(id => !seenSet.has(id));
}

let audioCtx: AudioContext | null = null;

/** نغمة قصيرة واحدة. أي فشل (سياسة تشغيل/لا صوت) بيعدّي بصمت. */
export function playNotificationSound(): void {
  try {
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return;
    audioCtx = audioCtx || new Ctor();
    const ctx = audioCtx as AudioContext;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.25);
  } catch { /* بلا صوت */ }
}

/** الوصول الجديد بس بيصوّت، مرة واحدة مهما كان عدد الجدد. */
export function notifyNewArrivals(ids: string[]): string[] {
  const fresh = takeNewNotificationIds(ids);
  if (fresh.length > 0) playNotificationSound();
  return fresh;
}
