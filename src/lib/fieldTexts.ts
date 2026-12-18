/**
 * شبكة أمان الخانات (بند «الفاصلة»، ١١ ديسمبر).
 *
 * الخانة اللي فيها نص غامض («1.500») أو غير مقروء («150-200») ما بتكتبش رقم. في صفحة موصولة
 * بالجارد ده كفاية، لكن في صفحة لسه مش موصولة القيمة القديمة (غالباً صفر) كانت هتتحفظ بصامت.
 * فالسجل ده بيخلّي الخانة **سبب منع للحفظ** في أي صفحة، والرسالة بتسمّيها.
 */
/**
 * `parentheses`: المستخدم كتب «(1500)» — عُرف السالب بالأقواس مش مدعوم في الخانة،
 * فلازم الرسالة تقول كده بدل «مش رقم واضح» (وإلا يفتكر البرنامج باظ).
 *
 * `below-min`: المستخدم كتب رقم أقل من الحد الأدنى للخانة. الخانة **ما بتقصّهوش** عند الخروج
 * (كانت بتحوّل «-5» لـ«0» بصامت وتبعت الصفر، فالحفظ يمرّ ويكتب صفراً والمحل شايف رقمه هو)،
 * فالسجل ده هو اللي بيمنع الحفظ ويسمّي الخانة والقيمة والحد.
 */
export type FieldIssueKind = 'ambiguous' | 'unreadable' | 'parentheses' | 'below-min';

export interface FieldIssue {
  /** اسم الخانة اللي المستخدم يشوفه (placeholder أو label) */
  label: string;
  /** النص كما كتبه */
  text: string;
  kind: FieldIssueKind;
  /** للـ`below-min` فقط: الحد الأدنى اللي الخانة بتعلنه */
  min?: number;
}

const issues = new Map<string, FieldIssue>();

export function setFieldIssue(id: string, issue: FieldIssue | null): void {
  if (issue) issues.set(id, issue);
  else issues.delete(id);
}

export function listFieldIssues(): FieldIssue[] {
  return Array.from(issues.values());
}

const describeIssue = (i: FieldIssue): string => {
  const head = `«${i.label}» (${i.text})`;
  if (i.kind === 'below-min') return `${head} أقل من الحد الأدنى ${i.min} — اكتب ${i.min} أو أكبر`;
  if (i.kind === 'parentheses') return `${head} — الأقواس للسالب مش مدعومة في الخانة دي، اكتب السالب بعلامة ناقص قبل الرقم`;
  return `${head} ${i.kind === 'ambiguous' ? 'يحتمل قراءتين' : 'مش رقم واضح'}`;
};

export function fieldIssuesMessage(): string {
  const list = listFieldIssues();
  // مفيش مشاكل ⇒ مفيش رسالة. الرسالة الفاضية كانت بتطلع «الحفظ متوقف:  — اكتبه بوضوح» باسم
  // خانة فاضي (مراجعة القارئ C، ١١ ديسمبر). البوابة الحالية بتسأل على العدّاد الأول، بس رسالة
  // مبنية غلط بتوصل أول يوم حد ينادي الدالة من مسار جديد.
  if (list.length === 0) return '';
  // الذيل «اكتبه بوضوح» مابيظبطش على «أقل من الحد الأدنى» (النص مقروء، اللي غلط القيمة).
  const tail = list.some((i) => i.kind === 'below-min')
    ? '— صحّح الخانات دي. لم يُحفظ شيء.'
    : '— اكتبه بوضوح. لم يُحفظ شيء.';
  return `الحفظ متوقف: ${list.map(describeIssue).join(' · ')} ${tail}`;
}

/** للتيست فقط */
export function resetFieldIssues(): void {
  issues.clear();
}

/**
 * P12: رسالة إدخال بتسمّي المشكلة نفسها — صفر غير سالب غير فاضي.
 * «أدخل عدد العبوات» على كمية صفر و«أدخل سعر البيع» على سعر سالب رسائل بتقول غير المشكلة.
 */
export function quantityProblemMessage(label: string, value: number): string {
  if (!Number.isFinite(value)) return `${label} مش رقم واضح — اكتب عدداً أكبر من صفر`;
  if (value === 0) return `${label} صفر — لازم تكون أكبر من صفر`;
  if (value < 0) return `${label} سالبة (${value}) — الكمية ما تكونش بالسالب`;
  return '';
}
export function priceProblemMessage(label: string, value: number): string {
  if (!Number.isFinite(value)) return `${label} مش رقم واضح — اكتب سعراً صفراً أو أكبر`;
  if (value < 0) return `${label} سالب (${value}) — السعر ما يكونش بالسالب`;
  return '';
}
export function amountProblemMessage(label: string, value: number): string {
  if (!Number.isFinite(value)) return `${label} مش رقم واضح — اكتب مبلغاً أكبر من صفر`;
  if (value === 0) return `${label} صفر — لازم يكون أكبر من صفر`;
  if (value < 0) return `${label} سالب (${value}) — المبلغ ما يكونش بالسالب`;
  return '';
}
