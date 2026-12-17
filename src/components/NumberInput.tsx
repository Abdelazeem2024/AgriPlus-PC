import { useEffect, useId, useRef, useState } from 'react';
import { readMoney, readRate } from '../lib/amounts';
import { setFieldIssue } from '../lib/fieldTexts';

/**
 * 39: خانة الفلوس كانت بتبلع العربي. `type="number"` بيرمي «٣» (فراغ) و«1٥0» بيقراه «10»،
 * و«150٫5» (الفاصلة العربية) بيطلع «1505». الحقل ده نصي، وبيحوّل العربي قبل أي قراءة.
 *
 * القاعدة: الأرقام العربية-الهندية (٠-٩) والفارسية (۰-۹) بتبقى لاتينية، والفاصلة العشرية العربية
 * «٫» بتبقى «.‎». **فاصل الآلاف بيتفضل مكانه** — مسحه قبل القراءة هو اللي كان بيخلّي «1,5» تبقى 15.
 */
export function normalizeInputDigits(raw: string): string {
  const map: Record<string, string> = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
    '٫': '.', '٬': '', ',': ''
  };
  return String(raw ?? '').split('').map((ch) => (ch in map ? map[ch] : ch)).join('');
}

/**
 * نص الخانة كما كتبه المستخدم، بتحويل الأرقام العربية بس.
 * الفاصلة «٬»/«,» بتفضل فاصلة — القارئ هو اللي يقرر معناها، مش الخانة.
 */
export function normalizeFieldText(raw: string): string {
  const map: Record<string, string> = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
    '٫': '.', '٬': ','
  };
  return String(raw ?? '').split('').map((ch) => (ch in map ? map[ch] : ch)).join('');
}

/**
 * قرار الخانة = قرار `readMoney`. مفيش قارئ رابع:
 * فاصلة آلاف صريحة ⇒ رقم · نقطة+٣ أرقام ⇒ غامضة تسأل · أكتر من قرشين ⇒ مرفوضة ·
 * غير مقروء ⇒ `value: null` (مش صفر).
 */
export function readFieldMoney(raw: string): { ok: boolean; value: number | null; ambiguous?: [number, number]; reason?: string } {
  const read = readMoney(normalizeFieldText(raw));
  if (read.ok) return { ok: true, value: read.value };
  return { ok: false, value: null, ambiguous: read.ambiguous, reason: read.reason };
}

/**
 * «(1500)»: عُرف السالب بالأقواس. الخانة ما بتدعمهوش (ومش هتخترع عُرف: `parseAmount` وحده بيقراه)،
 * فالمستخدم لازم يعرف إنه كتب حاجة **مش مدعومة** — مش إن البرنامج باظ.
 */
export function looksLikeParenthesisNegative(raw: string): boolean {
  return /^\(\s*[\d.,]+\s*\)$/.test(normalizeFieldText(raw).trim());
}

/** جملة تشرح نصاً غير مقروء بعينه — فاضية لو مفيش شرح خاص. */
export function fieldTextHint(raw: string): string {
  return looksLikeParenthesisNegative(raw)
    ? ' الأقواس للسالب مش مدعومة في الخانة دي، اكتب السالب بعلامة ناقص قبل الرقم.'
    : '';
}

/**
 * قرار الخانة في خانة **معدَّل** (سعر/تكلفة/كمية): نفس كشف الغموض، لكن أربع خانات عشرية.
 * التكلفة 1.0055 قيمة حقيقية في أول المدة، و`readMoney` بيرفضها (المال حتى قرشين).
 * نفس قانون المعدَّل بالحرف: «1,500» غامضة هنا كمان، مش 1500.
 */
export function readFieldRate(raw: string): { ok: boolean; value: number | null; ambiguous?: [number, number]; reason?: string } {
  const read = readRate(normalizeFieldText(raw));
  // `readRate` بترجّع `null` لما تفشل — الفرع ده لسه بيبص على `ok`، والفحص الصريح بيمنع
  // إن `null` يتسرّب كـ«صفر» في خانة معدَّل.
  if (read.ok && !read.ambiguous && read.value !== null) return { ok: true, value: read.value };
  return { ok: false, value: null, ambiguous: read.ambiguous, reason: read.reason };
}

