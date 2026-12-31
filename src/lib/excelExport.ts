import { appAlert } from './dialogs';
import { requireFlushedBefore } from './flushGate';
import { shopCurrency } from './utils';

export interface ExcelExportOptions {
  currency?: string;
  moneyColumns?: number[];
  /** أعمدة التاريخ صراحة؛ غيابها = كل عمود (تقارير قديمة)، وحضورها يمنع
   * تحويل اسم صنف/رقم تشغيلة يشبه تاريخًا إلى خلية تاريخ. */
  dateColumns?: number[];
}

/**
 * P13: خلايا الفلوس أرقام خام + تنسيق خلية بعملة المحل.
 * السالب بييجي بـ\u200E قبل علامته، والعملة ممكن تكون غير «ج.م» —
 * الريجكس القديم كان بيسيب السالب نصاً وSUM بتتخطاه بصامت.
 * غير المقروء («150-200») بيتوسم «(غير مقروء)» عشان التخطي ما يبقاش صامت.
 */
export const EXCEL_DATE_FORMAT = 'dd/mm/yyyy';
export const EXCEL_DATETIME_FORMAT = 'dd/mm/yyyy hh:mm';
export function buildExcelSheetData(
  rows: (string | number)[][],
  opts?: ExcelExportOptions
): { aoa: (string | number | Date)[][]; moneyCells: { r: number; c: number }[]; moneyFormat: string; dateCells: { r: number; c: number; format: string }[] } {
  const moneyCells: { r: number; c: number }[] = [];
  const dateCells: { r: number; c: number; format: string }[] = [];
  const moneyCols = new Set(opts?.moneyColumns || []);
  const dateCols = opts?.dateColumns ? new Set(opts.dateColumns) : null;
  const aoa = rows.map((r, ri) => r.map((v, ci) => {
    // منخفض ٣٦: تاريخ ISO نصي كان يظهر في Excel بصيغة لوكال الجهاز
    // (mm/dd/yyyy إنجليزي). خلية تاريخ حقيقية بتنسيق dd/mm/yyyy صريح:
    // العرض يوم/شهر دائمًا والفرز زمني صحيح.
    if (typeof v === 'string' && (!dateCols || dateCols.has(ci))) {
      const dm = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v.trim());
      if (dm) {
        const d = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]),
          Number(dm[4] || 0), Number(dm[5] || 0), Number(dm[6] || 0));
        if (d.getFullYear() === Number(dm[1]) && d.getMonth() === Number(dm[2]) - 1 && d.getDate() === Number(dm[3])
          && d.getHours() === Number(dm[4] || 0) && d.getMinutes() === Number(dm[5] || 0)
          && d.getSeconds() === Number(dm[6] || 0)) {
          const hasTime = dm[4] !== undefined && (Number(dm[4]) !== 0 || Number(dm[5]) !== 0 || Number(dm[6] || 0) !== 0);
          dateCells.push({ r: ri, c: ci, format: hasTime ? EXCEL_DATETIME_FORMAT : EXCEL_DATE_FORMAT });
          return d;
        }
      }
    }
    if (typeof v === 'number') {
      if (moneyCols.has(ci) && Number.isFinite(v)) moneyCells.push({ r: ri, c: ci });
      return v;
    }
    if (typeof v !== 'string') return v;
    const unreadable = /^\s*«(.+)»\s*$/.exec(v);
    if (unreadable && !/غير مقروء/.test(v)) return `«${unreadable[1]}» (غير مقروء)`;
    if (!moneyCols.has(ci)) return v;
    const m = /^\s*\u200E?(-?[\d,]+\.\d{2})(?:\s+.+)?\s*$/.exec(v);
    if (!m) return v;
    const n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) return v;
    moneyCells.push({ r: ri, c: ci });
    return n;
  }));
  const cur = String(opts?.currency || shopCurrency()).replace(/"/g, '');
  return { aoa, moneyCells, moneyFormat: `#,##0.00 "${cur}"`, dateCells };
}

export async function exportExcel(
  rows: (string | number)[][],
  sheetName: string,
  fileName: string,
  opts?: ExcelExportOptions
): Promise<{ success: boolean; canceled?: boolean; path?: string }> {
  const gate = await requireFlushedBefore('التصدير');
  if (!gate.ok) { appAlert(gate.message); return { success: false }; }
  const XLSX = await import('xlsx');
  {
    const { aoa, moneyCells, moneyFormat, dateCells } = buildExcelSheetData(rows, opts);
    // AGP-050: سقف صفوف بيتقال للمستخدم بالاسم بدل القطع الصامت.
    const XLSX_MAX_ROWS = 50000;
    if (aoa.length > XLSX_MAX_ROWS) {
      appAlert(`التقرير فيه ${aoa.length} صف — أكبر من سقف ملف الإكسل (${XLSX_MAX_ROWS}). ضيّق الفترة أو الأصناف، أو اطبع PDF.`);
      return { success: false };
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    for (const cell of moneyCells) {
      const addr = XLSX.utils.encode_cell(cell);
      if (ws[addr]) ws[addr].z = moneyFormat;
    }
    for (const cell of dateCells) {
      const addr = XLSX.utils.encode_cell(cell);
      if (ws[addr]) ws[addr].z = cell.format || EXCEL_DATE_FORMAT;
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    // متوسط ٢٢: في Electron يُكتب الملف بحوار نظام ويُعاد قراءته والتحقق
    // منه قبل ✓ — تنزيل المتصفح لا يمكن التحقق منه فلا علامة نجاح له.
    const api = (window as any).electronAPI;
    if (api?.saveReportBinary) {
      const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      const res = await api.saveReportBinary(base64, fileName);
      if (res?.success && res?.verified) {
        appAlert(`✓ نجح التصدير: ${fileName}\nالمسار: ${res.path || ''}\nالحجم: ${res.fileSize || 0} بايت`);
        return { success: true, path: res.path };
      }
      if (res?.canceled) return { success: false, canceled: true };
      appAlert('لم ينجح التصدير: ' + (res?.message || res?.error || 'سبب غير معروف'));
      return { success: false };
    }
    XLSX.writeFile(wb, fileName);
    appAlert(`اترسل ملف ${fileName} للتنزيل — اتأكد إنه وصل قبل الاعتماد عليه.`);
    return { success: true };
  }
}
