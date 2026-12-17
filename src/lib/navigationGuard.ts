/**
 * حارس التنقّل الداخلي — «فيه شغل مش محفوظ» قبل الخروج من الشاشة.
 *
 * العيب المقيس: `beforeunload` بيحمي **إغلاق البرنامج** بس. التنقّل جوّه البرنامج (سايدبار أو أي
 * رابط داخلي) كان بيمشي بلا سؤال، وسطور فاتورة لسه ما اتحفظتش بتضيع. الحالة محلية في الشاشة
 * (`useUnsavedWork`) ومالهاش صف في القاعدة، فمفيش flush بيمسكها — السؤال هو الحارس الوحيد.
 *
 * الحارس في مكان واحد (مستمع واحد على `document` في مرحلة الالتقاط) بدل ما يتكرر في كل زر:
 *  - بيسأل بس لو فيه شغل مش محفوظ مسجَّل من الشاشة الحالية.
 *  - بيتجاهل النقرات اللي مش تنقّل: أزرار عادية، روابط خارجية، نفس الصفحة، تاب جديد/كليك بالعجلة.
 *  - الرفض بيمنع الحدث قبل ما الراوتر يشوفه، فالصفحة ما بتتغيّرش والشغل بيفضل مكانه.
 */
import { hasUnsavedWork } from './unsavedWork';
import { appConfirm } from './dialogs';

export const UNSAVED_NAVIGATION_MESSAGE =
  'فيه شغل مش محفوظ في الشاشة دي — لو خرجت هيتضيع.\nهل تخرج من الشاشة؟';

/** هل النقرة دي تنقّل داخلي لصفحة تانية؟ (بتتاخد كدالة عشان تتقاس لوحدها) */
export function isInternalNavigationClick(target: EventTarget | null, currentPath: string): boolean {
  const el = (target as any)?.closest?.('a[href]');
  if (!el) return false;
  const href = String(el.getAttribute('href') || '');
  if (!href || href.startsWith('#') || /^[a-z]+:/i.test(href) && !/^https?:/i.test(href)) return false;
  if (/^https?:/i.test(href)) {
    // رابط خارجي بنفس الأصل بيتنقّل، وبأصل تاني بيفتح صفحة برّه — الاتنين ما بيهدّدوش الشغل المحلي.
    try {
      const u = new URL(href, 'http://local.invalid');
      if (u.origin !== 'http://local.invalid') return false;
      return u.pathname !== currentPath;
    } catch { return false; }
  }
  const path = href.split('?')[0].split('#')[0];
  return path !== currentPath;
}

export function installUnsavedNavigationGuard(doc: Document = document): () => void {
  const onClick = (event: Event) => {
    if (!hasUnsavedWork()) return;
    const mouse = event as MouseEvent;
    if (mouse.defaultPrevented || mouse.button !== 0 || mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.altKey) return;
    const currentPath = (doc.defaultView as any)?.location?.pathname || '';
    if (!isInternalNavigationClick(event.target, currentPath)) return;
    if (appConfirm(UNSAVED_NAVIGATION_MESSAGE)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  doc.addEventListener('click', onClick, true);
  return () => doc.removeEventListener('click', onClick, true);
}
