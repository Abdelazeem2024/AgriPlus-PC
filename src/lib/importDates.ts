/**
 * قارئ تواريخ الاستيراد — قرار ١٤ ديسمبر.
 *
 * القواعد الخمس (حكم المالك، مُنفَّذة هنا حرفياً):
 * ١) كل تاريخ بيتحوّل لصيغة واحدة `YYYY-MM-DD` **محلي**، والرقم التسلسلي بتاع Excel بيتحوّل صح،
 *    و`ISO` بـ`Z` بيتفسّر بتوقيت الجهاز (مش UTC) — وإلا فاتورة الساعة ٢٣:٠٠ تنزل اليوم الغلط.
 * ٢) تاريخ مستقبلي: ما بيتحفظش إلا بتأكيد صريح، ومعاه تحذير أحمر «التاريخ في المستقبل».
 * ٣) تاريخ مستحيل (٢٠٢٦-١٣-٤٥): ما بيتحفظش خالص، والاستيراد بيسمّي الصفوف قبل ما يكمّل.
 * ٤) تاريخ قديم غير معقول (١٩٠٠-٠١-٠١): تحذير «تاريخ قديم جدًا — أكّد إنه صح» مع إمكانية المتابعة.
 * ٥) مفيش رفض صامت: كل تاريخ ما اتقرأش بيرجع بسبب مسمّى، والصف بيتسمّى برقمه.
 */

export type ImportDateIssue = {
  collection: string;
  id: string;
  label: string;
  field: string;
  raw: string;
  value?: string;
};

export type ImportDateReport = {
  normalized: number;
  future: ImportDateIssue[];
  ancient: ImportDateIssue[];
  invalid: ImportDateIssue[];
  dropped: ImportDateIssue[];
};

export type ImportDateRead =
  | { ok: true; value: string; future: boolean; ancient: boolean }
  | { ok: false; reason: 'impossible' | 'unreadable'; raw: string };

/** قبل ١٩٧٠ تاريخ غير معقول لمحل شغّال — تحذير مش رفض. */
export const ANCIENT_BEFORE = '1970-01-01';

const pad = (n: number) => String(n).padStart(2, '0');

function ymd(y: number, m: number, d: number): string | undefined {
  if (!(y >= 1900 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return undefined;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function todayLocalKey(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * يقرا خلية تاريخ واحدة. `today` بيتحدد للاختبار (وبيتحسب محلي من الجهاز في التشغيل).
 */
export function readImportDate(raw: unknown, today: string = todayLocalKey()): ImportDateRead {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, reason: 'unreadable', raw: text };

  const finish = (value: string): ImportDateRead => ({
    ok: true,
    value,
    future: value > today,
    ancient: value < ANCIENT_BEFORE
  });

  // (أ) رقم تسلسلي: 45292 ⇒ 2024-01-01 (أساس Excel 1899-12-30، مع تصحيح خطأ ١٩٠٠ الكبيسة)
  if (/^\d+(\.0+)?$/.test(text)) {
    const n = Number(text);
    if (n >= 1 && n <= 2958465) {
      const base = n < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
      const dt = new Date(base + Math.round(n) * 86400000);
      const value = ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
      return value ? finish(value) : { ok: false, reason: 'impossible', raw: text };
    }
    return { ok: false, reason: 'impossible', raw: text };
  }

  // (ب) ISO بالتوقيت (Z أو إزاحة): يتفسّر بتوقيت الجهاز
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
    const dt = new Date(text);
    if (Number.isNaN(dt.getTime())) return { ok: false, reason: 'impossible', raw: text };
    const value = ymd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
    return value ? finish(value) : { ok: false, reason: 'impossible', raw: text };
  }

  // (ج) YYYY-MM-DD أو YYYY-M-D
  const isoDay = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoDay) {
    const value = ymd(Number(isoDay[1]), Number(isoDay[2]), Number(isoDay[3]));
    return value ? finish(value) : { ok: false, reason: 'impossible', raw: text };
  }

  // (د) DD/MM/YYYY أو DD-MM-YYYY (مصري: اليوم أولاً)
  const dmy = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    const value = ymd(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
    return value ? finish(value) : { ok: false, reason: 'impossible', raw: text };
  }

  // (هـ) 14 ديسمبر 2026
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'اغسطس', 'سبتمبر', 'أكتوبر', 'اكتوبر', 'نوفمبر', 'ديسمبر'];
  const named = text.match(/^(\d{1,2})\s+(\S+)\s+(\d{4})$/);
  if (named) {
    const idx = MONTHS.indexOf(named[2]);
    if (idx >= 0) {
      const value = ymd(Number(named[3]), idx + 1 > 12 ? 12 : idx + 1, Number(named[1]));
      if (value) return finish(value);
    }
    return { ok: false, reason: 'impossible', raw: text };
  }

  return { ok: false, reason: 'unreadable', raw: text };
}

