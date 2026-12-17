/**
 * tip30-شعار-ب: خانة الشعار بتعرض **صورة أو مفيش**.
 *
 * الشعار بيتحط في الورق كـ`<img src>`، والقيمة بتيجي من الإعدادات وممكن من استيراد نسخة
 * احتياطية. قبل كده كان أي نص بيتعرض كـ`<span class="logo-text">` — فشعار بايظ أو نص من
 * استيراد بيطبع جوه هيدر التقرير (جدار base64، أو "شعار المحل & شركاه"). الشعار مش مكان نص.
 *
 * القانون هنا واحد للورق وللإعدادات:
 * - صورة معروفة النوع **data URL بصيغة base64** ⇒ صورة.
 * - أي حاجة تانية ⇒ **مفيش شعار**، والقيمة ما تتطبعش، والإعدادات تقول «الشعار مش مقروء».
 *
 * SVG مسموح كـbase64 بس — مش `data:image/svg+xml,<svg…>` نصية: الاتنين بيروحوا `<img src>`
 * والسكربت ما بيتنفّذش، بس الشكل النصي بيسمح بحقن `"` و`<` جوه الخاصية، فبندخّل الشكل اللي
 * ما بيسمحش بده.
 */
const LOGO_DATA_URL = /^data:image\/(png|jpe?g|webp|gif|bmp|svg\+xml);base64,[A-Za-z0-9+/=\r\n]+$/i;

/**
 * ١١ ديسمبر — مسار الملف اتشال من «صورة مقروءة» بعد قياس حقيقي:
 * الورق بيتكتب في ملف مؤقت في Temp وبيتحمّل بـ`loadFile` (`electron/main.cjs:634-640`)، فأي مسار
 * زي `/logos/mark.svg` بيتحلّ من جذر القرص ⇒ `file:///C:/logos/mark.svg` **مش موجود**، والنتيجة
 * أيقونة صورة مكسورة على هيدر التقرير (مقيس بـChrome: `naturalWidth = 0` وصورة الشاشة في
 * `/downloads/logo-path-broken.png`). والشعار في الإعدادات بيتخزّن data URL أصلاً
 * (`Settings.tsx:65-66` بيعمل canvas ⇒ `toDataURL`)، فالمسار ما بييجيش غير من استيراد أو تعديل يد.
 * فالقاعدة اللي المالك أصدرها: **خانة الشعار بتعرض صورة أو مفيش** — والمسار مش صورة مقروءة.
 */

/** نوع قيمة الشعار: مفيش شعار، صورة مقروءة، أو قيمة مش صورة (تتعامل كـ«مفيش شعار»). */
export type LogoStatus = 'none' | 'ok' | 'unreadable';

export function logoStatus(raw: unknown): LogoStatus {
  const s = String(raw ?? '').trim();
  if (!s) return 'none';
  if (LOGO_DATA_URL.test(s)) return 'ok';
  return 'unreadable';
}

/** هل القيمة دي صورة معروفة النوع تصلح تتحط في `<img src>`؟ */
export function isReadableLogoImage(raw: unknown): boolean {
  return logoStatus(raw) === 'ok';
}

/** رسالة الإعدادات لما تكون خانة الشعار فيها قيمة مش صورة. */
export const LOGO_UNREADABLE_HINT = 'الشعار مش مقروء — ارفعه تاني';
