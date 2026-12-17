/**
 * AGP-156 — قفل الخمول لصفحة الأرباح.
 *
 * المقاس على البناء المسلَّم: الصفحة كانت بتقفل عند **الخروج** بس. محل يسيب الجهاز مفتوح على
 * صفحة الأرباح (أو يفتحها ويقوم لعميل) — الأرباح تفضل مكشوفة لآخر النهار. حد المحاولات
 * (`verifyProfitPassword`) بيحمي **الدخول**، ومش بيحمي **الشاشة المفتوحة**.
 *
 * القرار هنا: قفل تلقائي بعد ٥ دقايق **بلا نشاط** (ماوس/كيبورد/لمس/تمرير)، والعدّاد بيرجع من
 * أوله مع أي نشاط. المدة ثابت واحد قابل للتغيير في مكان واحد.
 *
 * الدالة دي هي الوحدة اللي الصفحة بتستخدمها، والفحص بيشغّلها بنفسه — مش بيدوّر على نص.
 */
export const PROFIT_IDLE_LOCK_MS = 5 * 60 * 1000;

/** كل قد إيه الصفحة تسأل «فيه خمول؟». أقصر من المدة بكتير عشان القفل ييجي في وقته. */
export const PROFIT_IDLE_TICK_MS = 15 * 1000;

export type IdleLock = {
  /** نشاط من المستخدم — العدّاد يرجع من أوله */
  noteActivity(at?: number): void;
  /** تسأل الساعة: خلاص نقفل؟ */
  tick(now?: number): boolean;
  lastActivityAt(): number;
  idleFor(now?: number): number;
};

export type IdleLockOptions = {
  now?: () => number;
  idleMs?: number;
  onLock: () => void;
};

export function createIdleLock(options: IdleLockOptions): IdleLock {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const idleMs = Number.isFinite(options.idleMs) && Number(options.idleMs) > 0 ? Number(options.idleMs) : PROFIT_IDLE_LOCK_MS;
  let last = now();
  let locked = false;
  return {
    noteActivity(at) {
      // بعد ما يقفل، النشاط ما بيفتحش الشاشة — القفل بيتشال بالدخول بكلمة السر بس.
      if (locked) return;
      last = typeof at === 'number' ? at : now();
    },
    tick(at) {
      if (locked) return true;
      const t = typeof at === 'number' ? at : now();
      if (t - last >= idleMs) {
        locked = true;
        options.onLock();
        return true;
      }
      return false;
    },
    lastActivityAt() { return last; },
    idleFor(at) { return (typeof at === 'number' ? at : now()) - last; }
  };
}
