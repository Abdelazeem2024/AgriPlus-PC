/**
 * محرك طباعة/تصدير التقارير — Agri Plus
 * تصميم احترافي موحّد لكل التقارير وكشوف الحساب: خط عربي مضمّن (Base64) حتى
 * يظهر بشكل صحيح دائماً بغض النظر عن الخطوط المثبتة على جهاز العميل،
 * ترويسة بشعار الشركة واسمها وهاتفها وعنوانها، جدول أنيق، وتذييل احترافي.
 */
import { isReadableLogoImage } from './logoImage';
export { logoStatus } from './logoImage';
import arabicFontUrl from '../assets/fonts/NotoNaskhArabic-Regular.ttf';
import { appAlert } from './dialogs';
import { requireFlushedBefore } from './flushGate';
import { formatMoney } from './utils';
import { whatsappShareUrl, whatsappAttachMessage, whatsappPhoneInvalid, WHATSAPP_PHONE_ERROR } from './whatsappShare';

export function rtl(text: string | number | null | undefined): string {
  if (text == null) return '';
  return String(text);
}

export interface PrintReportOptions {
  title: string;
  companyName?: string;
  companyPhone?: string;
  companyAddress?: string;
  companyLogo?: string; // Data URL (base64) للشعار
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  footerNote?: string;
  /**
   * سطور نطاق/استثناءات (الفترة، السطور والطبقات المجهولة التكلفة) — تُطبع في بلوك
   * فوق الجدول لا كصفوف داخل عمود «القيمة»، لأنها ليست بنوداً لها مبلغ.
   */
  notes?: string[];
  /** أعمدة رقمية (يمين المحاذاة الرقمية تبقى كما هي، لكن تُستخدم لتمييز عمود الإجمالي بصرياً) */
  totalsRowIndex?: number; // إن أردت تمييز صف معيّن (مثل الإجمالي) بخط عريض وخلفية مختلفة
  /** P1: سطر تعريف يكرر في thead كل صفحة (رقم فاتورة/عميل/تقرير+فترة). الافتراضي العنوان+العنوان الفرعي. */
  identityLine?: string;
  /** P2: أول صف إجماليات — الصفوف من هنا في tbody منفصل break-inside:avoid (مش tfoot اللي بيكرر كل صفحة). */
  totalsStartIndex?: number;
  /** عملة المحل لبطاقة الرصيد — الافتراضي عملة المحل الحالية من utils. */
  currency?: string;
  /** بطاقة ملخص مديونية/رصيد مميزة تُعرض أسفل الجدول — لكشوف الحساب */
  /**
   * ١٧ ديسمبر (مراجعة بكسلات، ملاحظة المالك): ورقة الأصناف ٩ أعمدة على عرض A4 طولي بتقصّ
   * العمود الأخير من حافة الورقة. `landscape` بيخلّي الورقة أفقية للتقارير العريضة،
   * والافتراضي طولي زي ما هو.
   */
  landscape?: boolean;
  /**
   * ١٧ ديسمبر (ملاحظة المالك): عرض الأعمدة بالنسب (نفس عدد `headers`). بدونه الجدول بيقسم
   * بالتساوي فاسم الصنف الطويل بيتكسر على سطرين. أي مجموع مش ١ بيتظبط على مجموع النسب.
   */
  colWidths?: number[];
  /** تكبير عمود البيان/الصنف — للورق اللي أول عموده اسم طويل (ورقة الأصناف). مش لكل الورق:
   *  تفعيله على كشف الحساب كان بيغيّر تخطيط الصفوف على الورق (مقاس ١٧ ديسمبر). */
  firstColumnEmphasis?: boolean;

  balanceSummary?: {
    label: string;          // مثال: "إجمالي المديونية على العميل"
    totalDebit: number;     // إجمالي ما أخذه/اشتراه (فواتير أو توريدات)
    totalCredit: number;    // إجمالي ما دفعه/حصّلناه منه
    totalReturns?: number;  // إجمالي المرتجعات إن وُجدت
    totalRefunds?: number;  // إجمالي المبالغ المستردة نقداً للعميل إن وُجدت
    /** PC-050: كاش فضل مع العميل بعد إلغاء مرتجع — كان بيغيب من إجماليات الملخص خالص. */
    cashKept?: number;
    /** تسويات العميل: خصم من المديونية بلا كاش — بند مستقل في الملخص، لا داخل التحصيلات. */
    totalSettlements?: number;
    remaining: number | string; // الرصيد المتبقي — أو «غير معروف» لما فيه مستند مجهول
    debitLabel?: string;    // تسمية مخصّصة لعمود "أخذ" (افتراضي: أخذ بضاعة)
    creditLabel?: string;   // تسمية مخصّصة لعمود "دفع/حصّلنا"
    /** tip31: حكم النطاق — «مش محسوم — فيه N مستند قيمته غير معروفة، والرقم ده للمعروف بس».
     *  الورق بيمشي عليه زي الشاشة؛ الحكم اللي على الشاشة بس مش حكم. */
    scopeNote?: string;
    /** tip31: تسمية خانة المتبقي. «الحالي» بتوعد بحسوم، فلما فيه مستند مجهول بتبقى «المتبقي المعروف». */
    remainingLabel?: string;
  };
}

