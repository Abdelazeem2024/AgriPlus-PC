/**
 * صياغة العدد مع الاسم في العربية: صفر/واحد/مثنى/جمع قلة/مفرد منصوب (11+).
 * تُستخدم في كل رسالة يظهر فيها عدد، لأن المثنى ليس تفصيلاً في نص يقرأه صاحب المحل.
 */
export type CountForms = { zero: string; one: string; two: string; few: string; many: string };

export function countPhrase(n: number, forms: CountForms): string {
  const num = Number(n) || 0;
  if (num === 0) return forms.zero;
  if (num === 1) return forms.one;
  if (num === 2) return forms.two;
  if (num >= 3 && num <= 10) return `${num} ${forms.few}`;
  return `${num} ${forms.many}`;
}

export type VerbForms = { one: string; two: string; many: string };

export function countVerb(n: number, verbs: VerbForms): string {
  const num = Number(n) || 0;
  if (num === 1) return verbs.one;
  if (num === 2) return verbs.two;
  if (num >= 11) return verbs.one;
  return verbs.many;
}

export const NOUNS = {
  invoices: { zero: 'لا فواتير', one: 'فاتورة واحدة', two: 'فاتورتان', few: 'فواتير', many: 'فاتورة' },
  customers: { zero: 'لا عملاء', one: 'عميل واحد', two: 'عميلان', few: 'عملاء', many: 'عميلاً' },
  movements: { zero: 'لا حركات مخزون', one: 'حركة مخزون واحدة', two: 'حركتا مخزون', few: 'حركات مخزون', many: 'حركة مخزون' },
  auditRows: { zero: 'لا سجلات', one: 'سجل واحد', two: 'سجلان', few: 'سجلات', many: 'سجلاً' },
  rows: { zero: 'لا صفوف', one: 'صف واحد', two: 'صفّان', few: 'صفوف', many: 'صفاً' },
  products: { zero: 'لا منتجات', one: 'منتج واحد', two: 'منتجان', few: 'منتجات', many: 'منتجاً' }
} as const;

/** صيغ مجرورة للموضع الذي يليها فيه اسم آخر: «بنود فاتورتين»، «بنود 3 فواتير». */
export const NOUNS_GEN = {
  invoices: { zero: 'أي فاتورة', one: 'فاتورة واحدة', two: 'فاتورتين', few: 'فواتير', many: 'فاتورة' },
  customers: { zero: 'أي عميل', one: 'عميل واحد', two: 'عميلين', few: 'عملاء', many: 'عميل' },
  movements: { zero: 'أي حركة مخزون', one: 'حركة مخزون واحدة', two: 'حركتي مخزون', few: 'حركات مخزون', many: 'حركة مخزون' },
  auditRows: { zero: 'أي سجل', one: 'سجل واحد', two: 'سجلين', few: 'سجلات', many: 'سجلاً' },
  rows: { zero: 'أي صف', one: 'صف واحد', two: 'صفّين', few: 'صفوف', many: 'صفاً' },
  products: { zero: 'أي منتج', one: 'منتج واحد', two: 'منتجين', few: 'منتجات', many: 'منتجاً' }
} as const;

/**
 * نص واحد كامل للفواتير التي لا تُقرأ بنودها — بالاتفاق الصحيح في كل عدد:
 * المثنى فعل وضمير مثنى («تُصلَحا»، «أصلحهما»)، و3-10 جمع مؤنث، و11+ مفرد مؤنث.
 * الجملة كاملة لا أجزاء، لأن تركيبها من أجزاء هو ما يجعل المثنى ينقلب إلى مفرد في آخرها.
 */
export function damagedInvoicesNotice(n: number): string {
  const num = Number(n) || 0;
  const tail = 'بدل أن تُحسب ربحاً كاملاً بلا تكلفة.';
  const where = ' الفواتير معلَّمة بعلامة «بنودها لا تُقرأ» في قائمة الفواتير: افتحها، أعد إدخال بنودها، واحفظ.';
  if (num === 1) {
    return 'لا تُقرأ بنود فاتورة واحدة: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، ' + tail +
      ' الفاتورة معلَّمة بعلامة «بنودها لا تُقرأ» في قائمة الفواتير: افتحها، أعد إدخال البنود، واحفظ.';
  }
  if (num === 2) {
    return 'لا تُقرأ بنود فاتورتين: لا تدخلان في حساب الأرباح والتكلفة حتى تُصلَحا، بدل أن تُحسبا ربحاً كاملاً بلا تكلفة.' +
      ' الفاتورتان معلَّمتان بعلامة «بنودها لا تُقرأ» في قائمة الفواتير: افتحهما، أعد إدخال بنودهما، واحفظ.';
  }
  if (num >= 3 && num <= 10) {
    return `لا تُقرأ بنود ${num} فواتير: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، ` + tail + where;
  }
  return `لا تُقرأ بنود ${num} فاتورة: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، ` + tail + where;
}

