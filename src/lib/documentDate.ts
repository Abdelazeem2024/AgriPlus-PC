/**
 * تاريخ المستند مطلوب — ولا يتكتب بديل صامت.
 *
 * ١٢ ديسمبر (قارئ F): سبع شاشات بتحفظ بلا فحص للتاريخ. لو الخانة اتفرّغت، الحفظ بيكتب
 * `date || saveDate` (يوم UTC)، يعني بين ١٢ و٢ بالليل القاهرة بيتحفظ بتاريخ إمبارح — وسطر
 * بتاريخ فاضي في القاعدة كان بيوقع القوايم كلها (`formatDate` بترمي).
 */
export type DocumentDateCheck = { ok: true; value: string } | { ok: false; message: string };

/**
 * الحقل الغايب خالص (`undefined`) مش «تاريخ فاضي»: الشاشات بتبعت `date` دايمًا (مبدئياً النهارده)،
 * والقيمة الفاضية `''` هي اللي معناها «الموظف فرّغ الخانة». المستدعي اللي ما بيبعتش الحقل أصلاً
 * (طبقة بيانات، استيراد، فحص) بيسيب سلوكه القديم — عشان ما نكسرش عقد الحفظ في مكان تاني.
 */
export function isDateFieldProvided(raw: unknown): boolean {
  return raw !== undefined;
}

/** الفحص كما تستخدمه المسارات: الحقل الغايب يعدّي (سلوكه القديم)، والقيمة الفاضية/التالفة تترفض. */
export function documentDateCheckIfProvided(raw: unknown, label = 'التاريخ'): DocumentDateCheck {
  return isDateFieldProvided(raw) ? checkDocumentDate(raw, label) : { ok: true, value: '' };
}

const BARE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function checkDocumentDate(raw: unknown, label = 'التاريخ'): DocumentDateCheck {
  const text = raw == null ? '' : String(raw).trim();
  if (!text) return { ok: false, message: `${label} مطلوب — اكتب التاريخ قبل الحفظ.` };
  const m = BARE_DATE.exec(text);
  if (!m) return { ok: false, message: `${label} غير صالح (${text}) — استخدم التاريخ بصيغة سنة-شهر-يوم.` };
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
    return { ok: false, message: `${label} غير موجود في التقويم (${text}).` };
  }
  if (y < 2000) return { ok: false, message: `${label} خارج المدى المعقول (${text}).` };
  // ١٥ ديسمبر (قرار المالك): الحد الأعلى بقى **آخر السنة الجاية** بدل ٢١٠٠. D8 بيتكلم عن المستقبل
  // القريب (فاتورة بكرة، استلام الشهر الجاي) — مش عن ٢٠٩٩. تاريخ ٢٠٩٩ كان بيتحفظ ويخرّب التقارير.
  const maxYear = new Date().getFullYear() + 1;
  if (y > maxYear) {
    return { ok: false, message: `${label} بعيد جدًا (${text}) — أقصى سنة مسموحة ${maxYear}. راجع السنة.` };
  }
  return { ok: true, value: text };
}

/**
 * D8 (قرار عبدالعظيم ١٤ ديسمبر): التاريخ المستقبلي — **تحذير أحمر + متابعة**، مش رفض صامت
 * ومش مرور صامت. المستند اللي يتسجل بتاريخ بعد النهارده بيتسجل زي ما هو، وبيتوسم «مستقبلي»
 * في القوايم (الوسم مشتق من التاريخ نفسه — مفيش عمود جديد ولا هجرة قاعدة).
 */
export function isFutureDate(raw: unknown, today = new Date()): boolean {
  const text = raw == null ? '' : String(raw).trim();
  if (!BARE_DATE.test(text)) return false;
  const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return text > local;
}

/** نص التحذير الأحمر قبل الحفظ — فاضي لو التاريخ مش مستقبلي. */
export function futureDateWarning(raw: unknown, label = 'التاريخ', today = new Date()): string {
  if (!isFutureDate(raw, today)) return '';
  const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return `${label} في المستقبل: ${String(raw)} (النهارده ${local}).\nالمستند هيتسجل بالتاريخ ده ويتوسم «مستقبلي» — الأرصدة والتقارير هتحسبه من تاريخه. هل تكمّل؟`;
}
