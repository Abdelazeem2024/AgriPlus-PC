import { readMoney, readUnitRate, isAmountUnreadable } from './amounts';

/**
 * AG-P2-D3c: المبالغ التي تحتمل قراءتين تُشتق من السجلات نفسها، لا من جدول الوسوم وحده.
 *
 * العيب المقيس: مبلغ نصي قديم في القاعدة («1.005») كان يُعرض برقم واحد (القراءة الأدنى) ولا
 * يعرف المحل أن الرقم يحتمل قراءتين. القاعدة: أي حقل مبلغ أو معدَّل يحمل نصاً غامضاً يظهر
 * بنصه الخام وبالقراءتين، في اللوحة والقائمة والكشف، سواء وُجد سطر وسم مخزَّن أم لا.
 */
export interface MoneyMarkField {
  field: string;
  raw: string;
  /** القراءتان حين يحتمل النص قراءتين؛ فارغة حين لا يُقرأ النص أصلاً */
  readings: number[];
  /** نص غير مقروء («غير محدد»، «150-200» بلا مبلغ صريح): لا يُحسب صفراً ولا يُعرض رقماً */
  unreadable?: boolean;
}

export interface MoneyMark {
  table: string;
  id: string;
  fields: MoneyMarkField[];
}

interface FieldSpec {
  money?: string[];
  rate?: string[];
  items?: { money?: string[]; rate?: string[] };
}

const FIELD_SPECS: Record<string, FieldSpec> = {
  customers: { money: ['openingBalance'] },
  // D7 (1.7.53): جداول كانت خارج الوسوم فلوحة التحكم لا تعدّها — افتتاحي المندوب
  // «كلام» كان يختفي من عدّاد اللوحة، والمصروف غير المقروء بلا وسم، وtotalValue
  // الاستلام/مرتجع المندوب (الحقل اللي الأرصدة بتقراه) ما كانش في المواصفة.
  representatives: { money: ['openingBalance'] },
  expenses: { money: ['amount'] },
  products: { rate: ['purchasePrice', 'salePrice'] },
  invoices: { money: ['subtotal', 'discount', 'total'], items: { rate: ['unitPrice'], money: ['total'] } },
  returns: { money: ['subtotal', 'discount', 'total'], items: { rate: ['unitPrice'], money: ['total'] } },
  collections: { money: ['amount'] },
  customerSettlements: { money: ['amount'] },
  payments: { money: ['amount'] },
  stockReceipts: {
    money: ['subtotal', 'discount', 'total', 'paidAmount', 'totalCost', 'totalValuedAmount', 'totalValue'],
    items: { rate: ['unitCost'], money: ['total'] }
  },
  representativeReturns: { money: ['total', 'refundAmount', 'totalValue', 'paidAmount'], items: { rate: ['unitPrice'], money: ['total'] } },
  inventoryLayers: { rate: ['unitCost'], money: ['totalValue'] },
  openingInventoryDocs: { money: ['totalValuedAmount', 'totalCost'], items: { rate: ['unitCost'] } },
  // م8/§18: بنود التسوية اللاحقة كانت خارج الجدول خالص (لا مبلغ ولا معدَّل) فما كانش ليها وسم.
  openingInventoryAdjustments: { items: { rate: ['unitCost'] } }
};

/** نوع الحقل: معدَّل (أربع خانات) أم مبلغ (قرشان) — يُكتب بنفس ما يُقرأ به */
export function isRateField(table: string, field: string): boolean {
  const spec = FIELD_SPECS[table];
  if (!spec) return false;
  const itemMatch = /^items\[(\d+)\]\.(.+)$/.exec(field);
  if (itemMatch) return (spec.items?.rate || []).includes(itemMatch[2]);
  return (spec.rate || []).includes(field);
}

function readField(raw: unknown, isRate: boolean) {
  return isRate ? readUnitRate(raw) : readMoney(raw);
}