// ── تضمين الخط العربي كـ Base64 مرة واحدة وتخزينه مؤقتاً ──
let cachedFontBase64: string | null | undefined;
/** 42(ب): سبب فشل تحميل الخط — بيتقال على الشاشة، مايتسكتش عنه. */
let fontFailureReason = '';
/** 42(ب): حالة الخط في آخر ورقة اتبنت — القراءة من هنا، مش من نص المصدر. */
let lastFontStatus: ReportFontStatus = { ok: true, reason: '' };
export interface ReportFontStatus { ok: boolean; reason: string }
export function getLastReportFontStatus(): ReportFontStatus { return lastFontStatus; }

async function getArabicFontBase64(): Promise<string | null> {
  if (cachedFontBase64 !== undefined) return cachedFontBase64;
  try {
    const res = await fetch(arabicFontUrl);
    if (!res || (res as any).ok === false) throw new Error('ملف الخط مش موجود في الحزمة');
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    cachedFontBase64 = btoa(binary);
    fontFailureReason = '';
  } catch (e: any) {
    // 42(ب): كان بيمسك الفشل ويرجّع null بصمت، والورق بيطلع بخط بديل بلا كلمة.
    cachedFontBase64 = null;
    fontFailureReason = (e && e.message ? String(e.message) : 'فشل تحميل الخط') || 'فشل تحميل الخط';
  }
  return cachedFontBase64;
}

/** 42(ب): كلمة واحدة على الشاشة قبل أي ورق بخط بديل. */
function warnIfFontMissing(): void {
  if (lastFontStatus.ok) return;
  appAlert(`الخط العربي مش مضمَّن في التقرير (${lastFontStatus.reason}) — الورق هيطلع بخط بديل، وشكله ممكن يختلف على جهاز تاني.`);
}

/**
 * رقم مفرود بمسافات (تليفون، رقم ضريبي، سجل تجاري) لازم يتعزل LTR.
 * من غير العزل، «0100 000 0000» بتتطبع «0000 000 0100» على الورق العربي —
 * رقم غلط على كل فاتورة، والعميل بيتصل بحد تاني.
 */
function ltrNumber(s: string) {
  return `<span dir="ltr" style="unicode-bidi:isolate;display:inline-block">${escapeHtml(s)}</span>`;
}

/** أيقونة صغيرة مرسومة، مش حرف في خط: الحروف الرمزية (📞 📍) بتطلع مربع فاضي على الورق */
const iconPhone = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="vertical-align:-1px;margin-inline-end:3px"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>';
const iconPin = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="vertical-align:-1px;margin-inline-end:3px"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>';

/**
 * tip30-شعار: الشعار بيتحط في نافذة الطباعة كـHTML. القيمة دي بتيجي من الإعدادات (وممكن من
 * استيراد نسخة احتياطية)، فأي وسوم أو محاولة كسر خاصية فيها كانت بتتنفّذ في نافذة الطباعة.
 * tip30-شعار-ب: و**خانة الشعار بتعرض صورة أو مفيش** — أي قيمة مش صورة معروفة النوع ما تتطبعش
 * خالص (لا صورة ولا نص)، لأن النص اللي كان بيتعرض كان بيطلع في هيدر الورق مكان الشعار.
 * القيمة بتتهرّب في كل الحالات، حتى الصورة المسموحة.
 */
function logoMarkup(raw: string): string {
  const s = String(raw || '');
  if (!isReadableLogoImage(s)) return '';
  return `<img class="logo" src="${escapeHtml(s)}" alt="logo" />`;
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** يحاول تمييز القيم الرقمية (مبالغ) لعرضها بخط أرقام واضح LTR داخل خلية RTL */
function isNumericCell(v: string | number): boolean {
  if (typeof v === 'number') return true;
  const s = v.trim();
  if (!s) return false;
  return /^-?[\d,]+(\.\d+)?\s*(ج\.م|ر\.س|د\.إ|\$)?$/.test(s);
}

/** يبني نص HTML الكامل للتقرير — يُستخدم من الطباعة المباشرة ومن التصدير لملف PDF معاً */
/** منشئ واحد لختم الوقت — AGP-043: ممنوع إنشاء `Intl` جوّه دالة (تكلفة على كل ورقة). */
const STAMP_FORMATTER = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true
});

