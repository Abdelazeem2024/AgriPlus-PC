/**
 * البيع أكتر من المخزون — قرار المالك (١١/١٢): **مسموح**، والمخزون ينزل للسالب، والتحذير
 * بيسمّي المتاح/المطلوب/الفرق قبل الحفظ. الدالة واحدة للشاشة وللحارس.
 */
export type StockShortage = {
  productId: string;
  name: string;
  available: number;
  needed: number;
  short: number;
  futureFrom?: string;
};

export function stockShortages(
  items: Array<{ productId?: string; quantity?: unknown }>,
  products: Array<{ id: string; name?: string; currentStock?: unknown }>
): StockShortage[] {
  const needed = new Map<string, number>();
  for (const it of items || []) {
    const id = String((it && it.productId) || '');
    if (!id) continue;
    const qty = Number((it as any).quantity) || 0;
    if (qty <= 0) continue;
    needed.set(id, (needed.get(id) || 0) + qty);
  }
  const out: StockShortage[] = [];
  for (const [productId, qty] of needed) {
    const product = (products || []).find((p) => p && p.id === productId);
    const available = Number(product?.currentStock) || 0;
    if (qty > available) {
      out.push({
        productId,
        name: String(product?.name || productId),
        available,
        needed: qty,
        short: qty - available
      });
    }
  }
  return out;
}

export function stockShortageWarning(shortages: StockShortage[]): string | null {
  if (!shortages || shortages.length === 0) return null;
  const lines = shortages.map(
    (s) => `• «${s.name}»: المتاح ${s.available}، المطلوب ${s.needed} — الفرق ${s.short}`
  );
  return `البيع أكتر من المخزون في ${shortages.length} صنف:\n${lines.join('\n')}\n\n`
    + 'المخزون هينزل للسالب، والصنف هيظهر «رصيد سالب — محتاج جرد». هل تريد الاستمرار؟';
}

/**
 * PC-063 (قرار ١٤ ديسمبر): مستند بتاريخ في الماضي ما يستهلكش بضاعة **وصلت بعده**.
 * الدالة بتحسب المتاح **في تاريخ المستند** (الطبقات اللي تاريخها ≤ تاريخ المستند) لكل صنف،
 * فالفرق بيبان على الشاشة قبل الحفظ — مش بعد ما التكلفة تتكتب غلط.
 */
export function futureStockShortages(
  items: Array<{ productId?: string; quantity?: unknown }>,
  products: Array<{ id: string; name?: string; currentStock?: unknown }>,
  layers: Array<{ productId?: string; quantity?: unknown; unitCost?: unknown; date?: unknown; availableFrom?: unknown; costUnknown?: unknown }>,
  documentDate: string
): StockShortage[] {
  const day = String(documentDate || '').slice(0, 10);
  if (!day) return [];
  const needed = new Map<string, number>();
  for (const it of items || []) {
    const id = String((it && it.productId) || '');
    if (!id) continue;
    const qty = Number((it as any).quantity) || 0;
    if (qty <= 0) continue;
    needed.set(id, (needed.get(id) || 0) + qty);
  }
  const out: StockShortage[] = [];
  for (const [productId, qty] of needed) {
    const product = (products || []).find((p) => p && p.id === productId);
    const mine = (layers || []).filter((l) => l && String(l.productId || '') === productId);
    const layerDay = (l: any) => String(l.availableFrom || l.date || '').slice(0, 10);
    const availableAsOf = mine
      .filter((l) => { const d = layerDay(l); return !d || d <= day; })
      .reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
    const futureLayers = mine.filter((l) => layerDay(l) > day && (Number(l.quantity) || 0) > 0);
    const futureQty = futureLayers.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
    // 1.7.48: التحذير كلما جزء من العجز هيتغطى من طبقة أحدث من تاريخ البيع —
    // حتى لو الكمية أكبر من مخزون النهارده كمان (الجزء المستقبلي لسه هيتستهلك
    // مجهول التكلفة). قبل كده الشرط qty<=stockNow كان بيخفي الحالة دي.
    const fromFuture = Math.min(Math.max(0, qty - availableAsOf), futureQty);
    if (fromFuture > 0.000001) {
      out.push({
        productId,
        name: String(product?.name || productId),
        available: availableAsOf,
        needed: qty,
        short: Math.round(fromFuture * 10000) / 10000,
        futureFrom: futureLayers.map(layerDay).sort()[0]
      });
    }
  }
  return out;
}

export function futureStockWarning(shortages: StockShortage[], documentDate: string): string | null {
  if (!shortages || shortages.length === 0) return null;
  const lines = shortages.map(
    (s) => `• «${s.name}»: المتاح في ${documentDate} هو ${s.available}، والمطلوب ${s.needed} — ${s.short} من بضاعة وصلت بعد التاريخ ده${s.futureFrom ? ` (أقربها ${s.futureFrom})` : ''}`
  );
  return `⚠️ تاريخ البيع ${documentDate} قبل تاريخ البضاعة اللي هتتستهلك:\n${lines.join('\n')}\n\n`
    + 'أثرها على الربح: الإيراد هيتسجل كامل، لكن تكلفة الكمية دي هتتسجل **غير معروفة** '
    + 'لأن البضاعة ما كانتش موجودة في تاريخ البيع — فربح الكمية دي مش هيتحسب ربحًا مؤكدًا '
    + 'وهيظهر مستبعدًا من صافي الربح المؤكد لحد ما تتسوى التكلفة.\n\nهل تريد الحفظ؟';
}
