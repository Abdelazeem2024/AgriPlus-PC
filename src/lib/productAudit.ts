/**
 * HW33 — تدقيق الصنف: القيمة القديمة والجديدة لكل حقل، وسعر الصنف له تاريخ.
 *
 * العيب اللي بيقفله: سطر التدقيق في إضافة/تعديل الصنف كان بيحمل **اسم الصنف بس**
 * (`details: product.name`). الستة حقول اللي الفورم بيحفظها — الاسم · المادة الفعالة · الشركة ·
 * سعر الشراء · سعر البيع · الحد الأدنى — كانت بتتبدل بلا أي أثر: لا القيمة القديمة ولا الجديدة.
 * مقيس على الباكاب الحقيقي: «سماد ورقي» سعره المخزَّن «1,250»، اتكتب 1300 فوقه ⇒ المخزَّن بقى
 * 1300 والقديم راح، وسطر التدقيق `{action:"update", entity:"product", details:"سماد ورقي"}` —
 * يعني المالك مش هيقدر يعرف مين غيّر السعر ولا إمتى ولا من كام لكام.
 *
 * الحل (قرار المالك، ١١ ديسمبر): مفيش جدول جديد ولا هجرة قاعدة — القيمتين بتدخلوا `details`
 * بشكل `{"old":1250,"new":1300}` جانب اسم الحقل، فأي تغيير سعره له تاريخ كامل في الكتاب.
 *
 * قاعدتان بيتحكموا في الشكل:
 *  - الغامض ما بيتخمّنش: نص مخزَّن زي «1,250» (يقراه `readUnitRate` غامضاً) بيتسجّل بنصه كما هو،
 *    مش برقم مخترع. القيمة الغايبة (NULL) بتتسجّل `null`، مش صفر.
 *  - سطر التدقيق بيتقرا بعين المحل في «التقارير»؛ فكل حقل على حطته: `سعر الشراء: {"old":…,"new":…}`.
 */

import { readUnitRate } from './amounts';

export type ProductAuditFieldKey =
  | 'name'
  | 'activeIngredient'
  | 'company'
  | 'purchasePrice'
  | 'salePrice'
  | 'minStock';

type FieldSpec = { key: ProductAuditFieldKey; label: string; text: boolean };

/** الستة حقول اللي فورم الصنف بيحفظها — الحقول النصية الأول، وبعدها الأرقام بترتيب الفورم. */
export const PRODUCT_AUDIT_FIELDS: readonly FieldSpec[] = [
  { key: 'name', label: 'الاسم', text: true },
  { key: 'activeIngredient', label: 'المادة الفعالة', text: true },
  { key: 'company', label: 'الشركة', text: true },
  { key: 'purchasePrice', label: 'سعر الشراء', text: false },
  { key: 'salePrice', label: 'سعر البيع', text: false },
  { key: 'minStock', label: 'الحد الأدنى', text: false }
];

export interface ProductAuditChange {
  key: ProductAuditFieldKey;
  label: string;
  old: number | string | null;
  new: number | string | null;
}

/**
 * القيمة كما تُقرأ في سطر التدقيق:
 *  - غايبة (null/undefined/فراغ) ⇒ `null` — المجهول مش صفر.
 *  - نص في حقل نصي ⇒ نصه بعد trim.
 *  - حقل رقمي ⇒ الرقم اللي `readUnitRate` بيقراه (نفس قارئ الحفظ، فمفيش قارئ خامس)،
 *    والنص الغامض أو غير المقروء بيتسجّل بنصه لأن الرقم فيه تخمين.
 */
export function canonicalProductValue(
  key: ProductAuditFieldKey,
  raw: unknown
): number | string | null {
  const spec = PRODUCT_AUDIT_FIELDS.find((f) => f.key === key);
  if (raw === null || raw === undefined) return null;
  if (spec?.text) return String(raw).trim();
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : String(raw);
  if (typeof raw === 'bigint') return Number(raw);
  const text = String(raw).trim();
  if (text === '') return null;
  const read = readUnitRate(text);
  return read && read.ok && read.value !== null ? read.value : text;
}