/** الحقول اليومية في كل مجموعة مستندات — `createdAt` وأمثاله طوابع زمنية مش تواريخ عمل. */
export const IMPORT_DATE_FIELDS: { collection: string; field: string; label: string }[] = [
  { collection: 'invoices', field: 'date', label: 'فاتورة' },
  { collection: 'returns', field: 'date', label: 'مرتجع عميل' },
  { collection: 'representativeReturns', field: 'date', label: 'مرتجع مندوب' },
  { collection: 'collections', field: 'date', label: 'تحصيل' },
  { collection: 'customerSettlements', field: 'date', label: 'تسوية عميل' },
  { collection: 'payments', field: 'date', label: 'دفعة' },
  { collection: 'stockReceipts', field: 'date', label: 'استلام بضاعة' },
  { collection: 'openingInventoryDocs', field: 'openingDate', label: 'مستند أول المدة' },
  { collection: 'expenses', field: 'date', label: 'مصروف' }
];

/**
 * يطبّع كل تواريخ البيانات المستوردة ويرجّع تقريراً مسمّى.
 * - المستحيل: **ما بيتحفظش** أبداً، وبيتسمّى في `invalid`/`dropped`.
 * - المستقبلي: بيتحفظ بـ`acceptFuture: true` بس (تأكيد صريح)، وغير كده بيتسمّى ويُستبعد.
 * - القديم جداً: بيتحفظ بصيغة موحّدة ومعاه تحذير في `ancient`.
 */
export function prepareImportedData(
  data: any,
  opts: { today?: string; acceptFuture?: boolean; dropInvalid?: boolean } = {}
): { data: any; report: ImportDateReport } {
  const today = opts.today || todayLocalKey();
  const report: ImportDateReport = { normalized: 0, future: [], ancient: [], invalid: [], dropped: [] };
  const out: any = { ...(data || {}) };

  for (const { collection, field, label } of IMPORT_DATE_FIELDS) {
    const rows = Array.isArray(out[collection]) ? out[collection] : null;
    if (!rows) continue;
    const kept: any[] = [];
    for (const row of rows) {
      const raw = row && (row as any)[field];
      const issue: ImportDateIssue = {
        collection,
        id: String((row && (row as any).id) || ''),
        label,
        field,
        raw: String(raw ?? '')
      };
      const read = readImportDate(raw, today);
      if (!read.ok) {
        // المستحيل **ما بيتحفظش** — لا بيمر على القرص ولا في الذاكرة، والصف بيتسمّى في التقرير.
        report.invalid.push({ ...issue, value: read.reason });
        report.dropped.push(issue);
        continue;
      }
      if (read.value !== issue.raw) report.normalized += 1;
      if (read.future && !opts.acceptFuture) {
        // المستقبلي بيتحفظ **بتأكيد صريح** بس: من غير `acceptFuture` الصف مابيدخلش، والتقرير بيسمّيه
        // عشان الشاشة تسأل المحل. بعد التأكيد بيتنادى تاني بـ`acceptFuture: true`.
        report.future.push({ ...issue, value: read.value });
        report.dropped.push({ ...issue, value: read.value });
        continue;
      }
      if (read.future) report.future.push({ ...issue, value: read.value });
      if (read.ancient) report.ancient.push({ ...issue, value: read.value });
      kept.push({ ...row, [field]: read.value });
    }
    out[collection] = kept;
  }
  return { data: out, report };
}

/** نص التحذير الأحمر للتواريخ المستقبلية — بيتعرض قبل ما يتحفظ حاجة. */
export function futureDatesWarning(report: ImportDateReport): string {
  const lines = report.future.slice(0, 8).map((f) => `${f.label} ${f.id} (${f.raw} ⇒ ${f.value})`);
  const more = report.future.length > 8 ? ' …' : '';
  // PDF16 (٩): العدد مقسوماً على أنواع المستندات، مش رقماً واحداً بلا تفصيل.
  const byLabel = new Map<string, number>();
  for (const f of report.future) byLabel.set(f.label, (byLabel.get(f.label) || 0) + 1);
  const buckets = [...byLabel.entries()].map(([label, n]) => `${label}: ${n}`).join(' · ');
  return `التاريخ في المستقبل: ${report.future.length} مستند (${buckets}) — ${lines.join(' · ')}${more} — أكّد إن التواريخ دي صح قبل الحفظ.`;
}

/** نص الصفوف المستحيلة — الاستيراد بيمنعها وبيسمّيها. */
export function invalidDatesMessage(report: ImportDateReport): string {
  const lines = report.invalid.slice(0, 8).map((f) => `${f.label} ${f.id} (${f.raw})`);
  const more = report.invalid.length > 8 ? ' …' : '';
  return `${report.invalid.length} سطر بتاريخ غير صالح (${lines.join(' · ')}${more}) — صحّح التواريخ في الملف أو أكمل بدونهم.`;
}

/** تحذير التاريخ القديم — بيتعرض ويتكمّل، مش رفض. */
export function ancientDatesWarning(report: ImportDateReport): string {
  const lines = report.ancient.slice(0, 8).map((f) => `${f.label} ${f.id} (${f.raw})`);
  const more = report.ancient.length > 8 ? ' …' : '';
  return `تاريخ قديم جدًا — أكّد إنه صح: ${report.ancient.length} سطر (${lines.join(' · ')}${more}).`;
}
