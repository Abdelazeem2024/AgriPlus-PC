/**
 * tip30-ختم-البناء: معرّف البناء اللي الباندل اتبنى منه — يُحقن من `vite.config.ts` من
 * `electron/build-id.json` وقت البناء. الغرض إن شحن باندل من مصدر قديم يتكشف بـ`grep`
 * واحد: الباندل لازم يحمل نفس المعرّف اللي الحزمة بتقوله.
 */
declare const __BUILD_ID__: string | undefined;

export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : '';

declare const __APP_VERSION__: string | undefined;
/**
 * رقم الإصدار الظاهر للمالك — من `package.json` وقت البناء، مش مكتوب بالإيد في الشاشة.
 * (كان مكتوب `الإصدار 1.7.6` حرفياً في الشريط، فما كانش بيتغيّر مع أي زيب.)
 */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' && __APP_VERSION__
  ? __APP_VERSION__
  : (BUILD_ID ? BUILD_ID.split('-')[0] : '');

/** يُنادى مرة عند الإقلاع: بيثبت الختم في الباندل ويظهر في لوج التشغيل. */
export function stampBuildId(): string {
  if (BUILD_ID) console.info('[Agri Plus] build', BUILD_ID);
  return BUILD_ID;
}