/**
 * ٤٢ (١١ ديسمبر): المرتجع التالف زي الفاتورة التالفة — بيتعدّ في «بنود تكلفتها غير معروفة» وفي
 * الربح، فلازم يتسمّى بعدّده ومبلغه على نفس الشاشة. كان الشاشة بتسمّي الفاتورة وبتسكت عن المرتجع،
 * فالمحل يشوف «١٢ بند» ومش عارف منهم كام مرتجع ولا قيمتهم قد إيه.
 */
export function damagedReturnsNotice(n: number): string {
  const num = Number(n) || 0;
  const tail = 'بدل أن تُحسب تكلفتها صفراً.';
  const where = ' المرتجعات معلَّمة بعلامة «بنودها لا تُقرأ» في قائمة المرتجعات: افتحها، أعد إدخال بنودها، واحفظ.';
  if (num === 1) {
    return 'لا تُقرأ بنود مرتجع واحد: لا يدخل في حساب الأرباح والتكلفة حتى يُصلَح، ' + tail +
      ' المرتجع معلَّم بعلامة «بنودها لا تُقرأ» في قائمة المرتجعات: افتحه، أعد إدخال البنود، واحفظ.';
  }
  if (num === 2) {
    return 'لا تُقرأ بنود مرتجعين: لا يدخلان في حساب الأرباح والتكلفة حتى يُصلَحا، بدل أن تُحسب تكلفتهما صفراً.' +
      ' المرتجعان معلَّمان بعلامة «بنودها لا تُقرأ» في قائمة المرتجعات: افتحهما، أعد إدخال بنودهما، واحفظ.';
  }
  if (num >= 3 && num <= 10) {
    return `لا تُقرأ بنود ${num} مرتجعات: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، ` + tail + where;
  }
  return `لا تُقرأ بنود ${num} مرتجعاً: لا تدخل في حساب الأرباح والتكلفة حتى تُصلَح، ` + tail + where;
}

/**
 * AG-P1-3: حفظ خزّن رقماً غير الذي وصله. الجملة تُقال في شريط المحل نفسه، بالرقمين معاً،
 * وبرقم الفاتورة لا بمعرّفها، وبلا رموز لاتينية.
 */
export function storedTotalDiffNotice(rows: Array<{ number?: string; storedTotal?: number; sentTotal?: number | null }>): string | null {
  const list = (rows || []).filter((r) => r && r.number !== undefined);
  const n = list.length;
  if (n === 0) return null;
  const money = (v: any) => String(Math.round((Number(v) || 0) * 100) / 100);
  const one = (r: any) => `فاتورة رقم ${r.number} (وصل الحفظ ${money(r.sentTotal)} وخزّن ${money(r.storedTotal)})`;
  const shown = list.slice(0, 3).map(one).join('، ');
  const more = n > 3 ? `، و${countPhrase(n - 3, NOUNS.invoices)} بالمثل` : '';
  const tail = ' الرقم المخزَّن هو الذي سيُطبع ويُحاسب عليه.';
  if (n === 1) {
    return `فاتورة رقم ${list[0].number}: وصل الحفظ ${money(list[0].sentTotal)} وخزّن ${money(list[0].storedTotal)}.` +
      tail + ' راجع بنود الفاتورة وخصمها.';
  }
  if (n === 2) {
    return `فاتورتان خزّن البرنامج لهما رقماً غير الذي وصلهما: ${shown}.` + tail + ' راجعهما قبل الطباعة.';
  }
  return `${countPhrase(n, NOUNS.invoices)} خزّن البرنامج لها رقماً غير الذي وصلها: ${shown}${more}.` +
    tail + ' راجعها قبل الطباعة.';
}

/**
 * tip26: مستند تالف غير الفاتورة (إذن استلام، مرتجع مندوب، مستند أول المدة) — نفس حكم الفاتورة،
 * بكلماته هو. العدد بالاتفاق الصحيح، والنوع مذكور لأنه اللي يدل المحل على الشاشة.
 */
export function damagedNonInvoiceNotice(n: number): string {
  const num = Number(n) || 0;
  if (num <= 0) return '';
  const which = num === 1 ? 'مستند واحد' : num === 2 ? 'مستندان' : `${num} مستندات`;
  return `و${which} غير الفواتير بنوده لا تُقرأ (استلام بضاعة أو مرتجع مندوب أو مستند جرد): ` +
    `قيمته غير معروفة ولا تدخل حساب الأرباح ولا رصيد المندوب حتى تُصلَح — افتح المستند وأعد إدخال بنوده.`;
}
