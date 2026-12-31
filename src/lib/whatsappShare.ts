/**
 * متوسط ٢٠ — واتساب للتقارير/الكشوف/الفاتورة.
 * رابط wa.me لا يستطيع إرفاق ملف (نص فقط) — فالمسار الصادق: يُحفظ PDF
 * مسمّى على القرص ويُتحقق منه أولًا، ثم يُفتح واتساب بنص يسمّي الملف
 * ويُقال لصاحب المحل صراحة أن يرفق الملف المحفوظ. لا ادعاء إرفاق تلقائي.
 */

/**
 * تطبيع رقم موبايل مصري فقط لصيغة wa.me الدولية.
 * المقبول: 010/011/012/015 + 8 أرقام (11 رقمًا)، أو بصيغة دولية
 * +20/0020/20 ثم 10/11/12/15 + 8 أرقام. الأرضي (02…، +202…)
 * والبادئات غير الموبايل (013/014/016-019) والناقص/الزائد تُرفض
 * بإرجاع '' — لا تُحوَّل لرابط عام يخفي الغلط.
 */
export function normalizeWhatsappPhone(raw: unknown): string {
  let digits = String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (!/^1[0125]\d{8}$/.test(digits)) return '';
  return '20' + digits;
}

export function whatsappPhoneInvalid(raw: unknown): boolean {
  return String(raw ?? '').trim() !== '' && normalizeWhatsappPhone(raw) === '';
}

export const WHATSAPP_PHONE_ERROR =
  'رقم الواتساب مش موبايل مصري صحيح (لازم يبدأ 010 أو 011 أو 012 أو 015 ويكون 11 رقمًا) — لم يُفتح واتساب. صحّح الرقم ثم حاول تاني.';

export function whatsappShareUrl(phone: unknown, text: string): string {
  const normalized = normalizeWhatsappPhone(phone);
  const encoded = encodeURIComponent(String(text || ''));
  if (normalized) return `https://wa.me/${normalized}?text=${encoded}`;
  if (whatsappPhoneInvalid(phone)) return '';
  return `https://wa.me/?text=${encoded}`;
}

export function whatsappAttachMessage(fileName: string, path?: string): string {
  return `✓ نجح التصدير: ${fileName}${path ? `\nالمسار: ${path}` : ''}\n`
    + 'اتفتح واتساب — ارفق ملف الـPDF المحفوظ ده في المحادثة (واتساب لا يقبل إرفاقًا تلقائيًا من البرنامج).';
}