export async function buildReportHtml(opts: PrintReportOptions, includeAutoPrintScript: boolean): Promise<string> {
  const company = opts.companyName || '';
  const phone = opts.companyPhone || '';
  const address = opts.companyAddress || '';
  const logo = opts.companyLogo || '';
  const subtitle = opts.subtitle || '';
  const notes = (opts.notes || []).filter((n) => String(n ?? '').trim() !== '');
  // بلوك النطاق/الاستثناءات فوق الجدول. لما مفيش سطور بيطلع فاضي تماماً، فالأوراق
  // اللي مش بتمرر notes بتفضل بنفس البايتات بالظبط.
  const notesHtml = notes.length
    ? `    <div class="report-notes" style="margin:10px 0 6px;padding:8px 12px;border-right:3px solid var(--brand);background:var(--zebra);border-radius:6px;font-size:11px;color:var(--muted)">${notes
        .map((n, i) => `<p style="margin:${i ? '3px 0 0' : '0'}">${escapeHtml(n)}</p>`)
        .join('')}</div>\n\n`
    : '';
  // ختم الوقت على الورق: نفس شكل التاريخ المعتمد، بأرقام لاتينية
  // ساعة الورق: تتكوّن من أجزاء صريحة (رقم/نص) بدل سلسلة واحدة، وتتلفّ في عزل LTR عند الطبع،
  // عشان ترتيب الساعة والدقيقة ما يتقلبش في سياق عربي (كان بيطلع «٤٩:٠٤» بدل «٠٤:٤٩»).
  const stampParts = STAMP_FORMATTER.formatToParts(new Date());
  const stampOf = (t: string) => (stampParts.find((x) => x.type === t) || {}).value || '';
  const generatedAt = stampOf('day') + ' ' + stampOf('month') + ' ' + stampOf('year')
    + ' — الساعة ' + stampOf('hour') + ':' + stampOf('minute') + ' ' + stampOf('dayPeriod');

  const fontBase64 = await getArabicFontBase64();
  lastFontStatus = fontBase64 ? { ok: true, reason: '' } : { ok: false, reason: fontFailureReason || 'ملف الخط مش موجود في الحزمة' };
  const fontFace = fontBase64
    ? `@font-face {
        font-family: 'ArabicReport';
        src: url(data:font/truetype;charset=utf-8;base64,${fontBase64}) format('truetype');
        font-weight: normal;
        font-style: normal;
        font-display: block;
      }`
    : '';

  const thead = opts.headers.map(h => `<th>${escapeHtml(String(h))}</th>`).join('');
  // P1: سطر التعريف داخل thead نفسه، فبيتكرر مع رأس الأعمدة في كل صفحة مطبوعة —
  // صفحة تانية من كشف/فاتورة بلا رقم ولا عميل ورقة مجهولة.
  const identity = String(opts.identityLine || [opts.title, subtitle].filter(Boolean).join(' — ')).trim();
  const identityRow = identity
    ? `<tr class="identity-row"><th colspan="${Math.max(1, opts.headers.length)}">${escapeHtml(identity)}</th></tr>`
    : '';
  const rowHtml = (r: (string | number)[], ri: number) => {
    const isTotals = opts.totalsRowIndex != null && ri === opts.totalsRowIndex;
    const cells = r.map(c => {
      const val = c ?? '';
      const numCls = isNumericCell(val) ? ' class="num"' : '';
      return `<td${numCls}>${escapeHtml(String(val))}</td>`;
    }).join('');
    return `<tr${isTotals ? ' class="totals"' : ''}>${cells}</tr>`;
  };
  const totalsStart = opts.totalsStartIndex != null && opts.totalsStartIndex > 0 && opts.totalsStartIndex < opts.rows.length
    ? opts.totalsStartIndex : null;
  const tbody = opts.rows.length
    ? (totalsStart == null
        ? `<tbody>${opts.rows.map(rowHtml).join('')}</tbody>`
        // P2: الإجماليات في tbody منفصل ممنوع ينقسم على صفحتين — مش tfoot (بيتكرر كل صفحة).
        : `<tbody>${opts.rows.slice(0, totalsStart).map(rowHtml).join('')}</tbody>`
          + `<tbody class="totals-body">${opts.rows.slice(totalsStart).map((r, i) => rowHtml(r, totalsStart + i)).join('')}</tbody>`)
    : `<tbody><tr><td colspan="${Math.max(1, opts.headers.length)}" class="empty">لا توجد بيانات لعرضها</td></tr></tbody>`;

  const bs = opts.balanceSummary;
  const colgroupHtml = Array.isArray(opts.colWidths) && opts.colWidths.length === (opts.headers || []).length
    ? (() => { const sum = opts.colWidths.reduce((a, b2) => a + Number(b2 || 0), 0) || 1; return '<colgroup>' + opts.colWidths.map((w) => `<col style="width:${(Number(w) / sum * 100).toFixed(2)}%">`).join('') + '</colgroup>'; })()
    : '';
  const balanceSummaryHtml = bs ? `
    <div class="balance-card">
      <div class="balance-title">${escapeHtml(bs.label)}</div>
      <div class="balance-grid">
        <div class="balance-item">
          <span class="balance-item-label">${escapeHtml(bs.debitLabel || 'إجمالي ما أخذ')}</span>
          <span class="balance-item-value debit">${escapeHtml(formatMoney(bs.totalDebit, opts.currency))}</span>
        </div>
        <div class="balance-item">
          <span class="balance-item-label">${escapeHtml(bs.creditLabel || 'إجمالي ما دفع')}</span>
          <span class="balance-item-value credit">${escapeHtml(formatMoney(bs.totalCredit, opts.currency))}</span>
        </div>
        ${bs.totalReturns ? `
        <div class="balance-item">
          <span class="balance-item-label">إجمالي المرتجعات</span>
          <span class="balance-item-value returns">${escapeHtml(formatMoney(bs.totalReturns, opts.currency))}</span>
        </div>` : ''}
        ${bs.totalRefunds ? `
        <div class="balance-item">
          <span class="balance-item-label">مسترد نقداً للعميل</span>
          <span class="balance-item-value refund">${escapeHtml(formatMoney(bs.totalRefunds, opts.currency))}</span>
        </div>` : ''}
        ${bs.totalSettlements ? `
        <div class="balance-item">
          <span class="balance-item-label">تسويات العميل (خصم من المديونية)</span>
          <span class="balance-item-value credit">${escapeHtml(formatMoney(bs.totalSettlements, opts.currency))}</span>
        </div>` : ''}
        ${bs.cashKept ? `
        <div class="balance-item">
          <span class="balance-item-label">كاش محتجز لم يُرَد (من مرتجع ملغي)</span>
          <span class="balance-item-value">${escapeHtml(formatMoney(bs.cashKept, opts.currency))}</span>
        </div>` : ''}
        <div class="balance-item remaining">
          <span class="balance-item-label">${escapeHtml(bs.remainingLabel || 'المتبقي (الرصيد الحالي)')}</span>
          <span class="balance-item-value">${escapeHtml(typeof bs.remaining === 'number' ? formatMoney(bs.remaining, opts.currency) : String(bs.remaining))}</span>
        </div>
      </div>
      ${bs.scopeNote ? `<div class="balance-scope-note">${escapeHtml(bs.scopeNote)}</div>` : ''}
    </div>` : '';

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<!-- 31: ورق التقرير بيتفتح في نافذة مخفية؛ السياسة دي بتقفل أي مصدر خارجي جواه. -->
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<title>${escapeHtml(opts.title)} — Agri Plus</title>
<style>
  ${fontFace}
  :root {
    --brand: #059669;
    --brand-dark: #047857;
    --ink: #0f172a;
    --muted: #64748b;
    --line: #e2e8f0;
    --zebra: #f8fafc;
  }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: 'ArabicReport', 'Segoe UI', Tahoma, Arial, sans-serif;
    direction: rtl;
    color: var(--ink);
    background: #ffffff;
    padding: 22px 26px 30px;
    font-size: 13px;
    line-height: 1.6;
    position: relative;
  }

  .sheet { position: relative; z-index: 1; }

  /* علامة مائية خفيفة جداً باسم الشركة — محصورة داخل منطقة الجدول فقط
     حتى لا تتداخل مع رأس/تذييل الصفحة، ولمسة احترافية بدون التأثير على وضوح القراءة */
  .watermark {
    /* P3 (قرار مالك منفذ): fixed ممركزة — بتتكرر كاملة في وسط كل صفحة مطبوعة
       بدل absolute على طول المستند اللي كانت بتتجزأ فوق الجدول. */
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    right: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    z-index: 0;
    /* الدوران على النص نفسه مش على الصندوق: صندوق مايل بيكبر حدود الصفحة،
       والورق بيقصّ حرفه الشمال (كان الشعار والتاريخ بيتقصّوا في A4) */
  }
  .watermark > span {
    display: inline-block;
    transform: rotate(-24deg);
    opacity: 0.028;
    font-size: 42px;
    font-weight: 700;
    color: var(--brand-dark);
    white-space: nowrap;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    border-bottom: 3px solid var(--brand);
    padding-bottom: 14px;
    margin-bottom: 6px;
  }
  .header .id-block { display: flex; align-items: center; gap: 12px; }
  .header img.logo {
    width: 56px; height: 56px; object-fit: contain;
    border-radius: 12px; background: #f1f5f9; padding: 4px;
  }
  .header .company-name { font-size: 19px; font-weight: 700; color: var(--ink); margin: 0; }
  .header .company-meta { font-size: 11.5px; color: var(--muted); margin-top: 3px; display: flex; gap: 10px; flex-wrap: wrap; }
  .header .company-meta span { display: inline-flex; align-items: center; gap: 4px; }
  .header .brand-badge {
    font-size: 10.5px; font-weight: 700; color: #fff;
    background: linear-gradient(135deg, var(--brand), var(--brand-dark));
    padding: 5px 12px; border-radius: 999px; white-space: nowrap;
  }

  .title-band {
    background: linear-gradient(135deg, var(--brand), var(--brand-dark));
    color: #fff;
    border-radius: 14px;
    padding: 14px 20px;
    margin: 16px 0 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
  .title-band h1 { margin: 0; font-size: 17px; font-weight: 700; }
  .title-band .subtitle { font-size: 12px; opacity: 0.92; }

  /* الجدول بيتقسم على عرض الحاوية: بلا كده الجدول الأعرض من الصفحة بيسحب خلاياه بره الورق
     (كانت خلية «التاريخ» في كشف المندوب بتطلع على x=873 في صفحة 900) */
  table { table-layout: fixed; max-width: 100%; width: 100%; border-collapse: collapse; margin-top: 4px; }
  /* 17 ديسمبر: عرض الأعمدة بالنسب — بدونه الجدول بيقسم بالتساوي فاسم الصنف بيتكسر.
     (أرقام لاتينية في تعليق الـCSS: تعليق الورق بيتحسب على الورق نفسه، والأرقام الهندية
     جوّه الورق بتوقع حارس tip30 «مفيش عربي-هندي في الـHTML».) */
  ${opts.firstColumnEmphasis ? 'thead th:first-child, tbody td:first-child { font-size: 13.5px; font-weight: 600; line-height: 1.5; }' : ''}
  ${Array.isArray(opts.colWidths) && opts.colWidths.length === (opts.headers || []).length ? (() => { const sum = opts.colWidths.reduce((a, b2) => a + Number(b2 || 0), 0) || 1; return opts.colWidths.map((w, i) => `th:nth-child(${i + 1}), td:nth-child(${i + 1}) { width: ${(Number(w) / sum * 100).toFixed(2)}%; }`).join('\n  '); })() : ''}
  th, td { overflow-wrap: anywhere; word-break: break-word; }
  thead th {
    background: var(--brand);
    color: #fff;
    font-weight: 700;
    font-size: 12.5px;
    padding: 10px 12px;
    text-align: right;
    border: 1px solid var(--brand-dark);
    white-space: nowrap;
  }
  tbody td {
    border: 1px solid var(--line);
    padding: 9px 12px;
    text-align: right;
    font-size: 12.5px;
    vertical-align: top;
  }
  tbody td.num { font-variant-numeric: tabular-nums; }
  tbody tr:nth-child(even) { background: var(--zebra); }
  tbody tr:hover { background: #f0fdf4; }
  thead tr.identity-row th { background: var(--brand-dark); font-size: 11.5px; padding: 6px 12px; white-space: normal; }
  tbody.totals-body { break-inside: avoid; page-break-inside: avoid; }
  .balance-card { break-inside: avoid; page-break-inside: avoid; }
  tbody tr.totals { background: #ecfdf5 !important; font-weight: 700; }
  tbody tr.totals td { border-top: 2px solid var(--brand); }
  td.empty { text-align: center; padding: 28px; color: var(--muted); }

  /* بطاقة ملخص الرصيد/المديونية — إبراز واضح واحترافي أسفل الجدول */
  .balance-card {
    margin-top: 22px;
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid var(--line);
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.06);
  }
  .balance-title {
    background: linear-gradient(135deg, var(--brand), var(--brand-dark));
    color: #fff;
    font-weight: 700;
    font-size: 13.5px;
    padding: 10px 18px;
  }
  .balance-grid {
    display: flex;
    flex-wrap: wrap;
  }
  .balance-item {
    flex: 1 1 0;
    min-width: 120px;
    padding: 14px 16px;
    text-align: center;
    border-left: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .balance-item:last-child { border-left: none; }
  .balance-item-label { font-size: 10.5px; color: var(--muted); font-weight: 600; }
  .balance-item-value { font-size: 16px; font-weight: 800; font-variant-numeric: tabular-nums; }
  .balance-item-value.debit { color: #dc2626; }
  .balance-item-value.credit { color: #059669; }
  .balance-item-value.returns { color: #d97706; }
  .balance-item-value.refund { color: #7c3aed; }
  .balance-scope-note { margin-top: 8px; padding: 6px 10px; border-radius: 8px; background: #fffbeb; border: 1px solid #fcd34d; color: #92400e; font-size: 11px; line-height: 1.6; }
  .balance-item.remaining { background: #ecfdf5; }
  .balance-item.remaining .balance-item-value { color: var(--brand-dark); font-size: 19px; }

  .footer {
    margin-top: 22px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
    font-size: 10.5px;
    color: var(--muted);
    text-align: center;
  }
  .footer div + div { margin-top: 4px; }
  .footer .brand { font-weight: 700; color: var(--brand-dark); }

  @page { size: A4 ${opts.landscape ? 'landscape' : 'portrait'}; margin: 12mm; }
  /* مسار التصدير (printToPDF بهوامش صفر): الهامش في الـbody نفسه،
     فالورق ما يقصّش حرف مهما كانت بارامترات الصفحة. طباعة المتصفح بتاخد @page فوق. */
  body.export-sheet { padding: 10mm 10mm 12mm; }
  @media print {
    html, body { padding: 0; max-width: 100%; overflow-x: hidden; overflow-wrap: anywhere; }
    .header { flex-wrap: wrap; gap: 8px; }
    .header .brand-badge, .header .company-meta { max-width: 100%; }
    .title-band { flex-wrap: wrap; }
    table { table-layout: fixed; width: 100%; }
    th, td { overflow-wrap: anywhere; word-break: break-word; }
    .no-print { display: none; }
    .title-band, thead th, tbody tr.totals, .balance-title, .balance-item.remaining { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
  }
</style>
</head>
<body${includeAutoPrintScript ? '' : ' class="export-sheet"'}>
  <div class="sheet">
    <div class="watermark"><span>${escapeHtml(company || 'Agri Plus')}</span></div>
    <div class="header">
      <div class="id-block">
        ${logoMarkup(logo)}
        <div>
          ${company ? `<p class="company-name">${escapeHtml(company)}</p>` : ''}
          <div class="company-meta">
            ${phone ? `<span>${iconPhone}${ltrNumber(phone)}</span>` : ''}
            ${address ? `<span>${iconPin}${ltrNumber(address)}</span>` : ''}
          </div>
        </div>
      </div>
      <span class="brand-badge"><bdi>Agri Plus</bdi></span>
    </div>

    <div class="title-band">
      <h1>${escapeHtml(opts.title)}</h1>
      <span class="subtitle">${escapeHtml(subtitle || generatedAt)}</span>
    </div>

${notesHtml}    <table>
      ${colgroupHtml}
      <thead>${identityRow}<tr>${thead}</tr></thead>
      ${tbody}
    </table>

    ${balanceSummaryHtml}

    <div class="footer">
      ${opts.footerNote === '' ? '' : `<div><span dir="ltr" style="unicode-bidi:isolate">${escapeHtml(opts.footerNote || `تم إنشاء هذا التقرير في ${generatedAt}`)}</span></div>`}
      <div class="brand"><bdi>Agri Plus</bdi> — نظام محاسبة المبيدات الزراعية</div>
    </div>
  </div>
  ${includeAutoPrintScript ? `<script>
    window.onload = function () {
      setTimeout(function () { window.print(); }, 300);
    };
    window.onafterprint = function () { window.close(); };
  </script>` : ''}
</body>
</html>`;
}

/**
 * طباعة تقرير عربي احترافي.
 * tip30-طباعة: كانت بتفتح `window.open('')` وتكتب فيها الورق. في النسخة المغلّفة
 * `setWindowOpenHandler` بيرفض كل نافذة، فزرار الطباعة كان يقول للمالك «اسمح بالنوافذ
 * المنبثقة» ومش يطبع. وسماح `about:blank` مش حل: النافذة بتاخد أصل الصفحة الأم، فسكربت جوه
 * HTML التقرير بيوصل لـ`window.opener.document`.
 * الحل: الورق بيروح للعملية الرئيسية عبر IPC، وبيتطبع في نافذة مخفية بـ`javascript:false`.
 */
export async function printRtlReport(opts: PrintReportOptions): Promise<void> {
  const html = await buildReportHtml(opts, true);
  warnIfFontMissing();
  const api = (window as any).electronAPI;
  if (!api?.printHtmlReport) {
    // البرنامج بيتشحن كـElectron. من غير القناة دي مفيش طباعة — والرسالة تقول كده،
    // مش تقول للمالك «اسمح بالنوافذ المنبثقة» (مفيش نافذة أصلاً).
    appAlert('الطباعة غير متاحة في هذا التشغيل — أعد تشغيل البرنامج.');
    return;
  }
  const res = await api.printHtmlReport(html, { orientation: opts.landscape ? 'landscape' : 'portrait' });
  if (res && res.success === false && res.message) appAlert(res.message);
  else if (res && res.success === true) appAlert(`✓ نجحت الطباعة: ${opts.title}`);
}

/**
 * تصدير التقرير كملف PDF حقيقي على القرص، مع مربع حوار "اختر مكان الحفظ" الأصلي
 * لنظام التشغيل — عبر Electron (webContents.printToPDF)، منفصل تماماً عن زر الطباعة.
 */
/**
 * ص15: اسم ملف التقرير اللي الموظف بيشوفه في حوار الحفظ هو اللي بيطلع على القرص.
 *
 * كان `suggestedFileName` بيوصل للحوار زي ما هو، فعميل اسمه «أحمد/محمد» بيبعت
 * «كشف-حساب-أحمد/محمد.pdf» — والشرطة المائلة في ويندوز بتقسم المسار، فالمعاينة في الحوار
 * مش اللي بيتكتب. التنضيف هنا بيغطي كل نداء، والنسخة اللي في `main.cjs` بتغطي أي مصدر تاني.
 *
 * القواعد: ممنوعات ويندوز `\ / : * ? " < > |` بتبقى «-»، حروف التحكم بتتشال، المسافات
 * المتكررة بتتلم، النقط والمسافات في آخر الاسم بتتشال، أسماء الأجهزة المحجوزة
 * (CON, PRN, AUX, NUL, COM1-9, LPT1-9) بتتسبق بـ«_»، والطول الكلي ٨٠ حرفاً بحد أقصى.
 */
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
export const REPORT_FILE_NAME_MAX = 80;
export function sanitizeReportFileName(raw: string | undefined | null, fallback = 'تقرير'): string {
  let base = String(raw ?? '');
  base = base.replace(/[\u0000-\u001f\u007f]/g, '');
  base = base.replace(/[\\/:*?"<>|]/g, '-');
  base = base.replace(/\s+/g, ' ').replace(/-{2,}/g, '-').trim();
  base = base.replace(/[.\s]+$/g, '');
  if (/\.pdf$/i.test(base)) base = base.slice(0, -4).replace(/[.\s]+$/g, '');
  if (WINDOWS_RESERVED_NAMES.test(base)) base = '_' + base;
  if (!base) base = fallback;
  if (Array.from(base).length + 4 > REPORT_FILE_NAME_MAX) {
    base = Array.from(base).slice(0, REPORT_FILE_NAME_MAX - 4).join('').replace(/[.\s]+$/g, '');
  }
  if (!base) base = fallback;
  return base + '.pdf';
}

export async function exportReportPdf(opts: PrintReportOptions, suggestedFileName?: string): Promise<{ success: boolean; canceled?: boolean; path?: string; message?: string; verified?: boolean; fileSize?: number }> {
  // باب تصدير: لا ✓ على تقرير وطابور الحفظ لم يفرغ/المزامنة فشلت.
  const gate = await requireFlushedBefore('التصدير');
  if (!gate.ok) { appAlert(gate.message); return { success: false, message: gate.message }; }
  const html = await buildReportHtml(opts, false);
  warnIfFontMissing();
  const api = (window as any).electronAPI;
  if (!api?.exportHtmlToPdf) {
    // بديل احتياطي خارج Electron: افتح نافذة طباعة عادية يختار منها المستخدم "حفظ كـ PDF"
    await printRtlReport(opts);
    return { success: true, message: 'تم فتح نافذة الطباعة — اختر "حفظ كـ PDF" من خيارات الطابعة' };
  }
  // ص15: الشاشة والقرص بنفس الاسم — التنضيف هنا على المقترح وعلى البديل المشتق من العنوان.
  const fileName = sanitizeReportFileName(suggestedFileName || opts.title || 'تقرير');
  const res = await api.exportHtmlToPdf(html, fileName, { orientation: opts.landscape ? 'landscape' : 'portrait' });
  // متوسط ٢٢: ✓ فقط بعد كتابة الملف وإعادة قراءته والتحقق منه في العملية
  // الرئيسية (verified) — لا عند الضغط ولا عند الفشل/الإلغاء.
  if (res?.success && res?.verified) {
    appAlert(`✓ نجح التصدير: ${fileName}\nالمسار: ${res.path || ''}\nالحجم: ${res.fileSize || 0} بايت`);
  } else if (res && !res.success && !res.canceled) {
    appAlert('لم ينجح التصدير: ' + (res.message || res.error || 'سبب غير معروف'));
  }
  return res;
}

/**
 * متوسط ٢٠: واتساب تقرير/كشف — PDF مسمّى يُحفظ ويُتحقق منه أولًا، ثم يُفتح
 * واتساب (برقم العميل/المندوب إن وُجد) بنص يسمّي الملف ليُرفق يدويًا،
 * لأن wa.me لا يقبل إرفاق ملف تلقائيًا. لا فتح واتساب عند فشل/إلغاء الحفظ.
 */
export async function shareReportPdfWhatsapp(
  opts: PrintReportOptions,
  suggestedFileName?: string,
  phone?: string
): Promise<{ success: boolean; canceled?: boolean; path?: string }> {
  if (whatsappPhoneInvalid(phone)) { appAlert(WHATSAPP_PHONE_ERROR); return { success: false }; }
  const fileName = sanitizeReportFileName(suggestedFileName || opts.title || 'تقرير');
  const res = await exportReportPdf(opts, fileName);
  // متوسط ٢٢: واتساب لا يُفتح إلا على ملف PDF محفوظ ومتحقق بنيويًا على
  // القرص (verified + مسار) — نجاح حوار طباعة/تنزيل لا يكفي للإرفاق.
  if (!res?.success || !res?.verified || !res?.path) {
    if (res?.success) appAlert('لم يُفتح واتساب: ملف الـPDF لم يتحقق منه على القرص بعد — صدّره أولًا ثم شاركه.');
    return { success: false, canceled: res?.canceled };
  }
  const text = `${opts.title} — ملف PDF مرفق: ${fileName}`;
  const url = whatsappShareUrl(phone, text);
  const api = (window as any).electronAPI;
  if (api?.openExternal) await api.openExternal(url);
  else window.open(url, '_blank');
  appAlert(whatsappAttachMessage(fileName, res.path));
  return res;
}


// AGP-050 (مقاس ١٥ ديسمبر): اتشال من هنا مسار jsPDF القديم (`createArabicPdf` · `addPdfHeader` ·
// `addPdfTable`) — دوال مصدّرة ومحدش بينادي عليها في `src/`، ووجودها كان بيخلّي `jspdf ^2.5.2`
// و`jspdf-autotable ^3.8.4` يدخلوا حزمة البرنامج (١٣ أثر `jsPDF` في `dist/assets/index-*.js`)
// وهما مش مستخدمين في أي تقرير: التقارير كلها بتتبني HTML وتتطبع من محرك كروم.

export interface ExportPdfOptions {
  title: string;
  companyName?: string;
  companyPhone?: string;
  companyAddress?: string;
  companyLogo?: string;
  subtitle?: string;
  head: string[];
  body: (string | number)[][];
  filename?: string;
  orientation?: 'portrait' | 'landscape';
  ltrColumns?: number[];
  colWidths?: number[];
  firstColumnEmphasis?: boolean;
  identityLine?: string;
  totalsStartIndex?: number;
  totalsRowIndex?: number;
  currency?: string;
  notes?: string[];
}

/**
 * زر مكتوب عليه «PDF» لازم يعمل **ملف**.
 *
 * ١١ ديسمبر (القارئ D): `exportMovementsPdf` (وكله زراير PDF في التقارير) كان بيعدّي على
 * `printRtlReport` ⇒ `webContents.print({silent:false})` ⇒ **حوار طابعة**، ومفيش `pageSize`
 * خالص. يعني الزر بيوعد بحاجة وبيسلّم حاجة تانية، ومقاس الورق بيبقى افتراضي الطابعة.
 *
 * المسار الصح موجود أصلاً: `exportReportPdf` بيبني نفس الـHTML وبيبعت `exportHtmlToPdf`
 * (اللي بقى بياخد المقاس بالبوصة). البديل الاحتياطي بره إلكترون يفضل حوار الطباعة.
 */
export async function exportPdf(opts: ExportPdfOptions) {
  return exportReportPdf({
    title: opts.title,
    companyName: opts.companyName,
    companyPhone: opts.companyPhone,
    companyAddress: opts.companyAddress,
    companyLogo: opts.companyLogo,
    subtitle: opts.subtitle,
    headers: opts.head,
    rows: opts.body,
    landscape: opts.orientation === 'landscape',
    colWidths: opts.colWidths,
    firstColumnEmphasis: opts.firstColumnEmphasis,
    identityLine: opts.identityLine,
    totalsStartIndex: opts.totalsStartIndex,
    totalsRowIndex: opts.totalsRowIndex,
    currency: opts.currency,
    notes: opts.notes,
    footerNote: undefined
  }, opts.filename);
}

export interface ExportArabicTablePdfOptions {
  title: string;
  headers: string[];
  rows: (string | number)[][];
  fileName?: string;
  companyName?: string;
  companyPhone?: string;
  companyAddress?: string;
  companyLogo?: string;
  subtitle?: string;
  notes?: string[];
  /** نص التذييل. سلسلة فارغة تعني «بلا سطر تذييل» — اسم الملف لا يُطبع على الورق */
  footerNote?: string;
  orientation?: 'portrait' | 'landscape';
  ltrColumns?: number[];
  colWidths?: number[];
  firstColumnEmphasis?: boolean;
  identityLine?: string;
  totalsStartIndex?: number;
  totalsRowIndex?: number;
  currency?: string;
}

export async function exportArabicTablePdf(opts: ExportArabicTablePdfOptions) {
  // P6: خيارات الأعمدة/الاتجاه كانت موجودة في المحرك ومش موصولة من هنا، والزر
  // المكتوب PDF كان بيفتح حوار طباعة. دلوقتي ملف PDF فعلي بنفس الخيارات.
  return exportReportPdf({
    title: opts.title,
    companyName: opts.companyName,
    companyPhone: opts.companyPhone,
    companyAddress: opts.companyAddress,
    companyLogo: opts.companyLogo,
    subtitle: opts.subtitle,
    headers: opts.headers,
    rows: opts.rows,
    landscape: opts.orientation === 'landscape',
    colWidths: opts.colWidths,
    firstColumnEmphasis: opts.firstColumnEmphasis,
    identityLine: opts.identityLine,
    totalsStartIndex: opts.totalsStartIndex,
    totalsRowIndex: opts.totalsRowIndex,
    currency: opts.currency,
    notes: opts.notes,
    // اسم الملف اسم تنزيل، مش محتوى ورقة: ما بيتطبعش على أي مستند بيطلع من المسار ده.
    footerNote: opts.footerNote
  }, opts.fileName);
}