function deriveFields(row: any, spec: FieldSpec): MoneyMarkField[] {
  const out: MoneyMarkField[] = [];
  // AG-P2: نص غير مقروء في حقل مبلغ = مجهول مسمّى، لا صفر صامت. يُوسم كما يُوسم الغامض،
  // ويُعدّ ويُسمّى كل حقل على حدة (نصان غير مقروءين = اثنان).
  // الغامض ليه سطره بالقراءتين — ما يتكررش كـ«غير مقروء». (م8: parseAmount بيرجّع null للغامض،
  // فالحقل كان بيطلع مرتين: مرة «غير مقروء» ومرة بالقراءتين.)
  const unreadable = (field: string, raw: unknown, isRate: boolean) => {
    if (!isAmountUnreadable(raw)) return;
    if (readField(raw, isRate).ambiguous) return;
    out.push({ field, raw: String(raw), readings: [], unreadable: true });
  };
  for (const field of spec.money || []) {
    unreadable(field, row?.[field], false);
    const read = readField(row?.[field], false);
    if (read.ambiguous) out.push({ field, raw: read.raw, readings: read.ambiguous });
  }
  for (const field of spec.rate || []) {
    unreadable(field, row?.[field], true);
    const read = readField(row?.[field], true);
    if (read.ambiguous) out.push({ field, raw: read.raw, readings: read.ambiguous });
  }
  const items = Array.isArray(row?.items) ? row.items : [];
  if (spec.items && items.length) {
    items.forEach((item: any, index: number) => {
      for (const field of spec.items!.money || []) {
        unreadable(`items[${index}].${field}`, item?.[field], false);
        const read = readField(item?.[field], false);
        if (read.ambiguous) out.push({ field: `items[${index}].${field}`, raw: read.raw, readings: read.ambiguous });
      }
      for (const field of spec.items!.rate || []) {
        unreadable(`items[${index}].${field}`, item?.[field], true);
        const read = readField(item?.[field], true);
        if (read.ambiguous) out.push({ field: `items[${index}].${field}`, raw: read.raw, readings: read.ambiguous });
      }
    });
  }
  return out;
}

/** وسوم مشتقة من نص السجلات الغامض — بلا تكرار لما هو مخزَّن */
export function deriveMoneyMarks(data: any): MoneyMark[] {
  const out: MoneyMark[] = [];
  for (const [table, spec] of Object.entries(FIELD_SPECS)) {
    const rows = Array.isArray(data?.[table]) ? data[table] : [];
    for (const row of rows) {
      if (!row || row.id === undefined || row.id === null) continue;
      const fields = deriveFields(row, spec);
      if (fields.length) out.push({ table, id: String(row.id), fields });
    }
  }
  return out;
}

/** المخزَّن أولاً ثم المشتق، بلا تكرار (جدول + معرّف + حقل) */
const moneyMarksMemo = new WeakMap<object, { loaded: number; marks: MoneyMark[] }>();
export function allMoneyMarks(data: any): MoneyMark[] {
  // AG-P2-D3c2/T6: الوسم مشتق من السجل وحده — مصدره النص الغامض المحفوظ في الحقل نفسه.
  // الوسوم المخزَّنة تُقرأ لتعيد النص الخام إلى السجل عند التحميل (electron/db.cjs)، ولا تُعرض من نفسها:
  // وسم قديم على حقل صار رقمه مقروءاً لا يُعاد إلى أي شاشة.
  // Band B: تخزين بهوية البيانات + عدد البنود المحمّلة (الجلب الكسول يعدّل
  // الصفوف في مكانها) — نداء لكل صف معروض كان يمسح المحل كله لكل صف.
  if (!data || typeof data !== 'object') return deriveMoneyMarks(data);
  // نسخة البنود تُختم عند كل جلب كسول (storage) — إبطال O(1) لا مسح 500 ألف.
  const loaded = Number((data as any).__itemsVersion) || 0;
  const hit = moneyMarksMemo.get(data);
  if (hit && hit.loaded === loaded) return hit.marks;
  const marks = deriveMoneyMarks(data);
  moneyMarksMemo.set(data, { loaded, marks });
  return marks;
}
/** فواتير بنودها لم تُحمَّل بعد: وسوم/اختلافات سطورها غير مكتملة وتُسمّى. */
export function unloadedInvoiceCount(data: any): number {
  let n = 0;
  for (const inv of data?.invoices || []) if (inv && inv.itemsLoaded === false) n += 1;
  return n;
}


/** AG-P2: اسم الحقل بلغة المحل — «الإجمالي» لا «total»، و«سعر الوحدة (سطر 1)» لا «items[0].unitPrice» */
export function unreadableFieldLabel(field: string): string {
  const itemMatch = /^items\[(\d+)\]\.(.+)$/.exec(field);
  if (itemMatch) {
    const n = Number(itemMatch[1]) + 1;
    const base = itemMatch[2] === 'unitPrice' ? 'سعر الوحدة' : itemMatch[2] === 'total' ? 'إجمالي السطر' : itemMatch[2];
    return base + ' (سطر ' + n + ')';
  }
  const map: Record<string, string> = {
    total: 'الإجمالي',
    subtotal: 'الإجمالي الفرعي',
    discount: 'الخصم',
    amount: 'المبلغ',
    refundAmount: 'المبلغ المسترد',
    openingBalance: 'الرصيد الافتتاحي',
    unitCost: 'تكلفة الوحدة',
    totalValue: 'إجمالي القيمة',
    // AG-P2 (tip24): سعر شراء الصنف غير المقروء يُسمّى بالعربي على لوحة الأرباح
    purchasePrice: 'سعر الشراء',
    salePrice: 'سعر البيع',
    // tip25: حقول التكلفة غير المقروءة تُسمّى بالعربي بدل أن تظهر مفاتيح إنجليزية
    costAtSale: 'تكلفة وقت البيع',
    totalCost: 'تكلفة المرتجع'
  };
  return map[field] || field;
}
