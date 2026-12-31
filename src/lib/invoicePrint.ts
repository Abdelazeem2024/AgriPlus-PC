import type { Invoice, InvoicePaperSize } from '../types';
import { liveReturns, cashKeptByCustomer } from './returnCancel';
// بند 14: `AppData` مصدره `src/db/storage` زي باقي الملفات (types ما بيصدّرهوش).
import type { AppData } from '../db/storage';
import { formatCurrency, formatMoney, formatDate, shopCurrency, todayLocalDate } from './utils';
import { getInvoiceUnreadablePriceLines, getCustomerBalance, collectCustomerUnreadableAmounts } from './accounting';
import { readMoney } from './amounts';
import { appAlert } from './dialogs';
import { requireFlushedBefore } from './flushGate';
import { buildReportHtml, type PrintReportOptions } from './pdf';
import { whatsappShareUrl, whatsappAttachMessage, whatsappPhoneInvalid, WHATSAPP_PHONE_ERROR } from './whatsappShare';

/**
 * المرحلة 4 · بند 14: ورقة فاتورة البيع.
 *
 * **القاعدة اللي بتحكم الملف:** ورقة فيها «0.00» أو «غير معروف» مكان مبلغ = ورقة كذب.
 * فلو الفاتورة بنودها تالفة أو فيها سطر مبلغه مش رقم، الدالة بترفض وبتسمّي السبب،
 * ومابتطبعش ورقة بصفوف ناقصة.
 *
 * **المقاس بيتقرأ من الإعدادات، مش من الكود:** `data.settings.invoicePaperSize`.
 * لو الحقل فاضي أو فيه قيمة غريبة (نسخة احتياطية قديمة، أو حد عدّل الملف بإيده)
 * بيرجع A4 — الافتراضي هو A4، ومفيش مقاس مكتوب في مكان تاني.
 *
 * **كل مقاس ليه هوامشه وخطه وأعمدته** في `INVOICE_PAGE_SPECS` تحت: ٥٨ مم مش A4 مصغّر،
 * أعمدته أقل وترويسته أصغر. والورق الحراري طوله محسوب من عدد السطور (`estimateRollHeightMm`)،
 * مش مقاس ثابت، عشان ما يطلعش رول فيه نص متر فاضي.
 *
 * **الورقة بتتبني بمحرك التقارير الموجود** (`buildReportHtml`) — نفس الخط المضمَّن، نفس
 * التهريب، نفس فحص الشعار. بعد كده `applyPageSpec` بتكتب المقاس في قاعدة `@page` الوحيدة
 * (`pdf.ts:361`) وبتضيف بلوك تجاوزات للمقاس ده في آخر `<style>`. مفيش أي سطر في `pdf.ts`
 * بيتغيّر.
 * - **الطباعة** (`print-html-report`) بتستخدم `webContents.print` بلا `pageSize`، فبتاخد `@page`.
 * - **التصدير PDF** (`export-html-to-pdf`) عنده `pageSize: 'A4'` ثابت في `main.cjs`، فلازم
 *   `preferCSSPageSize: true` (سطر واحد) عشان يتبع `@page` كمان.
 */

export type SheetPageSize = InvoicePaperSize;

/** الافتراضي لما الإعدادات ما تقولش حاجة. */
export const INVOICE_PAGE_SIZE: SheetPageSize = 'A4';

export interface InvoicePageSpec {
  id: InvoicePaperSize;
  /** الاسم اللي المالك بيشوفه في الإعدادات */
  label: string;
  /** قيمة `@page { size: ... }` لما المقاس ثابت */
  cssSize: string;
  /** ورق رول: العرض ثابت والطول محسوب من عدد السطور */
  thermal: boolean;
  widthMm?: number;
  /** طول الورق الثابت (مم) للمقاسات المكتبية — بيتبعت لـ`printToPDF` بالميكرون */
  heightMm?: number;
  marginMm: number;
  /** حجم الخط الأساسي (المحرك بيبدأ من 13px) */
  baseFontPx: number;
  /** عدد الأعمدة في الجدول: ٥٨ مم ٣ أعمدة، الباقي ٤ */
  columns: 3 | 4;
  /** مقاس الشعار في الترويسة (مم) */
  logoMm: number;
  /** ثوابت تقدير الطول للرول (مقيسة على رندر Chromium، مش على ورق) */
  est: { headMm: number; rowMm: number; noteMm: number; footMm: number };
}

/**
 * خريطة المقاسات: **المكان الوحيد** اللي بيتغيّر لما مقاس جديد يتضاف.
 * مقاس جديد = سطر في `InvoicePaperSize` (`types/index.ts`) + مدخل هنا، وبس:
 * الورقة والـCSS والطول المحسوب كلهم بيقروا من الخريطة دي.
 *
 * ٥٨ مم حراري: **مطلوب من المالك (١١/١٢) ومستني طابعة ٥٨ حقيقية** — مش مكتوب هنا
 * بالقصد، لأن مقاس ما اتقاسش على ورق حقيقي ما ينفعش يبقى في نسخة بتتسلّم.
 * لما تيجي الطابعة: مدخل واحد هنا بمقاساته (هامش ٣ مم، خط ٨٫٥px، ٣ أعمدة
 * «صنف · كمية×سعر · إجمالي»، شعار ٨ مم) + سطر في الـunion، وبعدها يتقاس على ورق
 * ويتفتح للمالك في الإعدادات.
 */
