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
  layers: Array<{ productId?: string; quantity?: unknown; unitCost?: unknown; date?: unknown; costUnknown?: unknown }>,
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
    const availableAsOf = (layers || [])
      .filter((l) => l && String(l.productId || '') === productId)
      .filter((l) => {
        const d = String(l.date || '').slice(0, 10);
        return !d || d <= day; // طبقة بلا تاريخ مش «مستقبلية»
      })
      .reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
    const stockNow = Number(product?.currentStock) || 0;
    // بس لو المخزون الحالي يكفي واللي موجود في التاريخ مش كافي: يعني الفرق جاي من بضاعة أحدث.
    if (qty > availableAsOf && qty <= stockNow) {
      out.push({
        productId,
        name: String(product?.name || productId),
        available: availableAsOf,
        needed: qty,
        short: qty - availableAsOf
      });
    }
  }
  return out;
}

export function futureStockWarning(shortages: StockShortage[], documentDate: string): string | null {
  if (!shortages || shortages.length === 0) return null;
  const lines = shortages.map(
    (s) => `• «${s.name}»: المتاح في ${documentDate} هو ${s.available}، والمطلوب ${s.needed} — الفرق ${s.short} من بضاعة وصلت بعد التاريخ ده`
  );
  return `⚠️ التاريخ ${documentDate} أقدم من بضاعة موجودة في المخزن:\n${lines.join('\n')}\n\n`
    + 'الكمية دي هتتخصم من الرف عادي، لكن تكلفتها هتتسجل **غير معروفة** لأن البضاعة ما كانتش موجودة في التاريخ ده — '
    + 'فمش هتتحسب ربح مؤكد.\n\nهل تريد الاستمرار؟';
}
