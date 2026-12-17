/**
 * M-97 — قفل تلقائي لبيانات الأرباح بعد خمول.
 *
 * كان `profitUnlocked` بيفضل `true` لحد ما المستخدم يدوس زرار القفل بنفسه، فجهاز محل مفتوح على
 * الشاشة بيسيب الأرباح مكشوفة لآخر طول اليوم. القرار: قفل تلقائي بعد ٥ دقايق خمول.
 *
 * المنطق هنا (مش جوه المكوّن) عشان يتقاس بمؤقتات مزيفة بدون شاشة.
 */
export const PROFIT_UNLOCK_IDLE_MS = 5 * 60 * 1000;

export type ProfitIdleLockTimers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

export function createProfitIdleLock(opts: {
  onLock: () => void;
  idleMs?: number;
  timers?: ProfitIdleLockTimers;
}) {
  const idleMs = Number.isFinite(opts.idleMs) ? Number(opts.idleMs) : PROFIT_UNLOCK_IDLE_MS;
  const timers: ProfitIdleLockTimers = opts.timers || {
    set: (fn, ms) => setTimeout(fn, ms) as unknown,
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
  };
  let handle: unknown = null;
  const dispose = () => {
    if (handle !== null) { timers.clear(handle); handle = null; }
  };
  // أي نشاط بيرجّع العدّاد من أوله — «خمول» يعني مفيش نشاط ٥ دقايق، مش ٥ دقايق من الفتح.
  const arm = () => {
    dispose();
    handle = timers.set(() => { handle = null; opts.onLock(); }, idleMs);
  };
  return { arm, dispose, idleMs };
}