/** نص الخانة ⇒ رقم. `null` يعني «مش رقم» — مش صفر. (بيستخدمه التيستات القديمة؛ قرار الحفظ بقى `readFieldMoney`.) */
export function parseNumberInputText(raw: string): number | null {
  const normalized = normalizeInputDigits(raw).trim();
  if (normalized === '' || normalized === '-' || normalized === '.') return null;
  if (!/^-?\d*\.?\d*$/.test(normalized)) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

// البند 43: منشئ واحد على مستوى الوحدة
const STORED_FMT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const fmtStored = (n: number) => STORED_FMT.format(n);

type Props = {
  value: number;
  /** 39: سطر «هيتخزن: …» تحت الخانة — اختياري، بيستخدمه حقل البيع بس. */
  showStored?: boolean;
  onChange: (n: number) => void;
  /** النص كما كتبه المستخدم — بيروح للجارد عشان يسأل عند الحفظ، بدل ما الخانة تخمّن. */
  onRawText?: (text: string) => void;
  placeholder?: string;
  /** اسم الخانة في رسالة المنع — لو مش موجود بنستخدم الـplaceholder. */
  fieldLabel?: string;
  min?: number;
  step?: number;
  className?: string;
  disabled?: boolean;
  /**
   * ٢ = مبلغ (حتى قرشين، `readMoney`) · ٤ = معدَّل/كمية (حتى أربع خانات، `readRate`).
   * الافتراضي ٢ — الخانات اللي مش بتقول حاجة ما بيتغيّرش سلوكها.
   */
  decimals?: 2 | 4;
  /**
   * نص مخزَّن قديم يتعرض كما هو في أول رسم. صنف قديم سعره مخزَّن نص («1,250») كان بيتعرض فاضي
   * لأن `Number('1,250')` = NaN ⇒ ٠ ⇒ خانة فاضية، فالمحل ما يشوفش سعره القديم قدامه.
   */
  initialText?: string;
  /** Enter وغيره — الخانات اللي بتضيف سطر بالكيبورد بتحتاجه */
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  /**
   * لما المستخدم يمسح الخانة. الخانات اللي الفراغ فيها معناه «مش معروف» (زي تكلفة أول المدة)
   * بتحتاج تعرف إنه مسح — بدل ما `readMoney('')` يبعت صفر ويبقى الفراغ صفراً بصامت.
   */
  onEmpty?: () => void;
};

/**
 * حقل رقمي يحفظ النص أثناء الكتابة ثم يحوّل لرقم — يمنع تجمد الإدخال في Electron
 */
export default function NumberInput({ value, onChange, onRawText, placeholder, fieldLabel, min, step, className, showStored, disabled, onEmpty, onKeyDown, decimals, initialText }: Props) {
  const [text, setText] = useState(initialText != null && initialText !== '' ? initialText : (value === 0 ? '' : String(value)));
  const fieldId = useId();
  const readText = decimals === 4 ? readFieldRate : readFieldMoney;
  // الخانة بتحكم على **اللي المحل كتبه**، مش على قيمة جاية من برّه. القيمة القديمة اللي تحت الحد
  // الأدنى (سطر قديم بكمية صفر) ما بتمنعش الحفظ من أول ما الشاشة تفتح — بس اللي بيتكتب بإيده بيتسمّى.
  const typedHere = useRef(false);

  // شبكة الأمان: نص غامض أو غير مقروء في أي صفحة = سبب منع للحفظ، والرسالة بتسمّي الخانة.
  useEffect(() => {
    const read = readText(text);
    if (read.value === null && text.trim() !== '') {
      setFieldIssue(fieldId, {
        label: fieldLabel || placeholder || 'خانة رقم',
        text,
        kind: looksLikeParenthesisNegative(text) ? 'parentheses' : (read.ambiguous ? 'ambiguous' : 'unreadable')
      });
    } else if (typedHere.current && min != null && read.value !== null && read.value < Number(min)) {
      // ٤٠: تحت الحد الأدنى = سبب مسمّى، مش رقم بيتغيّر في السكوت. المحل كتب «-5» وهو شايفها،
      // فلازم يشوف «-5» لآخر لحظة، والرسالة تقول له الحد الأدنى كام.
      setFieldIssue(fieldId, {
        label: fieldLabel || placeholder || 'خانة رقم',
        text,
        kind: 'below-min',
        min: Number(min)
      });
    } else {
      setFieldIssue(fieldId, null);
    }
    return () => setFieldIssue(fieldId, null);
  }, [text, fieldLabel, placeholder, fieldId, min]);

  useEffect(() => {
    const read = readText(text);
    if (read.value !== null && read.value === value) return;
    // نص غامض أو غير مقروء: بيفضل زي ما المستخدم كتبه لحد ما يصلّحه — ما بنمسحوش وما بنخمّنش.
    if (read.value === null && text.trim() !== '') return;
    if (document.activeElement?.getAttribute('data-num-input') === '1') return;
    setText(value === 0 ? '' : String(value));
  }, [value]);

  const field = (
    <input
      data-num-input="1"
      type="text"
      inputMode="decimal"
      disabled={disabled}
      onKeyDown={e => {
        // ٣٩: صاحب المحل بيزوّد الكمية بالسهم — `type="number"` كان بيعملها، ولازم تفضل.
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const read = readText(text);
          // نص غير مقروء أو غامض: السهم ما بيخمّنش. الصندوق بيفضل زي ما المحل كتبه، ومفيش رقم
          // ولا نص بيتبعت. قبل كده `read.value ?? 0` كانت بتقرا «1,500» صفر وتخليها «1»،
          // والتحذير المسجّل يتمسح — ضغطة سهم واحدة بتحوّل الغامض لرقم غلط.
          if (read.value === null && text.trim() !== '') return;
          // سهم تحت من خانة فاضية ما بيخترعش سالب: «-1» في الرصيد الافتتاحي معناها «له جنيه»،
          // ومحدش قالها. (الحد الأدنى مش الحل — السالب مشروع في الرصيد.)
          if (e.key === 'ArrowDown' && text.trim() === '') return;
          const base = read.value ?? 0;
          const delta = (e.key === 'ArrowUp' ? 1 : -1) * (step != null ? Number(step) || 1 : 1);
          let next = base + delta;
          if (min != null) next = Math.max(Number(min), next);
          const shown = String(Number(next.toFixed(4)));
          setText(shown);
          onRawText?.(shown);
          onChange(Number(shown));
          return;
        }
        onKeyDown?.(e);
      }}
      value={text}
      placeholder={placeholder}
      className={className || 'px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent text-sm outline-none focus:ring-2 focus:ring-secondary text-slate-900 dark:text-slate-100'}
      onChange={e => {
        // 39: بنطبّع العربي أولاً (والفواصل بتفضل مكانها)، وبعدها القارئ بيقرا.
        const typed = e.target.value;
        typedHere.current = true;
        const normalized = normalizeFieldText(typed);
        // ٣٩ (مراجعة صاحب المحل): الصندوق بيعرض اللي المحل حطه، والحكم على القارئ.
        // قبل كده كان الفلتر بيرفض النص كله قبل `setText`، فالصندوق يفضل زي ما هو بلا رسالة:
        // تلصق «1 500» في خانة فيها 12 ⇒ الصندوق يفضل 12 ⇒ يتحفظ 12 والمحل فاكر إنه حفظ 1500.
        setText(normalized);
        onRawText?.(typed);
        const read = readText(normalized);
        // الفراغ عند الخانات اللي بتفرّق بين «مش معروف» و«صفر»: بيتبلّغ لوحده وما بيتبعتش صفر.
        if (normalized.trim() === '' && onEmpty) {
          onEmpty();
          return;
        }
        if (read.value !== null) {
          onChange(read.value);
          // ٤٠: الرقم اللي تحت الحد الأدنى بيتسجّل **عند الكتابة** — قبل أي ضغطة على «حفظ»،
          // فالبوابة بتشوفه وهي بتسأل. (الـ`useEffect` بيسجّل نفسه كمان، لكن الحارس لازم يكون
          // على نفس السطر اللي بيوصل للمحل، مش على إعادة رسم.)
          if (min != null && read.value < Number(min)) {
            setFieldIssue(fieldId, {
              label: fieldLabel || placeholder || 'خانة رقم',
              text: normalized,
              kind: 'below-min',
              min: Number(min)
            });
          } else {
            setFieldIssue(fieldId, null);
          }
          return;
        }
        // غامض أو غير مقروء: ما بنكتبش رقم ولا صفر — النص بيفضل، والجارد بيسأل عند الحفظ.
      }}
      onBlur={() => {
        const read = readText(text);
        if (read.value === null) return; // النص الغامض بيفضل معروض للمستخدم
        if (text.trim() === '') {
          setText(value === 0 ? '' : String(value));
          return;
        }
        // ٤٠: كان `Math.max(min, read.value)` بيحوّل «-5» لـ«0» عند الخروج من الخانة، بلا كلمة،
        // ويبعت 0 — فالحفظ يمرّ ويكتب صفراً والمحل شايف رقمه هو («-5»). دلوقتي النص بيفضل زي ما
        // هو، والسبب مسجّل باسم الخانة والقيمة والحد، ومفيش رقم مقصوص بيتبعت.
        if (min != null && read.value < Number(min)) return;
        setText(String(read.value));
        onChange(read.value);
      }}
    />
  );
  if (!showStored) return field;
  const read = readText(text);
  return (
    <div className="flex flex-col gap-0.5">
      {field}
      {/* 39: الموظف بيشوف اللي هيتخزن قبل ما يحفظ — والعربي بيتحوّل، والقيمة ظاهرة. */}
      {read.ambiguous && (
        <div className="flex items-center gap-1 px-1" data-ambiguous-choice="1">
          <span className="text-[10px] text-amber-600 dark:text-amber-400">يحتمل قراءتين — اختار:</span>
          {read.ambiguous.map((v) => (
            <button
              key={v}
              type="button"
              data-ambiguous-pick={v}
              onClick={() => {
                // ١١ ديسمبر (تشغيل حقيقي): الشريط كان بيصلّح العرض والإجمالي بس، والحارس على
                // السطر فضل شايع «غامض» فالحفظ مرفوض والسطر ما بيتضافش — الشريط كان ديكور.
                // الحسم بيقلب الحالة: النص بيتكتب رقم واضح، والـissue بيتشال، والـrawText بيتزامن.
                typedHere.current = true;
                const shown = fmtStored(v);
                setText(shown);
                setFieldIssue(fieldId, null);
                onRawText?.(shown);
                onChange(v);
              }}
              className="text-[10px] px-1.5 py-0.5 rounded border border-amber-400 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/30"
            >{fmtStored(v)}</button>
          ))}
        </div>
      )}
      <span className="text-[10px] text-slate-500 dark:text-slate-400 px-1">
        {read.value !== null
          ? `هيتخزن: ${fmtStored(read.value)}`
          : read.ambiguous
            // ١١ ديسمبر (حكم المالك): «الرقم اللي على الشاشة هو الرقم اللي هيتحفظ». «يتحدد عند الحفظ»
            // كانت بتسيب رقمين مختلفين على الشاشة وفي القاعدة، والفرق ما بيبانش غير بعد الحفظ.
            // الحسم **على السطر نفسه**، اختيار صغير جنب الخانة — مش حوار منبثق (المحل بيكتب
            // أسعار طول اليوم، وحوار على كل سعر غامض بيخليه يكره البرنامج). ولا تلميح بيتعلّم:
            // كل سعر غامض يتحسم لوحده.
            ? null
            : looksLikeParenthesisNegative(text)
              ? 'الأقواس للسالب مش مدعومة هنا — اكتب السالب بعلامة ناقص قبل الرقم'
              : 'مش رقم — اكتبه بوضوح'}
      </span>
    </div>
  );
}
