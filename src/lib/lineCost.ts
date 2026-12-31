/**
 * قانون تكلفة السطر — مكان واحد: readOpeningLineCost و openingLineValue.
 * كل قارئ فلوس لسطر (أول المدة، إذن استلام، تقارير، أرباح) بيمر من هنا.
 *
 * القانون (حكم المالك، 11 ديسمبر): **الوسم غلاب في كل قارئ.** الوسم معناه «التكلفة مش
 * معروفة»، والرقم اللي جنبه أثر تخزين مش دليل. القارئ ما يخترعش تكلفة.
 *
 * - {فراغ، بلا وسم}      ⇒ مجهول.
 * - {فراغ، وسم = معروفة} ⇒ تناقض (خطأ، مش سعر غير صالح).
 * - {صفر مكتوب}          ⇒ مرفوض — الصفر مش تكلفة (والوسم مع الصفر ما يخليهاش معروفة).
 * - {رقم موجب، وسم}      ⇒ **مجهول**، والرقم بيتحفظ في `storedValue` للرسالة بس:
 *                           «امسح الوسم أو صحّح التكلفة». القيمة تُستبعد من التقييم والربح.
 * - {رقم موجب، بلا وسم}  ⇒ معروف.
 * - {نص مشوَّه}          ⇒ مرفوض بـ«غير مقروء» (حالة مختلفة عن «غير معروف»).
 * - {سالب}               ⇒ رمز مستقل.
 *
 * قبل كده كان القانون «رقم مكتوب غير صفر بيكسب الوسم» — وده اللي كان بيخلي تكلفة مخترعة
 * تدخل تقييم المخزون والربح بمجرد ما خانة الرقم فيها حاجة.
 */
import { readRate, roundRateValue, type RateReadReason } from './amounts';

export type OpeningLineCost =
  | { kind: 'number'; value: number; flagIgnored?: boolean }
  | { kind: 'unknown'; storedValue?: number }
  | { kind: 'contradiction' }
  | { kind: 'zero'; flagIgnored?: boolean }
  | { kind: 'ambiguous'; raw: string; options: [number, number] }
  | { kind: 'negative'; raw: string }
  | { kind: 'invalid'; raw: string; reason?: RateReadReason };

export function readOpeningLineCost(item: any): OpeningLineCost {
  const raw = item?.unitCost;
  const flag = item?.costUnknown;
  const blank = raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
  if (blank) return flag === false ? { kind: 'contradiction' } : { kind: 'unknown' };
  const read = readRate(raw);
  const text = String(read.raw ?? raw);
  if (read.ambiguous) return { kind: 'ambiguous', raw: text, options: read.ambiguous };
  if (!read.ok) return { kind: 'invalid', raw: text, reason: read.reason };
  if (read.value === null || !Number.isFinite(read.value)) return { kind: 'invalid', raw: text };
  if (read.value < 0) return { kind: 'negative', raw: text };
  if (read.value === 0) {
    // متوسط ١٤: صفر صريح بدليله (هدية مؤكدة) تكلفة معروفة قيمتها صفر.
    if (flag !== true && (item?.costKnownZero === true || flag === false)) return { kind: 'number', value: 0 };
    return flag === true ? { kind: 'zero', flagIgnored: true } : { kind: 'zero' };
  }
  // الوسم غلاب: رقم موجب + وسم = مجهول. الرقم بيتحفظ للرسالة بس، مش قيمة.
  if (flag === true) return { kind: 'unknown', storedValue: roundRateValue(read.value) };
  return { kind: 'number', value: roundRateValue(read.value) };
}

/**
 * قيمة السطر بعملة المحل: رقم معروف، أو null لما التكلفة مجهولة/غير مقروءة.
 * الصفر المكتوب بيرجع 0 (وهو مرفوض في التحقق)، والناقص بيرجع null — فاللي بيعرض «غير معروفة»
 * واللي بيجمع الإجمالي بيقروا نفس الدالة، مش تعبيرين ممكن يختلفوا.
 */
export function openingLineValue(item: any): { value: number | null; kind: 'known' | 'zero' | 'unknown' } {
  const c = readOpeningLineCost(item);
  if (c.kind === 'number') return { value: c.value, kind: 'known' };
  // حكم المالك: {0، وسم} للقراءة = مجهول. الصفر مش تكلفة، والوسم بيقول مجهول — فما يتعرضش
  // «0.00 معروف» ولا يتضم في تقييم. أما عند التحقق فالصفر المكتوب يفضل مرفوض بـ«امسح الصفر».
  if (c.kind === 'zero') return (item?.costUnknown === true ? { value: null, kind: 'unknown' } : { value: 0, kind: 'zero' });
  return { value: null, kind: 'unknown' };
}
