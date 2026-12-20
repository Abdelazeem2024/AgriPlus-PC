/**
 * تسعير مرتجع المندوب — **دالة واحدة** للمعاينة والحفظ (مقاس المحاكاة ١١:٤٦).
 *
 * العيب: الشاشة كانت بتعرض مجموع (كمية × سعر الوحدة المكتوب) بعد دمج السطور بنفس السعر
 * (٧×٢٠٠ = ١٤٠٠)، والستور بيعيد التسعير FIFO من طبقات المخزون ويسجّل ٩٠٠ (٥@١٠٠ + ٢@٢٠٠).
 * يعني المعاينة ≠ المحفوظ — نفس عيلة AGP-061 في اتجاه تاني.
 *
 * القاعدة: المعاينة بتمشي على **نفس توزيع FIFO** اللي الحفظ بيمشيه، سطر ورا سطر على نسخة حيّة
 * من الطبقات. اللي بيتعرض هو اللي بيتحفظ بالقرش.
 */
import type { InventoryLayer } from '../types';
import { consumeFifoLayers } from './accounting';
import { roundRateValue } from './amounts';

export type RepReturnPreviewLine = {
  productId: string;
  productName?: string;
  quantity: number;
  /** التكلفة اللي السطر هيتسعّر بيها فعلاً (من الطبقات) */
  unitPrice: number;
  total: number;
  /** السطر مالوش سعر طبقة معروف — بيتسجّل موسوماً «غير معروف» مش صفراً */
  unknown: boolean;
};

export function priceRepReturnByFifo(
  items: Array<{ productId: string; productName?: string; quantity: number; unitPrice?: number }>,
  layers: InventoryLayer[] | null | undefined,
  opts: { notAfterDate?: string } = {}
): { lines: RepReturnPreviewLine[]; total: number | null; unknownLines: number; allUnknown: boolean } {
  let probe: any[] = [...(layers || [])];
  const lines: RepReturnPreviewLine[] = [];
  let unknownLines = 0;
  for (const item of items || []) {
    const quantity = Number(item.quantity) || 0;
    const consumed = consumeFifoLayers(probe as any, String(item.productId), quantity, 0, { notAfterDate: opts.notAfterDate });
    probe = (consumed.layers || probe) as any[];
    // حكم المالك 2026-12-20: بلا تكلفة طبقة معروفة، القيمة اليدوية المكتوبة في
    // البند هي السعر (المعاينة = المحفوظ)، وبلا قيمة لا يُحفظ المرتجع أصلًا.
    const layerPrice = roundRateValue(Number(consumed.averageCost) || 0);
    const manualPrice = roundRateValue(Number(item.unitPrice) || 0);
    const unitPrice = layerPrice > 0 ? layerPrice : manualPrice;
    const unknown = !(unitPrice > 0);
    if (unknown) unknownLines += 1;
    lines.push({
      productId: String(item.productId),
      productName: item.productName,
      quantity,
      unitPrice,
      total: Math.round(unitPrice * quantity * 100) / 100,
      unknown
    });
  }
  // ١٥ ديسمبر (مقاس المحاكاة على 4b42638519f4): مرتجع مندوب كل سطوره مجهولة كان بيعرض
  // «إجمالي القيمة 0.00 ج.م» — صفر كدليل. الصفر مش تكلفة معروفة: لما **كل** السطور مجهولة
  // الإجمالي **غير معروف** (null)، والشاشة بتطبع «غير معروفة». التسعير الجزئي لسه بيرجّع رقم.
  const allUnknown = lines.length > 0 && unknownLines === lines.length;
  const total = allUnknown ? null : Math.round(lines.reduce((sum, l) => sum + l.total, 0) * 100) / 100;
  return { lines, total, unknownLines, allUnknown };
}