export const INVOICE_PAGE_SPECS: Record<InvoicePaperSize, InvoicePageSpec> = {
  A4: {
    id: 'A4',
    label: 'A4 (ورق مكتب عادي ٢١٠×٢٩٧ مم)',
    cssSize: 'A4',
    thermal: false,
    widthMm: 210,
    heightMm: 297,
    marginMm: 12,
    baseFontPx: 13,
    columns: 4,
    logoMm: 15,
    est: { headMm: 55, rowMm: 7.6, noteMm: 6.5, footMm: 16 }
  },
  A5: {
    id: 'A5',
    label: 'A5 (نص A4 — ١٤٨×٢١٠ مم)',
    cssSize: 'A5',
    thermal: false,
    widthMm: 148,
    heightMm: 210,
    marginMm: 8,
    baseFontPx: 11.5,
    columns: 4,
    logoMm: 11,
    est: { headMm: 48, rowMm: 6.8, noteMm: 6, footMm: 14 }
  },
  '80mm': {
    id: '80mm',
    label: '٨٠ مم حراري (رول كاشير)',
    cssSize: '', // بيتحسب: 80mm × الطول
    thermal: true,
    widthMm: 80,
    marginMm: 4,
    baseFontPx: 10,
    columns: 4,
    logoMm: 8,
    // معايَرة على رندر Chromium بعرض ٨٠ مم (جدول في README الملف):
    // سطر = ٥٫٤ مم مقيس · الترويسة+العنوان+رأس الجدول = ٢١ مم · سطر ملاحظة = ٥٫٤ مم · التذييل ٩ مم
    // معايَرة على رندر Chromium بعرض ٨٠ مم، ١–٣٠ سطر (جدول في README الملف).
    // التقدير ما ينزلش تحت الحقيقي في أي حالة: الزيادة ورق فاضي، والنقص ورقة مقطوعة.
    est: { headMm: 23, rowMm: 5.9, noteMm: 3.6, footMm: 9 }
  },
};

/** المقاسات اللي بتتعرض للمالك في الإعدادات — كل اللي في الخريطة. */
export const INVOICE_SELECTABLE_SIZES: InvoicePageSpec[] =
  (['A4', 'A5', '80mm'] as InvoicePaperSize[]).map((id) => INVOICE_PAGE_SPECS[id]);

/**
 * بيقرا المقاس من الإعدادات. فاضي أو غريب → A4.
 * (مش بيرمي استثناء: الإعدادات بتيجي من نسخة احتياطية قديمة كمان.)
 */
/**
 * أسماء بديلة للمقاسات — القيمة الغلط بتيجي من استعادة نسخة قديمة أو قاعدة معدّلة، مش من
 * الشاشة (الشاشة فيها ٣ قيم صح). «thermal» و«80» كانوا بيطبعوا **A4 بصمت** — محل فاكر إنه
 * بيطبع رول بيلاقي ورقة A4 تالفة، ومحدش قاله ليه.
 */
const INVOICE_PAGE_ALIASES: Record<string, InvoicePaperSize> = {
  '80': '80mm', '80mm': '80mm', '80 mm': '80mm', roll: '80mm', رول: '80mm',
  thermal: '80mm', حراري: '80mm', حرارى: '80mm', 'حرارى80': '80mm',
  a4: 'A4', a5: 'A5'
};

/**
 * المقاس + **هل القيمة كانت مفهومة**. المقاس لوحده مش كفاية: الرجوع لـA4 في السكات هو العيب
 * نفسه، فاللي بيطبع لازم يعرف إن الإعداد غلط ويعرف المحل.
 */
export function resolveInvoicePageSizeDetailed(settings?: { invoicePaperSize?: string } | null): { size: SheetPageSize; warning?: string } {
  const raw = String(settings?.invoicePaperSize ?? '').trim();
  const key = raw.toLowerCase().replace(/\s+/g, '');
  // «مفيش قيمة» ≠ «فيه قيمة مش مفهومة»: الفراغ هو الافتراضي (A4) ومش خطأ، فما بيتحذّرش هنا.
  // التنبيه الواحد للمحل إنه ما ضبطش مقاس بيبقى في شاشة الإعدادات، مش في كل طبعة.
  if (!raw) return { size: INVOICE_PAGE_SIZE };
  const alias = INVOICE_PAGE_ALIASES[key];
  if (alias) return { size: alias };
  const hit = (Object.keys(INVOICE_PAGE_SPECS) as InvoicePaperSize[]).find((id) => id.toLowerCase() === key);
  if (hit) return { size: hit };
  return {
    size: INVOICE_PAGE_SIZE,
    warning: `مقاس الورق في الإعدادات «${raw}» مش معروف — هيتم الطباعة على A4. اختار المقاس الصح من الإعدادات.`
  };
}

export function resolveInvoicePageSize(settings?: { invoicePaperSize?: string } | null): SheetPageSize {
  return resolveInvoicePageSizeDetailed(settings).size;
}

const MM_PER_PX = 25.4 / 96;

/**
 * رمز العملة اللي `formatCurrency` بيحطه في آخر كل مبلغ («ج.م»).
 * على الورق الحراري المبلغ بيتطبع بلا رمز والرمز بيتكتب مرة في رأس العمود:
 * ٥٨–٨٠ مم ما فيهاش عرض لـ«1,250.00 ج.م» في عمود، والرمز في كل سطر بيلفّ السطر
 * لسطرين وبيطوّل الرول.
 */
function currencySuffix(settings?: { currency?: string } | null): string {
  return shopCurrency(settings);
}

/** مبلغ على الورق الحراري: نفس الفورماتر، بلا رمز العملة. */
function moneyBare(amount: number): string {
  return formatMoney(amount, '').trim();
}

/** تقدير عدد السطور اللي بياخدها نص في عمود بعرض معيّن (مم). */
function textLines(text: string, fontPx: number, usableMm: number): number {
  // عرض الحرف العربي المقيس على خط التقرير عند ١٠px ≈ ٠٫٣٨em (cal14c + معايرة الطول)
  const charMm = fontPx * MM_PER_PX * 0.38;
  const widthMm = Math.max(1, String(text ?? '').length) * charMm;
  return Math.max(1, Math.ceil(widthMm / Math.max(1, usableMm)));
}

/**
 * طول الرول بالمليمتر، محسوب من عدد السطور الحقيقية في الورقة.
 * الأسماء الطويلة بتلفّ على أكتر من سطر، فبتتحسب بسطورها مش بسطر واحد.
 * الحد الأدنى ٦٠ مم (رول أقصر من كده بيتقطع)، والأقصى ١٠٠٠ مم (درايفر الرول
 * بيرفض أطول من كده، والفاتورة اللي أطول من كده بتتقسم على الرول المتصل).
 */
