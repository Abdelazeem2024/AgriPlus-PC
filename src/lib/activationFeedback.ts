/**
 * حكم التفعيل بكلام مسمّى (tip34-ب٣).
 *
 * الشاشة كانت بتعرض رسالة واحدة لكل أسباب الرفض («صيغة كود التفعيل غير صحيحة»)، والبائع
 * بيقعد يخمّن: الكود لجهاز تاني؟ منتهي؟ ناقص من واتساب؟ الرسالة دي بتسمّي السبب من نفس
 * رسالة التحقق الحقيقية (`verifyLicenseCode`) — بلا حساب جديد وبلا نسخة تانية من المنطق.
 */
export type ActivationVerdict =
  | 'valid' | 'device' | 'product' | 'expired' | 'truncated' | 'type' | 'empty' | 'unknown'
  | 'signature' | 'save' | 'badExpiry' | 'unreadable' | 'tampered';

export interface ActivationFeedback {
  verdict: ActivationVerdict;
  /** تسمية قصيرة تتحط جنب الخانة */
  label: string;
  /** اللي المستخدم يعمله دلوقتي */
  hint: string;
}

const FEEDBACK: Record<ActivationVerdict, ActivationFeedback> = {
  valid: { verdict: 'valid', label: 'صالح', hint: 'الكود اتقبل واتثبت على الجهاز.' },
  device: { verdict: 'device', label: 'الكود لجهاز تاني', hint: 'الكود مربوط بمعرّف جهاز مختلف. ابعت معرّف الجهاز اللي فوق للبائع وخليه يطلع كود عليه.' },
  product: { verdict: 'product', label: 'الكود لبرنامج تاني', hint: 'الكود ده مش بتاع Agri Plus. راجع إن البائع بعت لك كود البرنامج الصح.' },
  expired: { verdict: 'expired', label: 'مدة الكود خلصت', hint: 'الكود سليم لكن مدته انتهت. اطلب من البائع كود تجديد.' },
  truncated: { verdict: 'truncated', label: 'الكود ناقص أو متقطّع', hint: 'الكود جاي في سطر واحد طويل — انسخه كامل من غير مسافات ولا نقاط زيادة، أو استخدم «لصق من الحافظة».' },
  type: { verdict: 'type', label: 'نوع ترخيص غير معروف', hint: 'نوع الترخيص في الكود مش معروف للبرنامج. ابعت الكود للبائع.' },
  empty: { verdict: 'empty', label: 'مفيش كود', hint: 'الصق كود التفعيل الأول.' },
  unknown: { verdict: 'unknown', label: 'الكود مش مقبول', hint: 'راجع الكود، ولو المشكلة مستمرة ابعته للبائع زي ما هو.' },
  // ١٣ ديسمبر (مراجعة المشرف): فشل التوقيع كان بيتقرا «الكود ناقص أو متقطّع» — العميل يفضل
  // يعيد اللصق وهو مذنب بلا سبب. التوقيع سبب مستقل: الكود متعدّل أو مش صادر من البائع.
  signature: { verdict: 'signature', label: 'توقيع الكود مش سليم', hint: 'الكود ده مش صادر من البائع أو اتعدّل في الطريق. اطلب كود جديد من البائع.' },
  // فشل حفظ التفعيل مش «كود مش مقبول»: الكود سليم والقرص/الملف هو المشكلة، والحل إعادة المحاولة.
  save: { verdict: 'save', label: 'تعذّر حفظ التفعيل', hint: 'الكود مقبول لكن الحفظ فشل. أعد المحاولة — ولو تكرر، اقفل البرنامج وافتحه تاني. مش محتاج كود جديد.' },
  badExpiry: { verdict: 'badExpiry', label: 'تاريخ انتهاء غير صالح', hint: 'الكود سليم لكن تاريخ انتهائه في الكود مش صالح. ابعته للبائع يطلّع كود بتاريخ صح.' },
  // فشل فحص سلامة الملفات مش «كود مش مقبول»: المشكلة في الملفات مش في الكود.
  tampered: { verdict: 'tampered', label: 'فحص سلامة الملفات فشل', hint: 'ملفات البرنامج اتغيّرت. أعد تثبيت البرنامج من المصدر الرسمي، وبعدها فعّل بالكود.' },
  unreadable: { verdict: 'unreadable', label: 'تعذّر قراءة الكود', hint: 'البرنامج مش قادر يفك الكود. انسخه كامل من غير مسافات زيادة، ولو فضل كده ابعته للبائع زي ما هو.' }
};

/** من رسالة التحقق الحقيقية وحالة الجهاز ⇒ حكم مسمّى. الترتيب مقصود: الأخص قبل الأعم. */
export function describeActivationFailure(input: { message?: string; state?: string }): ActivationFeedback {
  const msg = String(input?.message || '');
  const state = String(input?.state || '');
  if (!msg.trim()) return FEEDBACK.empty;
  if (state === 'tampered' || /tampered|سلامة الملفات|فحص السلامة/i.test(msg)) return FEEDBACK.tampered;
  if (/جهاز آخر|other device/i.test(msg)) return FEEDBACK.device;
  // الترتيب مقصود: التوقيع والتاريخ والحفظ والقراءة أسباب مستقلة، وبيتقالوا قبل القواعد العامة.
  if (/توقيع|signature|ما اتحققتش/i.test(msg)) return FEEDBACK.signature;
  if (/تاريخ انتهاء/i.test(msg)) return FEEDBACK.badExpiry;
  if (/تعذّر حفظ|تعذر حفظ|حفظ التفعيل|\bpersist|\bsave\b/i.test(msg)) return FEEDBACK.save;
  if (/تعذّر قراءة|تعذر قراءة|غير مقروء|مش مقروء/i.test(msg)) return FEEDBACK.unreadable;
  if (/لا يخص هذا البرنامج|productId|برنامج آخر/i.test(msg)) return FEEDBACK.product;
  if (/انتهت|منتهي|منتهية|expired/i.test(msg)) return FEEDBACK.expired;
  if (/ناقص|متقطّع|مقطوع|صيغة|مش مقروء|غير مكتمل|truncat/i.test(msg)) return FEEDBACK.truncated;
  if (/نوع ترخيص|type/i.test(msg)) return FEEDBACK.type;
  if (state === 'valid') return FEEDBACK.valid;
  return FEEDBACK.unknown;
}

export function describeActivationSuccess(input: { message?: string }): ActivationFeedback {
  return { ...FEEDBACK.valid, hint: String(input?.message || FEEDBACK.valid.hint) };
}
