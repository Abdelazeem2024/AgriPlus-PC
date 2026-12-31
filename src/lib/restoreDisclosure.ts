/**
 * صياغة ما يُقال للمحل قبل الاستعادة وبعدها.
 *
 * ثلاث حقائق كان يعرفها البرنامج ولا يقولها:
 * (أ) النسخة لها تاريخ، وما سُجّل بعده غير موجود فيها — لا «عدد سجلات أقل» فقط؛
 * (ب) الاستعادة تحذف بالكلمات ما سُجّل بعد تاريخ النسخة، لا برقمين متقابلين؛
 * (ج) بعد الاستعادة يُقال ما حُذف فعلاً، لا «نجحت» وحدها؛
 * (د) نسخة الأمان هي طريق الرجوع الوحيد، وإن لم تُنشأ فلا طريق.
 */
import { countPhrase, NOUNS } from './arabicCount';

export type RemovedByTable = Record<string, number>;

/** أسماء الجداول كما يراها صاحب المحل، بالترتيب الذي يهمه. */
const TABLE_NOUNS: Array<[string, { zero: string; one: string; two: string; few: string; many: string }]> = [
  ['invoices', NOUNS.invoices],
  ['customers', NOUNS.customers],
  ['collections', { zero: 'لا تحصيلات', one: 'تحصيل واحد', two: 'تحصيلان', few: 'تحصيلات', many: 'تحصيلاً' }],
  ['customerSettlements', { zero: 'لا تسويات عملاء', one: 'تسوية عميل واحدة', two: 'تسويتا عميل', few: 'تسويات عملاء', many: 'تسوية عميل' }],
  ['returns', { zero: 'لا مرتجعات', one: 'مرتجع واحد', two: 'مرتجعان', few: 'مرتجعات', many: 'مرتجعاً' }],
  ['payments', { zero: 'لا دفعات', one: 'دفعة واحدة', two: 'دفعتان', few: 'دفعات', many: 'دفعة' }],
  ['stockReceipts', { zero: 'لا أذون توريد', one: 'إذن توريد واحد', two: 'إذنا توريد', few: 'أذون توريد', many: 'إذن توريد' }],
  ['products', NOUNS.products],
  ['stockMovements', NOUNS.movements],
  ['auditLogs', NOUNS.auditRows]
];

// نفس صيغة التاريخ المستخدمة في بقية البرنامج (formatDate في lib/utils): ar-EG مع شهر مختصر
// البند 43: منشئ واحد على مستوى الوحدة — مش جوّه الدالة
const AR_DAY_FMT = new Intl.DateTimeFormat('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' });

const formatDay = (iso: string | null | undefined): string => {
  const raw = String(iso || '');
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  return AR_DAY_FMT.format(d);
};

/** قائمة «12 فاتورة، 3 عملاء، تحصيلان» — الجملة كلها من مكان واحد. */
export function removedPhrase(removed: RemovedByTable | null | undefined): string {
  const parts: string[] = [];
  for (const [table, forms] of TABLE_NOUNS) {
    const n = Number((removed || {})[table] || 0);
    if (n > 0) parts.push(countPhrase(n, forms));
  }
  return parts.join('، ');
}

/** (أ) تحذير بالتاريخ: متى أُخذت النسخة، وآخر ما سُجّل على الجهاز. */
export function restoreDateWarning(backupDate: string | null | undefined, liveLatestActivityAt: string | null | undefined): string {
  const backup = formatDay(backupDate);
  const live = formatDay(liveLatestActivityAt);
  if (!live) {
    return `هذه النسخة من ${backup}. لا توجد حركات مسجّلة على هذا الجهاز بعد، فالاستعادة لا تحذف شيئاً من عملك.`;
  }
  return `هذه النسخة من ${backup}، وآخر حركة مسجّلة على هذا الجهاز ${live}. كل ما سُجّل بعد تاريخ النسخة غير موجود فيها، والاستعادة تحذفه.`;
}