export function estimateRollHeightMm(spec: InvoicePageSpec, options: PrintReportOptions): number {
  const width = spec.widthMm || 80;
  const usable = Math.max(10, width - 2 * spec.marginMm - 2.4);
  // نفس نسب الأعمدة اللي في `pageSpecCss` — لو اختلفوا التقدير بيعدّ سطور مش موجودة
  const itemFrac = spec.columns === 3 ? 0.52 : 0.46;
  const itemWidthMm = usable * itemFrac;
  const moneyWidthMm = usable * (spec.columns === 3 ? 0.28 : 0.21);

  let rowsMm = 0;
  for (const row of options.rows || []) {
    const nameLines = textLines(String(row[0] ?? ''), spec.baseFontPx, itemWidthMm);
    const priceLines = spec.columns === 4
      ? textLines(String(row[2] ?? ''), spec.baseFontPx, moneyWidthMm)
      : 1;
    rowsMm += Math.max(nameLines, priceLines) * spec.est.rowMm;
  }

  let notesMm = 0;
  for (const note of options.notes || []) {
    notesMm += textLines(String(note), spec.baseFontPx, usable) * spec.est.noteMm;
  }

  // ٨٪ فوق كتلة الصفوف: سطر بيلفّ على سطرين بيفضل مساحة، والقص مرفوض
  const total = spec.est.headMm + 4 + rowsMm * 1.08 + notesMm + spec.est.footMm + 2 * spec.marginMm + 2; // +4مم سطر التعريف المكرر P1
  return Math.min(1000, Math.max(60, Math.ceil(total)));
}

/** CSS بيخص المقاس ده لوحده — بيتضاف بعد ستايل المحرك فاللي فيه بيكسب. */
function pageSpecCss(spec: InvoicePageSpec): string {
  const rules: string[] = [];
  rules.push(`body { font-size: ${spec.baseFontPx}px; }`);
  // **الهامش في `@page` وبس.** المحرك بيدّي الـbody هامش كمان لأن `printToPDF` بيمشي
  // بهوامش صفر، ومقيس على الشجرة إن Chromium بيطبّق هامش `@page` فوق هامش الـbody:
  // ورقة A4 طلعت بهامش ٢٢ مم بدل ١٢، والرول الحراري طلع صفحتين (التذييل اتدفع للتانية).
  // فالورقة دي بتصفّر هامش الـbody، والهامش بيجي من `@page` في المسارين: طباعة وتصدير.
  rules.push('body.export-sheet { padding: 0; }');
  if (spec.thermal) {
    const logo = spec.logoMm;
    rules.push('.watermark { display: none; }');
    rules.push('.header { border-bottom-width: 2px; padding-bottom: 5px; margin-bottom: 2px; gap: 6px; }');
    rules.push(`.header img.logo { width: ${logo}mm; height: ${logo}mm; border-radius: 3px; padding: 0; background: transparent; }`);
    rules.push(`.header .company-name { font-size: ${spec.baseFontPx + 1.5}px; }`);
    rules.push(`.header .company-meta { font-size: ${spec.baseFontPx - 1}px; gap: 4px; margin-top: 1px; }`);
    // شارة «Agri Plus» الملوّنة بتاكل عرض الورقة الضيقة وبتطبع مساحة غامقة على الحراري
    rules.push('.header .brand-badge { display: none; }');
    // شريط العنوان بيتحوّل لسطر بسيط بخط فاصل: الحراري ما بستحملش خلفية غامقة
    rules.push('.title-band { background: none; color: var(--ink); padding: 3px 0; border-radius: 0; margin: 4px 0 6px; border-bottom: 1px dashed var(--line); }');
    rules.push(`.title-band h1 { font-size: ${spec.baseFontPx + 1}px; }`);
    rules.push(`.title-band .subtitle { font-size: ${spec.baseFontPx - 1}px; opacity: 1; color: var(--muted); }`);
    rules.push(`thead th { font-size: ${spec.baseFontPx}px; padding: 3px 4px; white-space: normal; }`);
    rules.push(`thead tr.identity-row th { font-size: ${spec.baseFontPx - 1}px; padding: 2px 4px; }`);
    rules.push(`tbody td { font-size: ${spec.baseFontPx}px; padding: 3px 4px; }`);
    // بلوك الملاحظات في المحرك ليه ستايل inline (margin 10px · padding 8px 12px · خلفية ·
    // حد يمين · خط 11px)، فالستايل العادي ما بيغلبوش: هنا `!important` بالقصد.
    // على الرول بيتحوّل لسطرين بلا صندوق رمادي، والمساحة بتتوفّر لكل فاتورة.
    rules.push('.report-notes { margin: 2px 0 !important; padding: 2px 4px !important;'
      + ' border-right: none !important; background: none !important; border-radius: 0 !important;'
      + ` font-size: ${spec.baseFontPx - 1}px !important; line-height: 1.3 !important; }`);
    rules.push('.report-notes p { margin: 0 !important; }');
    rules.push(`.footer { margin-top: 6px; padding-top: 4px; font-size: ${spec.baseFontPx - 1}px; }`);
    rules.push('body { line-height: 1.35; }');
    // `table-layout: fixed` بلا `colgroup` بيقسم الأعمدة بالتساوي، وده كان بيخلّي اسم الصنف
    // يلفّ على ٣ سطور والمبلغ على سطرين. العروض دي مقيسة على رندر ٨٠ مم.
    const cols = spec.columns === 3 ? [52, 28, 20] : [46, 12, 21, 21];
    cols.forEach((w, i) => {
      rules.push(`thead th:nth-child(${i + 1}), tbody td:nth-child(${i + 1}) { width: ${w}%; }`);
    });
    rules.push('tbody td:nth-child(n+2) { white-space: nowrap; }');
  } else if (spec.id === 'A5') {
    rules.push(`.header img.logo { width: ${spec.logoMm}mm; height: ${spec.logoMm}mm; }`);
    rules.push('.header .company-name { font-size: 16px; }');
    rules.push('.title-band { padding: 9px 14px; margin: 10px 0 12px; border-radius: 10px; }');
    rules.push('.title-band h1 { font-size: 15px; }');
    rules.push('thead th { font-size: 11px; padding: 7px 8px; }');
    rules.push('tbody td { font-size: 11px; padding: 6px 8px; }');
    rules.push('.footer { margin-top: 14px; padding-top: 8px; font-size: 9.5px; }');
  }
  if (spec.columns === 3) {
    // ٥٨ مم: العمود الرابع بيتشال من الجدول نفسه (buildInvoiceSheet)، هنا بس عرض الأعمدة.
    rules.push('table col.c-item { width: 50%; } table col.c-mid { width: 28%; } table col.c-total { width: 22%; }');
  }
  return rules.join('\n  ');
}

