/**
 * بوابة واحدة لكل أبواب التصدير/النسخ/الأرشفة/الدمج/الوضع الآمن:
 * لا باب يقرأ قاعدة البيانات (أو يحذف/يدمج فيها) قبل أن تنجح مزامنة
 * أحدث تغييرات الشاشة إليها **ويفرغ طابور الحفظ فعلاً**.
 *
 * نجاح `dbSave` وحده لا يكفي: `flushToSqlite` قد يكتب آخر حالة كاملة
 * ويرجع `success:true` بينما حركة مضغوطة لم يبدأ الطابور تنفيذها بعد
 * (`drained:false`) — الملف/النسخة عندها ناقصان آخر شغل، وعلامة
 * «✓ نجح التصدير» عليها كذب. الرفض مسمّى بالباب والسبب، بلا ✓.
 */
export interface FlushResult {
  success: boolean;
  error?: string;
  drained?: boolean;
  safeMode?: boolean;
}

export type FlushGateResult =
  | { ok: true; safeMode: boolean }
  | { ok: false; message: string };

/**
 * @param doorPhrase عبارة الباب كما تُقال للمحل، مثل «التصدير» أو
 *   «النسخ الاحتياطي» أو «الأرشفة» أو «دمج الأرشيف».
 * @param flush دالة المزامنة (تُحقن في الاختبار).
 */
let registeredFlush: (() => Promise<FlushResult>) | null = null;
/** طبقة التخزين تسجّل مزامنتها عند التحميل — مكتبات التصدير لا تستوردها (دورة). */
export function registerFlush(fn: () => Promise<FlushResult>): void {
  registeredFlush = fn;
}

export async function requireFlushedBefore(
  doorPhrase: string,
  flush?: () => Promise<FlushResult>
): Promise<FlushGateResult> {
  const runFlush = flush || registeredFlush;
  if (!runFlush) {
    return {
      ok: false,
      message: `تعذّر مزامنة البيانات قبل ${doorPhrase}: مزامنة قاعدة البيانات غير مهيأة بعد — لم يتم ${doorPhrase} ولم تظهر علامة نجاح.`
    };
  }
  let res: FlushResult;
  try {
    res = await runFlush();
  } catch (e: any) {
    return {
      ok: false,
      message: `تعذّر مزامنة البيانات قبل ${doorPhrase}: ${String((e && e.message) || e || 'سبب غير معروف')} — لم يتم ${doorPhrase} ولم تظهر علامة نجاح.`
    };
  }
  if (!res || res.success !== true) {
    return {
      ok: false,
      message: `تعذّر مزامنة البيانات قبل ${doorPhrase}: ${(res && res.error) || 'سبب غير معروف'} — لم يتم ${doorPhrase} ولم تظهر علامة نجاح.`
    };
  }
  if (res.drained !== true) {
    return {
      ok: false,
      message: `تعذّر مزامنة البيانات قبل ${doorPhrase}: طابور الحفظ لم يفرغ في المهلة — آخر تغييرات لم تصل قاعدة البيانات بعد، فلم يتم ${doorPhrase} ولم تظهر علامة نجاح. استنى لحظة وحاول تاني.`
    };
  }
  return { ok: true, safeMode: res.safeMode === true };
}
