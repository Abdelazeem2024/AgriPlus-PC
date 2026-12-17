/**
 * «فيه شغل مش محفوظ»: الشاشة بتقول للـmain إن فيه فاتورة فيها سطور ولسه ما اتحفظتش، والـmain
 * بيسأل قبل الإغلاق. الحالة محلية في الشاشة (مش في القاعدة)، فمفيش flush بيمسكها — السؤال هو
 * اللي بيمنع الضياع. (مقاس: فاتورة ١٠ سطور ⇒ صفر صفوف على القرص بعد الإغلاق، بلا تحذير.)
 */
const KEY = '__AGRI_UNSAVED_WORK__';
const tracked = new Set<symbol>();
let legacy = false;
function publish() { try { (window as any)[KEY] = legacy || tracked.size > 0; } catch {} }
export function registerUnsavedWork(hasWork: boolean): () => void {
  const id = Symbol();
  if (hasWork) tracked.add(id);
  publish();
  return () => { tracked.delete(id); publish(); };
}

export function setUnsavedWork(hasWork: boolean): void {
  legacy = !!hasWork;
  publish();
}

export function hasUnsavedWork(): boolean {
  try { return (window as any)[KEY] === true; } catch { return false; }
}