/**
 * بتكتب المقاس في قاعدة `@page` الوحيدة اللي المحرك بيكتبها (`pdf.ts:361`)،
 * وبتضيف تجاوزات المقاس (هوامش، خط، ترويسة، أعمدة) في آخر `<style>`.
 */
export function applyPageSpec(html: string, size: SheetPageSize, options?: PrintReportOptions): string {
  const spec = INVOICE_PAGE_SPECS[size] || INVOICE_PAGE_SPECS[INVOICE_PAGE_SIZE];
  const pageSize = spec.thermal
    ? `${spec.widthMm}mm ${options ? estimateRollHeightMm(spec, options) : 200}mm`
    : spec.cssSize;
  const rule = `@page { size: ${pageSize}; margin: ${spec.marginMm}mm; }`;
  let out = /@page\s*\{[^}]*\}/i.test(html)
    ? html.replace(/@page\s*\{[^}]*\}/i, rule)
    : html.replace(/<\/style>/i, `  ${rule}\n</style>`);
  const extra = `<style>\n  ${pageSpecCss(spec)}\n</style>\n</head>`;
  out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, extra) : out + extra;
  return out;
}

/**
 * مقاس الصفحة اللي بيتسلم لقناة التصدير (`printToPDF`) بالميكرون.
 * الرول الحراري طوله محسوب من الورقة نفسها، والمقاسات المكتبية ثابتة.
 */
export function pageMicrons(spec: InvoicePageSpec, options?: PrintReportOptions): { widthMicrons: number; heightMicrons: number } {
  const height = spec.thermal
    ? (options ? estimateRollHeightMm(spec, options) : 200)
    : (spec.heightMm || 297);
  return { widthMicrons: Math.round((spec.widthMm || 210) * 1000), heightMicrons: Math.round(height * 1000) };
}

/** توافق للخلف: نفس الدالة بلا تقدير طول الرول. */
export function applyPageSize(html: string, size: SheetPageSize): string {
  return applyPageSpec(html, size);
}

export interface InvoiceSheetResult {
  ok: boolean;
  /** سبب الرفض بنص يقراه المحل */
  message?: string;
  options?: PrintReportOptions;
  fileName?: string;
  pageSize?: SheetPageSize;
  /** تحذير ظاهر للمحل عن إعداد مقاس غير مفهوم (ما بيغيّرش المقاس، بيمنع الصمت) */
  pageSizeWarning?: string;
}

