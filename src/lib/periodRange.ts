/**
 * فلتر الفترة: «من» بعد «إلى» = فلتر غلط، مش صفر حركة.
 * كان الفلتر بيرجّع صفر لكل صف، فالتقارير بتعرض أصفاراً كأن المحل ما عملش حاجة في الفترة.
 */
export function isInvertedPeriod(from?: string | null, to?: string | null): boolean {
  const f = String(from || '').trim();
  const t = String(to || '').trim();
  if (!f || !t) return false;
  return f > t;
}

export const INVERTED_PERIOD_MESSAGE =
  'الفترة مقلوبة: «من» بعد «إلى» — الأرقام تحت أصفار لأن الفلتر نفسه مقلوب، مش لأن مفيش حركة.';
