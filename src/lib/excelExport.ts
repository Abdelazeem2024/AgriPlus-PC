import { appAlert } from './dialogs';
import { shopCurrency } from './utils';

export interface ExcelExportOptions {
  currency?: string;
  moneyColumns?: number[];
}

/**
 * P13: خلايا الفلوس أرقام خام + تنسيق خلية بعملة المحل.
 * السالب بييجي بـ\u200E قبل علامته، والعملة ممكن تكون غير «ج.م» —
 * الريجكس القديم كان بيسيب السالب نصاً وSUM بتتخطاه بصامت.
 * غير المقروء («150-200») بيتوسم «(غير مقروء)» عشان التخطي ما يبقاش صامت.
 */
export function buildExcelSheetData(
  rows: (string | number)[][],
  opts?: ExcelExportOptions
): { aoa: (string | number)[][]; moneyCells: { r: number; c: number }[]; moneyFormat: string } {
  const moneyCells: { r: number; c: number }[] = [];
  const moneyCols = new Set(opts?.moneyColumns || []);
  const aoa = rows.map((r, ri) => r.map((v, ci) => {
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
  return { aoa, moneyCells, moneyFormat: `#,##0.00 "${cur}"` };
}

export function exportExcel(
  rows: (string | number)[][],
  sheetName: string,
  fileName: string,
  opts?: ExcelExportOptions
): void {
  import('xlsx').then(XLSX => {
    const { aoa, moneyCells, moneyFormat } = buildExcelSheetData(rows, opts);
    // AGP-050: سقف صفوف بيتقال للمستخدم بالاسم بدل القطع الصامت.
    const XLSX_MAX_ROWS = 50000;
    if (aoa.length > XLSX_MAX_ROWS) {
      appAlert(`التقرير فيه ${aoa.length} صف — أكبر من سقف ملف الإكسل (${XLSX_MAX_ROWS}). ضيّق الفترة أو الأصناف، أو اطبع PDF.`);
      return;
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    for (const cell of moneyCells) {
      const addr = XLSX.utils.encode_cell(cell);
      if (ws[addr]) ws[addr].z = moneyFormat;
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, fileName);
  });
}