/** (ب) ما ستحذفه الاستعادة بالكلمات، بالأعداد. */
export function restoreDeletionWords(removed: RemovedByTable | null | undefined): string {
  const phrase = removedPhrase(removed);
  if (!phrase) {
    return 'لا شيء مسجّل بعد تاريخ النسخة، فالاستعادة لا تحذف من عملك شيئاً.';
  }
  return `ستُحذف من هذا الجهاز الحركات المسجّلة بعد تاريخ النسخة: ${phrase}. سيبقى عندك ما هو داخل النسخة فقط.`;
}

/** (ج) بعد الاستعادة: ما حُذف فعلاً. لا يُقال شيء إن لم يُحذف شيء. */
export function postRestoreRemovedNotice(removed: RemovedByTable | null | undefined): string | null {
  const phrase = removedPhrase(removed);
  if (!phrase) return null;
  return `تمت الاستعادة. حُذف من هذا الجهاز ما لم يكن داخل النسخة: ${phrase}.`;
}

/** (د) نسخة الأمان هي طريق الرجوع الوحيد. */
export function safetyCopyOnlyWayBack(): string {
  return 'نسخة الأمان التي تُنشأ قبل الاستعادة هي الطريق الوحيد للرجوع إلى بيانات اليوم. بعد الاستعادة لا يوجد تراجع من داخل البرنامج.';
}

export function noSafetyCopyWarning(): string {
  return 'أنت لا تُنشئ نسخة أمان الآن. بعد الاستعادة لا يوجد أي طريق للرجوع إلى بيانات اليوم.';
}

/**
 * (هـ) تحذيرات الاستعادة نفسها — استلام بلا مندوب، طبقات تكلفة لم تأتِ مع النسخة، مستند لمندوب
 * محذوف. الخلفية كانت ترجّعها والواجهة ترميها، فيقرأ المحل «تمت بنجاح» وحدها ويظن أن كل شيء
 * دخل رصيد مندوبيه. النص هنا واحد، والشاشة تعرضه كما هو.
 */
export function restoreWarningsNotice(warnings: unknown): string {
  const list = Array.isArray(warnings)
    ? warnings.map((w) => String(w == null ? '' : w).trim()).filter((w) => w !== '')
    : [];
  if (list.length === 0) return '';
  return `تنبيهات لازم تعرفها قبل ما تكمّل:\n${list.map((w) => `• ${w}`).join('\n')}`;
}

/**
 * tip31: رسالة فشل الاستعادة كانت بتعرض خطأ JS خام بالإنجليزي
 * («Expected ',' or '}' after property value in JSON at position 27»). المحل في أسوأ لحظة عنده
 * (نسخته مش بتستعيد) بيشوف كلام مش فاهمه ومش عارف يعمل إيه.
 *
 * الرسالة هنا عربي مسمّى: الملف مش صالح، والسبب العام لو معروف، **وقاعدة بياناته الحالية سليمة
 * وما اتغيّرش فيها حاجة** (الاستعادة بتفشل قبل التبديل)، والتصرف.
 */
export function restoreFailureMessage(rawError?: string): string {
  const raw = String(rawError || '').trim();
  const low = raw.toLowerCase();
  let cause = 'الملف مش نسخة أمان صالحة من البرنامج.';
  if (/json|unexpected token|expected ','/.test(low)) cause = 'الملف تالف أو مش نسخة احتياطية سليمة (مش ملف Agri Plus، أو اتعدّل بره البرنامج).';
  else if (/password|كلمة المرور|decrypt/.test(low)) cause = 'كلمة مرور النسخة غلط — النسخة متشفّرة.';
  else if (/not found|enoent|no such file/.test(low)) cause = 'الملف مش موجود في المكان اللي اتختار.';
  else if (/version|إصدار/.test(low)) cause = 'النسخة دي من إصدار أحدث من البرنامج اللي عندك.';
  else if (/integrity|corrupt|تالف/.test(low)) cause = 'الملف تالف — محتواه مش مكتمل.';
  return [
    'ما قدرناش نستعيد الملف ده.',
    cause,
    'قاعدة بياناتك الحالية سليمة — ما اتغيّر فيها ولا حاجة.',
    'جرّب نسخة أمان أقدم من نفس المجلد، ولو ما فيش، كلّم الدعم ومعه اسم الملف.'
  ].join('\n');
}


