/**
 * AGP-059 (مقاس المشرف ١١:٣١): إعادة التسمية ما كانتش بتنعكس على المستندات.
 *
 * الفواتير والتحصيلات والاستلامات والمرتجعات بتحفظ **اسم** العميل/المندوب/الصنف جوّاها
 * (denormalized) عشان الورقة تفضل زي ما كانت وقت الإصدار. `updateCustomer` /
 * `updateRepresentative` / `updateProduct` كانوا بيكتبوا الجدول الأب بس — فتغيير اسم عميل
 * كان بيسيب فاتورته القديمة باسمه القديم، والورقة المطبوعة والكشف يتكلموا باسم مش موجود.
 *
 * القاعدة هنا: **الاسم الحالي** في كل مستند بيتحدّث مع الجدول الأب. الأسماء القديمة المحفوظة
 * كسجل تاريخي (تدقيق، ملاحظات) ما بتتلمسش — دي مش عرض لاسم الجهة، دي نص اتكتب.
 */

type AnyRow = Record<string, any>;

// Band B: هوية الصف/المصفوفة تبقى إن لم يتغيّر شيء — دلتا الحفظ يتخطاها
// بهويتها بدل مقارنة عميقة لجدول كامل عند إعادة تسمية واحدة.
const mapRows = (rows: AnyRow[] | undefined, fn: (row: AnyRow) => AnyRow): AnyRow[] | undefined => {
  if (!Array.isArray(rows)) return rows;
  let changed = false;
  const out = rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const next = fn(row);
    if (next !== row) changed = true;
    return next;
  });
  return changed ? out : rows;
};

const mapItems = (row: AnyRow, fn: (item: AnyRow) => AnyRow): AnyRow => {
  if (!Array.isArray(row.items)) return row;
  let changed = false;
  const items = row.items.map((it) => {
    if (!it || typeof it !== 'object') return it;
    const next = fn(it);
    if (next !== it) changed = true;
    return next;
  });
  return changed ? { ...row, items } : row;
};

export type RenameTargets = {
  invoices?: AnyRow[];
  collections?: AnyRow[];
  customerSettlements?: AnyRow[];
  returns?: AnyRow[];
  stockReceipts?: AnyRow[];
  representativeReturns?: AnyRow[];
  payments?: AnyRow[];
  stockMovements?: AnyRow[];
  openingInventoryDocs?: AnyRow[];
  openingInventoryAdjustments?: AnyRow[];
};

/** اسم عميل جديد: كل مستند بيحمل `customerId` ده. */
export function renameCustomerInDocs<T extends RenameTargets>(data: T, customerId: string, newName: string): T {
  const id = String(customerId || '');
  const name = String(newName || '');
  if (!id || !name) return data;
  const forCustomer = (row: AnyRow) => String(row.customerId || '') === id ? { ...row, customerName: name } : row;
  return {
    ...data,
    invoices: mapRows(data.invoices as AnyRow[], forCustomer),
    collections: mapRows(data.collections as AnyRow[], forCustomer),
    customerSettlements: mapRows(data.customerSettlements as AnyRow[], forCustomer),
    returns: mapRows(data.returns as AnyRow[], forCustomer)
  } as T;
}

/** اسم مندوب جديد: الاستلامات والمرتجعات والدفعات. */
export function renameRepresentativeInDocs<T extends RenameTargets>(data: T, representativeId: string, newName: string): T {
  const id = String(representativeId || '');
  const name = String(newName || '');
  if (!id || !name) return data;
  const forRep = (row: AnyRow) => String(row.representativeId || '') === id ? { ...row, representativeName: name } : row;
  return {
    ...data,
    stockReceipts: mapRows(data.stockReceipts as AnyRow[], forRep),
    representativeReturns: mapRows(data.representativeReturns as AnyRow[], forRep),
    payments: mapRows(data.payments as AnyRow[], forRep),
    // R-091: سطور عهدة أول المدة ومجموعاتها تحمل اسم المندوب مخزَّنًا — تُحدَّث معه.
    openingInventoryDocs: mapRows(data.openingInventoryDocs as AnyRow[], (doc) => {
      let next = mapItems(doc, forRep);
      if (Array.isArray((next as any).groups)) {
        const groups = mapRows((next as any).groups, forRep);
        if (groups !== (next as any).groups) next = { ...next, groups };
      }
      return next;
    })
  } as T;
}

/**
 * اسم صنف جديد: سطور كل المستندات اللي بتطبع اسم الصنف (`items[].productName`) وحركات المخزون.
 * الربط بالـ`productId` مش بالاسم القديم — صنفين بنفس الاسم ما يتلخبطوش.
 */
export function renameProductInDocs<T extends RenameTargets>(data: T, productId: string, newName: string): T {
  const id = String(productId || '');
  const name = String(newName || '');
  if (!id || !name) return data;
  const forProductItem = (item: AnyRow) => String(item.productId || '') === id ? { ...item, productName: name } : item;
  const forProductRow = (row: AnyRow) => String(row.productId || '') === id ? { ...row, productName: name } : row;
  const withItems = (rows: AnyRow[] | undefined) => mapRows(rows, (row) => mapItems(row, forProductItem));
  return {
    ...data,
    invoices: withItems(data.invoices as AnyRow[]),
    returns: withItems(data.returns as AnyRow[]),
    stockReceipts: withItems(data.stockReceipts as AnyRow[]),
    representativeReturns: withItems(data.representativeReturns as AnyRow[]),
    openingInventoryDocs: withItems(data.openingInventoryDocs as AnyRow[]),
    stockMovements: mapRows(data.stockMovements as AnyRow[], forProductRow),
    openingInventoryAdjustments: mapRows(data.openingInventoryAdjustments as AnyRow[], forProductRow)
  } as T;
}