/** الحقول اللي اتغيّرت فعلاً بين المخزَّن والجديد — بمقارنة القيمة المقروءة، مش النص الخام. */
export function productAuditChanges(
  stored: Record<string, any> | null | undefined,
  next: Record<string, any> | null | undefined
): ProductAuditChange[] {
  if (!stored || !next) return [];
  const out: ProductAuditChange[] = [];
  for (const f of PRODUCT_AUDIT_FIELDS) {
    const before = canonicalProductValue(f.key, stored[f.key]);
    const after = canonicalProductValue(f.key, next[f.key]);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    out.push({ key: f.key, label: f.label, old: before, new: after });
  }
  return out;
}

function pairsLine(changes: ProductAuditChange[]): string {
  return changes
    .map((c) => `${c.label}: ${JSON.stringify({ old: c.old, new: c.new })}`)
    .join(' | ');
}

/**
 * سطر التدقيق اللي بيتكتب في `audit_logs.details`.
 * - إنشاء: `إنشاء صنف «X» | سعر الشراء: {"old":null,"new":1250} | سعر البيع: {...}`
 *   (بداية تاريخ السعر — قبله مفيش سعر خالص).
 * - تعديل: `تعديل صنف «الاسم القديم» | سعر الشراء: {"old":1250,"new":1300} | …`
 * - تعديل بلا أي تغيير: سلسلة فاضية، والمستدعي بيرجع للشكل القديم (`updates.name || id`).
 */
export function productAuditDetails(
  kind: 'create' | 'update',
  stored: Record<string, any> | null | undefined,
  next: Record<string, any> | null | undefined
): string {
  const name = String((next && next.name) || (stored && stored.name) || '');
  if (kind === 'create') {
    const start: ProductAuditChange[] = ['purchasePrice', 'salePrice'].map((key) => {
      const spec = PRODUCT_AUDIT_FIELDS.find((f) => f.key === key)!;
      return { key: spec.key, label: spec.label, old: null, new: canonicalProductValue(spec.key, next ? next[key] : null) };
    });
    return `إنشاء صنف «${name}» | ${pairsLine(start)}`;
  }
  const changes = productAuditChanges(stored, next);
  if (changes.length === 0) return '';
  const oldName = String((stored && stored.name) || name);
  return `تعديل صنف «${oldName}» | ${pairsLine(changes)}`;
}

/**
 * قراءة `details` بالعكس: الحقل ⇒ {old,new}. بتُستخدم في الحراس وفي أي سطح عايز يعرض
 * «من كام لكام» بدل ما يطبع السطر الخام. نص قديم/يدوي بلا أقواس ⇒ كائن فاضي (ما بترميش).
 */
export function parseProductAuditDetails(
  details: unknown
): Partial<Record<ProductAuditFieldKey, { old: unknown; new: unknown }>> {
  const out: Partial<Record<ProductAuditFieldKey, { old: unknown; new: unknown }>> = {};
  const text = String(details ?? '');
  for (const f of PRODUCT_AUDIT_FIELDS) {
    const marker = `${f.label}: `;
    const at = text.indexOf(marker);
    if (at < 0) continue;
    const start = text.indexOf('{', at + marker.length);
    if (start < 0) continue;
    // مطابقة الأقواس مع احترام النصوص — اسم صنف فيه «}» ما يكسرش القراءة.
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end < 0) continue;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && 'old' in parsed && 'new' in parsed) out[f.key] = parsed;
    } catch {
      /* سطر قديم أو مكتوب بإيد — ما بنخمّنش قيم */
    }
  }
  return out;
}

/** نص التحذير المسمّى (قرار المالك، ١١ ديسمبر): الصفر الصريح يتقبل — الصامت هو المرفوض. */
export const ZERO_PURCHASE_WARNING = 'سعر شراء صفر — الربح هيبان أكبر من الحقيقة';

export function zeroPurchaseWarning(name: string): string {
  return `«${String(name || '').trim()}»: ${ZERO_PURCHASE_WARNING}. اتحفظ زي ما هو — لو مش مقصود، صحّح سعر الشراء.`;
}

/** هل الكتابة دي بتحوّل سعر الشراء لصفر صريح؟ (كان مجهولاً أو رقماً غير صفر، وبقى 0). */
export function purchasePriceBecameZero(
  stored: Record<string, any> | null | undefined,
  next: Record<string, any> | null | undefined
): boolean {
  if (!next) return false;
  const after = canonicalProductValue('purchasePrice', next.purchasePrice);
  const before = stored ? canonicalProductValue('purchasePrice', stored.purchasePrice) : null;
  return after === 0 && before !== 0;
}