/**
 * رسالة نجاح الاستعادة — **قصيرة**. كانت ٩٩٧ حرف في حوار ويندوز نصي (١٥ سطر)، والمحل بيقرا
 * أول سطر ويدوس OK، فكل التحذيرات المالية اللي بعده بتضيع (مقيس بالقارئ D على استعادة حقيقية).
 * اللي هنا: «تمت الاستعادة» + العدّادات + مكان نسخة الأمان. **مفيش تحذير في الحوار** — التحذيرات
 * بقت شاشة مرقّمة تحت (`restoreWarningLines`)، كل سطر فيه فعل.
 */
export function restoreSuccessMessage(input: {
  counters: { customers?: number; products?: number; invoices?: number; stockMovements?: number };
  safetyBackupPath?: string;
}): string {
  const c = input.counters || {};
  const lines = [
    '✓ نجح الاستيراد — تمت الاستعادة',
    `عملاء ${c.customers || 0} · أصناف ${c.products || 0} · فواتير ${c.invoices || 0} · حركات ${c.stockMovements || 0}`
  ];
  // ١١ ديسمبر (بند JDQ7): المسار كان بيتحط **جوّه الحوار**، وحوار ويندوز بيقصّ السطر الطويل
  // فالمحل يشوف «نسخة أمان محفوظة في: C:\Users\…» مقطوعة ويقفل. المسار بقى على الشاشة
  // كنص قابل للتحديد (ينسخه ويلزقه في مستكشف الملفات)، والحوار يقول مكانه بس.
  if (input.safetyBackupPath) lines.push('مكان نسخة الأمان ظاهر على الشاشة تحت — انسخه من هناك لو احتجته.');
  return lines.join('\n');
}

/**
 * التحذيرات كشاشة مرقّمة: كل سطر **فيه فعل** يقول للمحل يعمل إيه، والأسماء اللي جاية من
 * الخلفية بتفضل بأسمائها (الصنفين اللي سعرهم نص بيتذكروا بالاسم، مش «مستندات مجهولة»).
 */
export function restoreWarningLines(warnings: unknown): string[] {
  // مصدر واحد: نفس `restoreWarningsNotice` اللي حراس tip25 بتتبعها — اللوحة بترقّم سطوره
  // بدل ما تبني قائمة تانية، فمافيش تحذير يقدر يسقط من مسار ويظهر في مسار.
  const notice = typeof warnings === 'string' ? warnings : restoreWarningsNotice(warnings);
  if (!notice) return [];
  const items: string[] = [];
  for (const line of notice.split('\n')) {
    const t = line.trim();
    if (t === '') continue;
    if (t.startsWith('• ')) items.push(t.slice(2).trim());
    else if (items.length > 0) items[items.length - 1] += ' ' + t; // تحذير متعدد السطور يفضل تحذير واحد
  }
  return items.map((w, i) => `${i + 1}. ${w} — افتح الشاشة المذكورة وصحّح السطور دي، وبعدها احفظ.`);
}

/**
 * ١١ ديسمبر (القارئ D): الاستعادة كانت بتحل محل القاعدة من غير ما تسأل عن شغل الشاشة غير المحفوظ.
 * المقيس: سطور الفاتورة المفتوحة تفضل معروضة بعد الاستعادة، ولو اتحفظت بعدها بتتكتب فوق القاعدة
 * المستعادة. ونسخة الأمان بتتاخد من **القرص**، فشغل الفورم مش جواها — والجملة دي لازم تتقال.
 */
export function restoreUnsavedWorkQuestion(): string {
  return [
    'فيه شغل مش محفوظ على الشاشة (سطور فاتورة أو تعديل لسه ما اتحفظش).',
    '',
    'الاستعادة هتستبدل البيانات اللي على القرص — والشغل اللي في الشاشة مش هيبان في نسخة الأمان،',
    'لأن نسخة الأمان بتتاخد من القرص مش من الشاشة.',
    '',
    'لو عايز تحتفظ بالشغل ده: اختار «لأ»، احفظ، وبعدها استعيد.',
    '',
    'تكمّل الاستعادة وتضيّع الشغل اللي على الشاشة؟'
  ].join('\n');
}
