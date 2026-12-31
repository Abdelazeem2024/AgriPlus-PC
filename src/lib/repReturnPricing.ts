import type { InventoryLayer } from '../types';
import { consumeFifoLayers, isOpeningDocApproved } from './accounting';
import { roundRateValue } from './amounts';

export type RepReturnPreviewLine = {
  productId: string; productName?: string; quantity: number;
  unitPrice: number; total: number; unknown: boolean;
  knownQty: number; knownValue: number; unknownQty: number;
  manualUnitCost: number; priceSource: 'fifo' | 'manual' | 'fifo+manual';
  consumedParts: Array<{layerId:string;productId:string;quantity:number;unitCost:number;costUnknown:boolean;date?:string;seq?:number;receiptId?:string;availableFrom?:string}>;
};

// طبقة بلا هوية استلام معروفة لا تُسعّر تلقائيًا — تكلفتها يدوية بقرار المالك.
export function repKnownLayers(data: any, repId: string, date: string): any[] {
  const cutoff = String(date || '').slice(0, 10);
  const allowed = new Set<string>();
  for (const rec of data?.stockReceipts || []) {
    if (String(rec.representativeId || '') === String(repId) && String(rec.date || '').slice(0,10) <= cutoff)
      for (const it of rec.items || []) allowed.add(String(rec.id)+'|'+String(it.productId));
  }
  for (const doc of data?.openingInventoryDocs || []) {
    if (isOpeningDocApproved(doc) && String(doc.date || doc.openingDate || '').slice(0,10) <= cutoff)
      for (const it of doc.items || []) if (String(it.representativeId || '') === String(repId)) {
        allowed.add(String(doc.id)+'|'+String(it.productId)); allowed.add('opening:'+String(doc.id)+'|'+String(it.productId));
      }
  }
  return [...(data?.inventoryLayers || [])].filter((l:any) => allowed.has(String(l.receiptId || '')+'|'+String(l.productId)));
}

export function priceRepReturnByFifo(
  items: Array<{ productId: string; productName?: string; quantity: number; unitPrice?: number; manualUnitCost?: number }>,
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
    let knownQty = 0, knownValue = 0; const consumedParts:any[]=[];
    for (const part of consumed.consumed || []) {
      if ((part as any).costUnknown === true || (part as any).futureStock === true || !(Number(part.unitCost) > 0)) continue;
      knownQty += Number(part.quantity) || 0;
      knownValue += (Number(part.quantity) || 0) * Number(part.unitCost);
      consumedParts.push({layerId:String((part as any).layerId||''),productId:String((part as any).productId||item.productId),quantity:Number(part.quantity)||0,unitCost:Number(part.unitCost),costUnknown:false,date:(part as any).date,...(typeof (part as any).seq==='number'?{seq:(part as any).seq}:{}),receiptId:(part as any).receiptId,...((part as any).availableFrom?{availableFrom:(part as any).availableFrom}:{})});
    }
    knownQty = Math.min(quantity, Math.round(knownQty * 1e6) / 1e6);
    const unknownQty = Math.max(0, Math.round((quantity - knownQty) * 1e6) / 1e6);
    const manualUnitCost = roundRateValue(Number(item.manualUnitCost) || 0);
    const unknown = unknownQty > 0 && !(manualUnitCost > 0 && unknownQty * manualUnitCost >= 0.01);
    if (unknown) unknownLines += 1;
    const total = Math.round(((knownValue + unknownQty * manualUnitCost) + Number.EPSILON) * 100) / 100;
    lines.push({
      productId: String(item.productId), productName: item.productName, quantity,
      unitPrice: quantity > 0 ? (knownQty===0 ? manualUnitCost : consumedParts.length===1 && unknownQty===0 ? roundRateValue(consumedParts[0].unitCost) : roundRateValue(total / quantity)) : 0,
      total, unknown, knownQty, knownValue: Math.round(knownValue*100)/100, unknownQty,
      manualUnitCost: unknownQty > 0 ? manualUnitCost : 0,
      priceSource: unknownQty === 0 ? 'fifo' : knownQty === 0 ? 'manual' : 'fifo+manual', consumedParts
    });
  }
  const allUnknown = lines.length > 0 && lines.every(l => l.knownQty === 0 && l.unknown);
  const total = unknownLines > 0 ? null : Math.round(lines.reduce((s,l)=>s+l.total,0)*100)/100;
  return { lines, total, unknownLines, allUnknown };
}