export function buildInvoiceSheet(inv: Invoice, data: AppData): InvoiceSheetResult {
  const pageSizeResolved = resolveInvoicePageSizeDetailed(data?.settings);
  const pageSize = pageSizeResolved.size;
  if (!inv || !Array.isArray(inv.items)) {
    return { ok: false, message: 'الفاتورة مش مقروءة — مافيش ورقة تطلع منها. افتحها من شاشة التعديل وشوف فيها إيه.' };
  }
  if ((inv as any).dataDamaged === true) {
    return { ok: false, message: `الفاتورة رقم «${inv.number}» بنودها لا تُقرأ، فما ينفعش تتطبع — الورقة هتطلع بصفوف فاضية. أصلح الفاتورة من شاشة التعديل الأول.` };
  }
  const unreadable = getInvoiceUnreadablePriceLines(inv);
  if (unreadable.count > 0) {
    const names = unreadable.names.slice(0, 2).join('، ');
    return {
      ok: false,
      message: `الفاتورة رقم «${inv.number}» فيها ${unreadable.count} سطر بسعر غير مقروء${names ? ` (${names})` : ''} — `
        + 'الورقة هتطلع بأرقام ناقصة، وما اطبعتهاش. صحّح السعر من شاشة التعديل الأول.'
    };
  }

  const items = inv.items;
  if (items.length === 0) {
    return { ok: false, message: `الفاتورة رقم «${inv.number}» مافيهاش سطور — الورقة هتطلع بإجمالي بلا بنود. أضف الأصناف الأول.` };
  }
  // سطر مبلغه نص غير رقمي (زي «1,250» المخزَّن كنص) بيتطبع «غير معروف» في عمود السعر،
  // وده ورقة ناقصة قدام العميل. الرفض هنا بيسمّي السطر قبل أي طباعة.
  const unreadableLines = items
    .map((it, idx) => ({ idx, it }))
    .filter(({ it }) => !Number.isFinite(Number(it.unitPrice)) || !Number.isFinite(Number(it.total)));
  if (unreadableLines.length > 0) {
    const names = unreadableLines.slice(0, 2).map(({ it }) => it.productName || 'سطر').join('، ');
    return {
      ok: false,
      message: `الفاتورة رقم «${inv.number}» فيها ${unreadableLines.length} سطر مبلغه مش رقم (${names}) — `
        + 'الورقة هتطلع بأرقام ناقصة، وما اطبعتهاش. صحّح السعر من شاشة التعديل الأول.'
    };
  }

  const spec = INVOICE_PAGE_SPECS[pageSize];
  const cur = currencySuffix(data.settings);
  // على الرول الحراري المبلغ بلا رمز، والرمز في رأس العمود مرة واحدة.
  const money = spec.thermal ? moneyBare : (n: number) => formatCurrency(n, cur);
  // ١١ ديسمبر (تدقيق عدائي): سعر الوحدة كان بيتطبع بمنزلتين والإجمالي محسوب بأربع، فسطر
  // «3 × 12.35 = 37.04» بيخلي العميل يضرب بنفسه ويطلع 37.05. السعر بيتطبع بدقته الحقيقية
  // (لحد ٤ خانات، بلا أصفار زايدة)، والسطر اللي فيه كسر تحت القرش بيتقال في ملاحظة على الورقة.
  // سعر الوحدة بيتطبع بمنزلتين زي كل مبلغ على الورقة (تنسيق واحد للفلوس)، لكن السطر اللي سعره
  // فيه كسر تحت القرش بيتقال في ملاحظة: الإجمالي محسوب بالسعر الكامل. من غير الكلمة دي العميل
  // بيضرب 3 × 12.35 ويطلع 37.05 والورقة بتقول 37.04 — فرق بلا تفسير على ورقة فلوس.
  const priceText = (n: number): string => {
    const v = Number(n);
    if (!Number.isFinite(v)) return money(v);
    const rounded = Math.round(v * 10000) / 10000;
    if (Math.abs(rounded * 100 - Math.round(rounded * 100)) < 1e-9) return money(rounded);
    // كسر تحت القرش: بيتطبع بدقته (٣ أو ٤ خانات، بلا أصفار زايدة) عشان ضرب العميل يطابق الإجمالي.
    const txt = String(rounded);
    return spec.thermal ? txt : `${txt} ${cur}`;
  };
  const priceFracLines = items.filter((it) => {
    const v = Number(it.unitPrice);
    if (!Number.isFinite(v)) return false;
    return Math.abs(v * 100 - Math.round(v * 100)) > 1e-9;
  });
  const headers = spec.columns === 3
    ? ['الصنف', `كمية × سعر (${cur})`, `الإجمالي (${cur})`]
    : spec.thermal
      ? ['الصنف', 'كمية', 'سعر', `إجمالي (${cur})`]
      : ['الصنف', 'الكمية', 'السعر', 'الإجمالي'];

  const rows: (string | number)[][] = spec.columns === 3
    ? items.map((it) => [
        it.productName,
        `${it.quantity} × ${priceText(it.unitPrice)}`,
        money(it.total)
      ])
    : items.map((it) => [
        it.productName,
        it.quantity,
        priceText(it.unitPrice),
        money(it.total)
      ]);
  const totals = (label: string, value: string): (string | number)[] =>
    spec.columns === 3 ? [label, '', value] : [label, '', '', value];
  const totalsStartIndex = items.length;
  // P4: على الرول بلا خصم الإجمالي = الصافي، فبيتخفى ويفضل الصافي بس.
  if (!spec.thermal || inv.discount > 0) rows.push(totals('الإجمالي', money(inv.subtotal)));
  if (inv.discount > 0) rows.push(totals('الخصم', money(-inv.discount)));
  rows.push(totals('الصافي', money(inv.total)));
  const totalsRowIndex = rows.length - 1;

  // المدفوع والمتبقي: من التحصيلات المرتبطة بالفاتورة نفسها (`invoiceId`)، مش من رصيد العميل.
  // ١١ ديسمبر (مراجعة المدقق): `Number(c.amount || 0)` كانت تقرا التحصيل غير المقروء **صفر**،
  // والمتبقي يتضخّم على ورق العميل — الورقة تقول عليه أكتر مما دفع. القاعدة اللي بتحكم الملف
  // نفسها: رقم مكان مبلغ = ورقة كذب. فالتحصيل غير المقروء بيتسمّى، والمتبقي ما يتطبعش كرقم مؤكد.
  const linkedRows = (data.collections || []).filter((c: any) => c && c.invoiceId === inv.id);
  // ١١ ديسمبر (قرار المالك، ١٧:١٥): الورقة تقول الحقيقتين، كل واحدة باسمها.
  // «المدفوع على الفاتورة» من التحصيلات **المربوطة بالفاتورة دي بس**. تحصيل العميل اللي بلا
  // `invoiceId` بيتقال «على الحساب» في بلوك حساب العميل — مش مدفوعاً على الفاتورة.
  // (كان بيضاف للمدفوع: عميل ب٣ فواتير وتحصيل واحد ٥٠٠ كان بياخد ٣ ورقات كل واحدة تقول
  // «مدفوع ٥٠٠» — نفس الفلوس على كل ورقة، والورق بيتسلّم.)
  // التخصيص اللي مش موجود في القاعدة ما يتقالش على الورق.
  const unlinkedRows = (data.collections || []).filter((c: any) => c && !c.invoiceId && c.customerId && inv.customerId && String(c.customerId) === String(inv.customerId));
  // PC-008 (قرار ١٤ ديسمبر): دفعة على الحساب (تحصيل غير مربوط بفاتورة) كانت بتخفّض رصيد العميل
  // والورقة تطبع «مدفوع 0.00» بلا كلمة. الورقة بتسمّيها سطراً منفصلاً: «دفعات على الحساب».
  const unlinkedUnreadable = unlinkedRows.filter((c: any) => !readMoney((c as any).amount).ok);
  const unlinkedTotal = unlinkedRows.reduce((sum: number, c: any) => {
    const read = readMoney((c as any).amount);
    return sum + (read.ok && read.value != null ? Number(read.value) : 0);
  }, 0);
  // ١١ ديسمبر (تشغيل حقيقي عند المالك): التحصيل اللي مالهوش رقم إيصال كان بيطبع **المعرّف
  // الداخلي (UUID)** على ورقة العميل: «مرتبط بالفاتورة: 55.00 ج.م (04af64b8-…#)». الورق
  // بيتسلّم لعميل، والمعرّف الداخلي مش رقم يتقال. الترتيب: رقم الإيصال، وإلا تاريخ التحصيل،
  // وإلا كلمة «تحصيل» — ومفيش UUID على أي ورقة.
  const receiptLabel = (c: any) => {
    const num = String(c?.receiptNumber || '').trim();
    if (num) return `#${num}`;
    const day = String(c?.date || '').trim();
    if (day) return `تحصيل ${day}`;
    // معرّف قصير بسمّي التحصيل لما مفيش رقم إيصال ولا تاريخ. معرّف UUID داخلي ما بيتطبعش:
    // العميل بيقرا الورق، والـUUID مش تسمية.
    const id = String(c?.id || '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    return id && !isUuid ? `#${id}` : 'تحصيل';
  };
  const unreadableLinked = linkedRows.filter((c: any) => !readMoney(c.amount).ok);
  const linkedPaid = linkedRows.map((c: any) => readMoney(c.amount)).reduce((sum: number, r) => sum + (r.ok && r.value != null ? Number(r.value) : 0), 0);
  const linkedNames = linkedRows.map(receiptLabel).join(' · ');
  // PC-011 (قرار ١٤ ديسمبر): «المتبقي على الفاتورة» كان بيتجاهل مرتجعات الفاتورة — فاتورة ٢٠٠
  // وعليها مرتجع ١٠٠ كانت بتطبع «متبقي 200». المتبقي = الصافي − المدفوع على الفاتورة − مرتجعاتها.
  const invoiceReturns = liveReturns((data.returns || []).filter((r: any) => r && String(r.invoiceId || '') === String(inv.id)));
  const unreadableReturns = invoiceReturns.filter((r: any) => !readMoney((r as any).total).ok);
  const returnsTotal = invoiceReturns.reduce((sum: number, r: any) => {
    const read = readMoney((r as any).total);
    return sum + (read.ok && read.value != null ? Number(read.value) : 0);
  }, 0);
  const refundsTotal = invoiceReturns.reduce((sum: number, r: any) => {
    const read = readMoney((r as any).refundAmount);
    return sum + (read.ok && read.value != null ? Number(read.value) : 0);
  }, 0);
  const remaining = Math.max(0, Math.round((Number(inv.total || 0) - linkedPaid - returnsTotal + refundsTotal) * 100) / 100);
  // قاعدة المالك: تحصيل مرتبط غير مقروء ⇒ «غير معروف»، مش مجموع جزئي.
  const paidText = unreadableLinked.length > 0 ? 'غير معروف' : money(linkedPaid);
  const remainingText = (unreadableLinked.length > 0 || unreadableReturns.length > 0) ? 'غير معروف' : money(remaining);
  // ١١ ديسمبر (تدقيق عدائي): تحصيل أكبر من قيمة الفاتورة كان بيطبع «المدفوع 500 · المتبقي 0»
  // بلا كلمة — والفرق فلوس للعميل. الزيادة بتتسمّى بالكلام: رصيد دائن للعميل، مش صفر صامت.
  const overpaid = unreadableLinked.length === 0 ? Math.round((linkedPaid + returnsTotal - refundsTotal - Number(inv.total || 0)) * 100) / 100 : 0;
  const creditNote = overpaid > 0.005
    ? `التحصيل أكتر من قيمة الفاتورة بـ ${money(overpaid)} — رصيد دائن للعميل.`
    : null;

  // بلوك حساب العميل: المتبقي من **نفس دالة كشف الحساب** (`getCustomerBalance`) — رقم واحد
  // لسطحين، فمجموع الورق ما يختلفش عن كشف الحساب.
  const customerRow = (data.customers || []).find((c: any) => String(c.id) === String(inv.customerId)) || null;
  const account = (() => {
    if (!customerRow) return null;
    const readable = (v: unknown) => { const r = readMoney(v); return r.ok && r.value != null ? Number(r.value) : 0; };
    const unreadable = (v: unknown) => !readMoney(v).ok;
    const myInvoices = (data.invoices || []).filter((i: any) => String(i.customerId) === String(inv.customerId));
    const myCollections = (data.collections || []).filter((c: any) => String(c.customerId) === String(inv.customerId));
    const mySettlements = ((data as any).customerSettlements || []).filter((s: any) => String(s.customerId) === String(inv.customerId));
    const myReturns = liveReturns(data.returns).filter((r: any) => String(r.customerId) === String(inv.customerId));
    const total = readable((customerRow as any).openingBalance) + myInvoices.filter((i: any) => !unreadable(i.total)).reduce((s: number, i: any) => s + readable(i.total), 0);
    const paid = myCollections.filter((c: any) => !unreadable(c.amount)).reduce((s: number, c: any) => s + readable(c.amount), 0);
    const settlementsTotal = mySettlements.filter((s: any) => !unreadable(s.amount)).reduce((sum: number, s: any) => sum + readable(s.amount), 0);
    const returnsTotal = myReturns.filter((r: any) => !unreadable(r.total)).reduce((s: number, r: any) => s + readable(r.total), 0);
    const refunds = myReturns.filter((r: any) => !unreadable(r.total)).reduce((s: number, r: any) => s + readable(r.refundAmount), 0);
    const unknown = collectCustomerUnreadableAmounts(customerRow as any, data as any).total;
    const balance = getCustomerBalance(customerRow as any, data as any);
    // AGP-055 (١١:٢٨): `getCustomerBalance` بيجمع `cashKept` كمان (كاش فضل مع العميل بعد إلغاء
    // مرتجع). البلوك كان بيطبع إجمالي − مرتجعات + مسترد − مدفوع، فمكوناته ما تجمعش لـ«المتبقي»
    // بأي مبلغ محتجز — والورقة اللي أرقامها ما تجمعش بتخلي العميل يشك في الرقم كله.
    const cashKept = cashKeptByCustomer(data.returns, String(inv.customerId));
    return { total, paid, settlementsTotal, returnsTotal, refunds, cashKept, unknown, balance };
  })();
  const accountText = account
    ? `حساب العميل: إجمالي ${money(account.total)}`
      + (account.returnsTotal > 0 ? ` · مرتجعات ${money(account.returnsTotal)}` : '')
      + (account.refunds > 0 ? ` · مسترد ${money(account.refunds)}` : '')
      + (account.cashKept > 0.005 ? ` · كاش محتجز من مرتجع ملغي ${money(account.cashKept)}` : '')
      + ` · مدفوع ${money(account.paid)}`
      + (account.settlementsTotal > 0 ? ` · تسويات عميل ${money(account.settlementsTotal)}` : '')
      // M10: رصيد سالب = فلوس للعميل عند المحل — «رصيد دائن للعميل» بالقيمة المطلقة،
      // مش «المتبقي -100» اللي بتقرا دينًا عليه.
      + (account.unknown > 0
        ? ` · المتبقي غير معروف (${account.unknown} مبلغ غير مقروء)`
        : account.balance < -0.005
          ? ` · رصيد دائن للعميل ${money(Math.abs(account.balance))}`
          : ` · المتبقي ${money(account.balance)}`)
    : '';

  // التفصيل: المرتبط بالفاتورة برقمه. التحصيل غير المرتبط بيتقال على الحساب، مش هنا.
  const paymentDetail = unreadableLinked.length > 0
    ? `${unreadableLinked.length} تحصيل مرتبط مبلغه غير مقروء (${unreadableLinked.map(receiptLabel).join(' · ')}) — المدفوع والمتبقي غير معروفين`
    : (linkedRows.length ? `مرتبط بالفاتورة: ${money(linkedPaid)} (${linkedNames})` : '');
  const accountShort = account
    ? (account.unknown > 0 ? 'غير معروف'
      : account.balance < -0.005 ? `رصيد دائن للعميل ${money(Math.abs(account.balance))}`
      : money(account.balance))
    : '';
  // قرار المالك (١١/١٢): الفاتورة اللي اتعدّلت بعد ما اتطُبعت لازم الورقة تقول كده — الورق القديم
  // في إيد العميل، والجديد لازم يتعرف. الشرط على التوقيتين، مش على وجود الملاحظة.
  const editedAfterPrint = !!(inv.printedAt && inv.updatedAt && new Date(inv.updatedAt).getTime() > new Date(inv.printedAt).getTime());
  const editedMark = 'نسخة معدّلة — استبدل القديمة';
  const priceNote = priceFracLines.length > 0
    ? `${priceFracLines.length === 1 ? 'سطر' : priceFracLines.length + ' سطور'} بسعر فيه كسر تحت القرش — الإجمالي محسوب بالسعر الكامل مش بالتقريب المطبوع.`
    : null;
  const notes: string[] = spec.thermal
    // على الرول: سطرين بالظبط (قرار المالك) — الرول ورق ضيق وكل سطر بيتحسب
    ? [
        `فاتورة ${inv.number} · ${formatDate(inv.date)}`,
        `مدفوع على الفاتورة ${paidText} · متبقي ${remainingText}${remainingText === 'غير معروف' ? '' : ' ' + cur}`
          + (account ? (account.unknown === 0 && account.balance < -0.005 ? ` · ${accountShort}` : ` · على الحساب ${accountShort}`) : '')
          + (paymentDetail ? ' · ' + paymentDetail : '')
          + (editedAfterPrint ? ' · ' + editedMark : '')
      ]
    : [
        `فاتورة رقم: ${inv.number}`,
        `التاريخ: ${formatDate(inv.date)}`,
        // سطر واحد للمدفوع والمتبقي على الفاتورة (قرار ١٧:١٦): البلوك يفضل ٤ سطور
        // — رقم · تاريخ · مدفوع/متبقي على الفاتورة · حساب العميل.
        `المدفوع على الفاتورة ${paidText} · المتبقي عليها ${remainingText}${returnsTotal > 0 || unreadableReturns.length > 0 ? ` (بعد مرتجعات بقيمة ${unreadableReturns.length > 0 ? 'غير معروفة' : money(returnsTotal)})` : ''}${unlinkedRows.length > 0 ? ` · دفعات على الحساب: ${unlinkedUnreadable.length > 0 ? 'غير معروف' : money(unlinkedTotal)} (مش مربوطة بالفاتورة دي — مخصومة من رصيد العميل)` : ''}${paymentDetail ? ' · ' + paymentDetail : ''}`,
        ...(accountText ? [accountText] : []),
        ...(editedAfterPrint ? [editedMark] : [])
      ];
  // tip31: التعليق فوق بيقول «على الرول: سطرين بالظبط (قرار المالك)» — والسطر ده كان بيزوّد
  // سطراً ثالثاً، فالبند 14 (٤ سطور على A4 وسطرين على الرول) كان بيحمر. **وملاحظات المحل ما
  // تختفيش**: بتتضاف على آخر سطر من البلوك بدل ما تبقى سطراً جديداً — نفس المعلومة، ونفس عدد
  // السطور اللي الورق بيوعد بيه.
  if (inv.notes && inv.notes.trim()) notes[notes.length - 1] += ` · ملاحظات: ${inv.notes.trim()}`;
  if (priceNote) notes[notes.length - 1] += ` · ${priceNote}`;
  if (creditNote) notes[notes.length - 1] += ` · ${creditNote}`;

  const options: PrintReportOptions = {
    title: `فاتورة بيع — ${inv.number}`,
    companyName: data.settings?.name,
    companyPhone: data.settings?.phone,
    companyAddress: data.settings?.address,
    companyLogo: data.settings?.logo,
    // PC-099 (قرار ١٤ ديسمبر): الفاتورة تحتفظ باسم وقت البيع كمرجع، **لكن الطباعة تطبع الاسم
    // الحالي** للعميل، ولو مختلف يتكتب سطر صغير بالاسم وقت البيع. (كانت بتطبع الاسم القديم دايماً.)
    subtitle: (() => {
      const currentName = String((data.customers || []).find((c: any) => String(c?.id || '') === String(inv.customerId || ''))?.name || '').trim();
      const printedName = currentName || inv.customerName || 'بدون اسم';
      const soldAs = String(inv.customerName || '').trim();
      const changed = !!currentName && !!soldAs && currentName !== soldAs;
      return `العميل: ${printedName}${changed ? ` — الاسم وقت البيع: ${soldAs}` : ''}`;
    })(),
    headers,
    rows,
    totalsRowIndex,
    totalsStartIndex,
    currency: cur,
    identityLine: `فاتورة ${inv.number} — العميل: ${String((data.customers || []).find((c: any) => String(c?.id || '') === String(inv.customerId || ''))?.name || inv.customerName || 'بدون اسم')}`,
    notes,
    footerNote: 'شكراً لتعاملكم معنا'
  };

  return { ok: true, options, fileName: `فاتورة-${inv.number}-${todayLocalDate()}.pdf`, pageSize, pageSizeWarning: pageSizeResolved.warning };
}

export interface InvoiceHtmlResult {
  ok: boolean;
  message?: string;
  html?: string;
  fileName?: string;
  pageSize?: SheetPageSize;
  /** صفوف الورقة — التصدير محتاجها عشان يحسب طول الرول */
  sheetOptions?: PrintReportOptions;
  /** إعداد مقاس غير مفهوم — بيتعرض للمحل قبل الطباعة، ما بيغيّرش المقاس */
  pageSizeWarning?: string;
}

/**
 * ورقة الفاتورة كـHTML كامل جاهز للطباعة أو للتصدير.
 * `forPrint` بيضيف سكربت الطباعة التلقائي (نفس اللي زر الطباعة في التقارير بيستخدمه).
 * المقاس: من الإعدادات، إلا لو اتحدد صريح في `opts.pageSize`.
 */
export async function buildInvoiceSheetHtml(
  inv: Invoice,
  data: AppData,
  opts: { forPrint: boolean; pageSize?: SheetPageSize }
): Promise<InvoiceHtmlResult> {
  const sheet = buildInvoiceSheet(inv, data);
  if (!sheet.ok || !sheet.options) return { ok: false, message: sheet.message };
  const size = opts.pageSize || sheet.pageSize || resolveInvoicePageSize(data?.settings);
  const html = await buildReportHtml(sheet.options, opts.forPrint);
  return { ok: true, html: applyPageSpec(html, size, sheet.options), fileName: sheet.fileName, pageSize: size, sheetOptions: sheet.options, pageSizeWarning: sheet.pageSizeWarning };
}

/** طباعة الورقة: نفس قناة الطباعة الموجودة (`print-html-report`) بنفس حارس «مفيش قناة». */
export async function printInvoiceSheet(inv: Invoice, data: AppData): Promise<{ ok: boolean; message?: string }> {
  const built = await buildInvoiceSheetHtml(inv, data, { forPrint: true });
  if (!built.ok || !built.html) {
    appAlert(built.message || 'ما ينفعش تتطبع الفاتورة دي.');
    return { ok: false, message: built.message };
  }
  const api = (window as any).electronAPI;
  if (!api?.printHtmlReport) {
    appAlert('الطباعة غير متاحة في هذا التشغيل — أعد تشغيل البرنامج.');
    return { ok: false, message: 'no print channel' };
  }
  // إعداد المقاس الغلط ما يعدّيش في السكات: المحل لازم يعرف إن الورقة مش بالمقاس اللي فاكره.
  if (built.pageSizeWarning) appAlert(built.pageSizeWarning);
  const spec = INVOICE_PAGE_SPECS[built.pageSize || INVOICE_PAGE_SIZE];
  const res = await api.printHtmlReport(built.html, pageMicrons(spec, built.sheetOptions));
  if (res && res.canceled) return { ok: false, message: 'أُلغيت الطباعة — لم يُطبع شيء.' };
  if (res && res.success === false) {
    const message = res.message || res.failureReason || 'تعذّرت الطباعة.';
    appAlert(message);
    return { ok: false, message };
  }
  return { ok: true };
}

/** تصدير الورقة PDF: نفس قناة التصدير الموجودة (`export-html-to-pdf`). */
export async function exportInvoiceSheetPdf(inv: Invoice, data: AppData): Promise<{ ok: boolean; message?: string; path?: string; fileName?: string; verified?: boolean }> {
  const gate = await requireFlushedBefore('التصدير');
  if (!gate.ok) { appAlert(gate.message); return { ok: false, message: gate.message }; }
  const built = await buildInvoiceSheetHtml(inv, data, { forPrint: false });
  if (!built.ok || !built.html) {
    appAlert(built.message || 'ما ينفعش تتطبع الفاتورة دي.');
    return { ok: false, message: built.message };
  }
  const api = (window as any).electronAPI;
  if (!api?.exportHtmlToPdf) {
    appAlert('تصدير PDF غير متاح في هذا التشغيل — أعد تشغيل البرنامج.');
    return { ok: false, message: 'no export channel' };
  }
  // المقاس بيتبعت مع الورقة: من غيره `printToPDF` بيطبع كل حاجة A4 (بند 14)
  const spec = INVOICE_PAGE_SPECS[built.pageSize || INVOICE_PAGE_SIZE];
  const pageSpec = pageMicrons(spec, built.sheetOptions);
  const res = await api.exportHtmlToPdf(built.html, built.fileName, pageSpec);
  if (res && res.canceled) return { ok: false, message: 'أُلغي التصدير — لم يُحفظ ملف.' };
  if (res && res.success === false) {
    appAlert('تعذّر تصدير الملف: ' + (res.message || res.error || 'خطأ غير معروف'));
    return { ok: false, message: res.message || res.error };
  }
  // متوسط ٢٢: ✓ بعد التحقق من الملف على القرص في العملية الرئيسية.
  if (res?.verified && res?.path) {
    appAlert(`✓ نجح التصدير: ${built.fileName}\nالمسار: ${res.path || ''}\nالحجم: ${res.fileSize || 0} بايت`);
    return { ok: true, path: res.path, fileName: built.fileName, verified: true };
  }
  appAlert('لم ينجح التصدير: الملف لم يتحقق منه بنيويًا على القرص.');
  return { ok: false, message: 'unverified report file' };
}

/** متوسط ٢٠: فاتورة واتساب — PDF مسمّى محفوظ ومتحقق منه، ثم واتساب برقم العميل للإرفاق. */
export async function shareInvoiceWhatsapp(inv: Invoice, data: AppData): Promise<{ ok: boolean; message?: string }> {
  const customer = (data.customers || []).find((c: any) => String(c.id) === String(inv.customerId));
  if (whatsappPhoneInvalid(customer?.phone)) { appAlert(WHATSAPP_PHONE_ERROR); return { ok: false, message: WHATSAPP_PHONE_ERROR }; }
  const res = await exportInvoiceSheetPdf(inv, data);
  if (!res.ok || !res.verified || !res.path) return { ok: false, message: res.message || 'unverified report file' };
  const url = whatsappShareUrl(customer?.phone, `فاتورة ${inv.number} — ملف PDF مرفق: ${res.fileName || ''}`);
  const api = (window as any).electronAPI;
  if (api?.openExternal) await api.openExternal(url);
  else window.open(url, '_blank');
  appAlert(whatsappAttachMessage(res.fileName || `فاتورة-${inv.number}.pdf`, res.path));
  return { ok: true };
}
