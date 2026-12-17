/**
 * مقاس صفحة PDF لـ`webContents.printToPDF`.
 *
 * العيب المقيس (١١ ديسمبر): `pageMicrons` في `src/lib/invoicePrint.ts` بترجّع **ميكرون**،
 * و`printToPDF({pageSize:{width,height}})` بياخدها **بالبوصة**. فالمقاس كان بيتبعت ٢١٠٬٠٠٠ ×
 * ٢٩٧٬٠٠٠ «بوصة» ⇒ `MediaBox 0 0 15119999 21384000` نقطة = صفحة ٥٣٣ × ٧٥٤ متر، والملف مش
 * قابل للطباعة أصلاً.
 *
 * التحويل هنا — عند نقطة النداء — مش عند اللي بيحسب الميكرون: أي مستهلك تاني للميكرون
 * (الحارس، الشاشة، `applyPageSpec`) بيفضل صح.
 *
 * ميكرون ÷ ٢٥٤٠٠ = بوصة (البوصة = ٢٥٫٤ مم = ٢٥٬٤٠٠ ميكرون).
 */
const MICRONS_PER_INCH = 25400;

function pdfPageSize(pageSpec) {
  const w = pageSpec && Number(pageSpec.widthMicrons);
  const h = pageSpec && Number(pageSpec.heightMicrons);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 10000 || h < 10000 || w > 2000000 || h > 5000000) return 'A4'; // R-080 حدود مقاس
  return { width: w / MICRONS_PER_INCH, height: h / MICRONS_PER_INCH };
}

module.exports = { pdfPageSize, MICRONS_PER_INCH };
