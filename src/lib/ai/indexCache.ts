/**
 * فهرس الذاكرة المؤقت السريع للمساعد الذكي — WeakMap Lazy Cache
 * ===============================================================
 * - لا يبدأ الفهرسة إلا عند فتح شاشة المساعد وإرسال أول استعلام.
 * - لا يعدل AppData الأصلي، ويتجدد تلقائياً عند تغيّر البيانات.
 */
import type { AppData } from '../../db/storage';
// AG-P2-N3: مبالغ المستورد قد تصل نصاً — لا نص يدخل أي مسار حسابي.
import { toAmount } from '../amounts';
import type {
  Customer,
  Representative,
  Product,
  Invoice,
  Collection,
  CustomerSettlement,
  Return,
  StockReceipt,
  Payment,
  RepresentativeReturn
} from '../../types';
import { deepNormalizeArabic, extractContentKeywords, toWesternDigits } from './arabicNormalizer';
import { roundMoney } from '../utils';
// AG-P2-M86/TX06: الرصيد من الدالة الموحدة — لا نسخة تانية للمعادلة في الفهرس.
import { getCustomerBalance, getRepresentativeReturnValue } from '../accounting';

export interface IndexedCustomer {
  raw: Customer;
  nameNorm: string;
  words: string[];
  regionNorm: string;
  regionWords: string[];
  phoneNorm: string;
}

export interface IndexedRepresentative {
  raw: Representative;
  nameNorm: string;
  words: string[];
  companyNorm: string;
  companyWords: string[];
  phoneNorm: string;
}

export interface IndexedProduct {
  raw: Product;
  nameNorm: string;
  words: string[];
  tradeNorm: string;
  tradeWords: string[];
  ingredientNorm: string;
  ingredientWords: string[];
}

export interface AIIndex {
  fingerprint: string;
  customers: IndexedCustomer[];
  representatives: IndexedRepresentative[];
  products: IndexedProduct[];
  invoices: Invoice[];
  invoicesByNumber: Map<string, Invoice>;
  invoicesById: Map<string, Invoice>;
  invoicesByCustomerId: Map<string, Invoice[]>;
  collectionsByCustomerId: Map<string, Collection[]>;
  settlementsByCustomerId: Map<string, CustomerSettlement[]>;
  returnsByCustomerId: Map<string, Return[]>;
  customerLastCollectionDate: Map<string, string>;
  customerLastSettlementDate: Map<string, string>;
  customerLastInvoiceDate: Map<string, string>;
  productLastSaleDate: Map<string, string>;
  repReceiptsByRepId: Map<string, StockReceipt[]>;
  repReturnsByRepId: Map<string, RepresentativeReturn[]>;
  repPaymentsByRepId: Map<string, Payment[]>;
  customerBalanceById: Map<string, number>;
}

const cache = new WeakMap<AppData, AIIndex>();

function hashChunk(h: number, text: string): number {
  let x = h >>> 0;
  for (let i = 0; i < text.length; i++) {
    x ^= text.charCodeAt(i);
    x = Math.imul(x, 0x01000193) >>> 0;
  }
  return x >>> 0;
}

/**
 * بصمة **محتوى** مش بصمة مجاميع. القديمة كانت بتجمع القيم وتعدّ الصفوف، فتغيير حقيقي
 * ما بيغيّرش المجموع (فاتورتين اتبدلت قيمتهم · صنفين اتبدل رصيدهم) بيسيب الفهرس القديم شغال
 * والمساعد يجاوب برقم من قبل التغيير — ممنوع بقاعدة ١٤:٣٢. والحركات مكانتش داخلة أصلاً.
 */
/** نص واحد للحقل: الغياب والفراغ حكم واحد ('' مش 'null')، فالبصمة ما بتفرّقش بينهم بلا داعي. */
function rawText(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

/**
 * AG-P3-AI02/TX11/M105: بصمة **محتوى السطر** مش عدده.
 *
 * العيب المقيس (تقرير ١٢ ديسمبر، M-105 · AI-02 · TX-11): الفاتورة كانت تدخل البصمة بعدد بنودها
 * فقط، والمرتجع بإجماليه وحده، وإذن الاستلام بقيمته وحدها، ومرتجع المندوب بإجماليه، والمندوبين
 * **مكانوش داخلين البصمة أصلاً**. فسطر اتغيّر سعره أو كميته مع بقاء الإجمالي والعدد على حالهما
 * (بندين اتبدلوا قيمتهم، أو تكلفة سطر اتصلحت) ما بيغيّرش البصمة، والفهرس القديم يفضل شغال،
 * والمساعد يجاوب برقم من قبل التغيير.
 *
 * البصمة بتتحسب على **كل** استعلام؛ القياس على ١٠٬٠٠٠ فاتورة: بناء الفهرس البارد 94.65 مللي
 * (كان 27.91 قبل الإصلاح ببصمة ناقصة)، والذاكرة 3.61 ميجا (كانت 3.66). التكلفة هي ثمن التغطية.
 */
/** كل بنود مستند: العدد **والمحتوى** — التغيير في أي حقل سطر بيغيّر البصمة. */
function itemsFingerprint(items: unknown): string {
  const list = Array.isArray(items) ? items : [];
  let h = 0x811c9dc5;
  for (const item of list) {
    if (!item || typeof item !== 'object') { h = hashChunk(h, rawText(item)); continue; }
    h = hashChunk(h, rawText(item.productId));
    h = hashChunk(h, rawText(item.productName));
    h = hashChunk(h, rawText(item.quantity));
    h = hashChunk(h, rawText(item.unitPrice));
    h = hashChunk(h, rawText(item.total));
    h = hashChunk(h, rawText(item.costAtSale));
    h = hashChunk(h, item.costUnknown === true ? '1' : '0');
    h = hashChunk(h, item.costEstimated === true ? '1' : '0');
    h = hashChunk(h, rawText(item.unitCost));
    h = hashChunk(h, rawText((item as any).representativeId));
    h = hashChunk(h, rawText(item.discountSharePi));
    h = hashChunk(h, rawText(item.stockShortfall));
    h = hashChunk(h, item.priceUnreadable === true ? '1' : '0');
    // C/A1: أجزاء التكلفة المخزَّنة بتغيّر الربح — تغييرها يجدّد الفهرس.
    for (const part of [...(Array.isArray(item.consumedLayers) ? item.consumedLayers : []), ...(Array.isArray((item as any).returnCostParts) ? (item as any).returnCostParts : [])]) {
      h = hashChunk(h, [rawText(part?.quantity), rawText(part?.unitCost), part?.unknown === true ? '1' : '0', part?.costUnknown === true ? '1' : '0', part?.estimated === true ? '1' : '0', part?.shortfall === true ? '1' : '0'].join('\u0001'));
    }
    h = hashChunk(h, '\u0003');
  }
  return list.length + '#' + (h >>> 0).toString(16);
}

function computeFingerprint(data: AppData): string {
  let h = 0x811c9dc5;
  const push = (parts: unknown[]) => {
    h = hashChunk(h, parts.map(rawText).join('\u0001'));
    h = hashChunk(h, '\u0002');
  };

  const customers = data.customers || [];
  const products = data.products || [];
  const invoices = data.invoices || [];
  for (const c of customers) push([c.id, c.name, c.phone, c.region, c.address, c.status, c.openingBalance]);
  // TX-11: المندوبين كانوا غايبين عن البصمة خالص — تعديل اسم مندوب ما كانش بيجدّد الفهرس.
  for (const r of data.representatives || []) push([r.id, r.name, r.phone, r.company, (r as any).region, (r as any).status, (r as any).balance, (r as any).openingBalance, (r as any).openingBalanceDate]);
  for (const p of products) push([p.id, p.name, p.tradeName, p.activeIngredient, p.concentration, p.company, p.unit, p.category, p.currentStock, p.minStock, p.salePrice, p.purchasePrice]);
  // `paidAmount` مش على نوع `Invoice` (المدفوع عايش في التحصيلات) لكن ممكن يوصل في بيانات محفوظة
  // من نسخة قديمة — بنقراه زي ما هو عشان تغيّره يجدّد الفهرس (زي باقي الحقول غير المُعرَّفة هنا).
  for (const i of invoices) push([i.id, i.number, i.customerId, i.customerName, i.date, i.total, i.subtotal, i.discount, (i as any).paidAmount, (i as any).dataDamaged === true, itemsFingerprint(i.items)]);
  for (const c of data.collections || []) push([c.id, c.customerId, c.date, c.amount, c.invoiceId]);
  for (const s of data.customerSettlements || []) push([s.id, s.customerId, s.date, s.amount, s.notes]);
  // C: إلغاء المرتجع والكاش اللي ما رجعش بيغيّروا الرصيد والربح —
  // كانوا برّه البصمة فالفهرس القديم يفضل يجاوب برقم قبل الإلغاء.
  for (const r of data.returns || []) push([r.id, r.invoiceId, r.customerId, r.date, r.total, (r as any).refundAmount, (r as any).totalCost, (r as any).costUnknown === true, (r as any).dataDamaged === true, (r as any).cancelled === true, (r as any).cancelledAt, (r as any).cancelReason, (r as any).cashNotReturned, itemsFingerprint((r as any).items)]);
  for (const r of data.stockReceipts || []) push([r.id, r.representativeId, r.date, (r as any).totalValue, (r as any).paidAmount, (r as any).dataDamaged === true, itemsFingerprint((r as any).items)]);
  for (const p of data.payments || []) push([p.id, p.representativeId, p.date, p.amount]);
  // قيمة مرتجع المندوب بتتدخل البصمة **من التعريف الواحد** اللي المساعد بيقرا منه (tip25)،
  // مش من `totalValue` خام — فمافيش سطح جديد بيقرا الحقل الخام.
  for (const r of data.representativeReturns || []) push([r.id, r.representativeId, r.date, getRepresentativeReturnValue(r as any, products), (r as any).paidAmount, itemsFingerprint((r as any).items)]);
  // M4: بضاعة أول المدة باسم مندوب داخلة في رصيده — تغييرها لازم يجدّد الفهرس.
  for (const d of (data as any).openingInventoryDocs || []) push([d.id, d.docNumber, d.openingDate, d.status, itemsFingerprint(d.items)]);
  for (const m of data.stockMovements || []) push([m.id, m.productId, m.date, m.type, m.quantity]);
  for (const a of data.auditLogs || []) push([a.id, a.action, a.timestamp]);

  return `${customers.length}/${products.length}/${invoices.length}:${h.toString(16)}`;
}

function splitNameWords(normalized: string): string[] {
  return normalized.split(' ').filter(w => w.length >= 2);
}

export function getOrBuildAIIndex(data: AppData): AIIndex {
  const fp = computeFingerprint(data);
  const existing = cache.get(data);
  if (existing && existing.fingerprint === fp) {
    return existing;
  }

  const customers: IndexedCustomer[] = (data.customers || []).map(c => {
    const nameNorm = deepNormalizeArabic(c.name);
    const regionNorm = deepNormalizeArabic([c.region || '', c.address || ''].filter(Boolean).join(' '));
    return {
      raw: c,
      nameNorm,
      words: splitNameWords(nameNorm),
      regionNorm,
      regionWords: splitNameWords(regionNorm),
      phoneNorm: toWesternDigits(c.phone || '').replace(/\D/g, '')
    };
  });

  const representatives: IndexedRepresentative[] = (data.representatives || []).map(r => {
    const nameNorm = deepNormalizeArabic(r.name);
    const companyNorm = deepNormalizeArabic(r.company || '');
    return {
      raw: r,
      nameNorm,
      words: splitNameWords(nameNorm),
      companyNorm,
      companyWords: extractContentKeywords(companyNorm),
      phoneNorm: toWesternDigits(r.phone || '').replace(/\D/g, '')
    };
  });

  const products: IndexedProduct[] = (data.products || []).map(p => {
    const nameNorm = deepNormalizeArabic(p.name);
    const tradeNorm = deepNormalizeArabic(p.tradeName || '');
    const ingredientNorm = deepNormalizeArabic(p.activeIngredient || '');
    return {
      raw: p,
      nameNorm,
      words: splitNameWords(nameNorm),
      tradeNorm,
      tradeWords: splitNameWords(tradeNorm),
      ingredientNorm,
      ingredientWords: splitNameWords(ingredientNorm)
    };
  });

  const invoices = data.invoices || [];
  const invoicesByNumber = new Map<string, Invoice>();
  const invoicesById = new Map<string, Invoice>();
  const invoicesByCustomerId = new Map<string, Invoice[]>();
  const customerLastInvoiceDate = new Map<string, string>();
  const productLastSaleDate = new Map<string, string>();

  for (const inv of invoices) {
    if (inv.number) invoicesByNumber.set(inv.number.toUpperCase(), inv);
    if (inv.id) invoicesById.set(inv.id, inv);

    if (inv.customerId) {
      let arr = invoicesByCustomerId.get(inv.customerId);
      if (!arr) {
        arr = [];
        invoicesByCustomerId.set(inv.customerId, arr);
      }
      arr.push(inv);

      const prevDate = customerLastInvoiceDate.get(inv.customerId);
      if (!prevDate || inv.date > prevDate) {
        customerLastInvoiceDate.set(inv.customerId, inv.date);
      }
    }

    for (const item of inv.items || []) {
      const prevProdDate = productLastSaleDate.get(item.productId);
      if (!prevProdDate || inv.date > prevProdDate) {
        productLastSaleDate.set(item.productId, inv.date);
      }
    }
  }

  const collectionsByCustomerId = new Map<string, Collection[]>();
  const customerLastCollectionDate = new Map<string, string>();
  for (const col of data.collections || []) {
    if (!col.customerId) continue;
    let arr = collectionsByCustomerId.get(col.customerId);
    if (!arr) {
      arr = [];
      collectionsByCustomerId.set(col.customerId, arr);
    }
    arr.push(col);

    const prevDate = customerLastCollectionDate.get(col.customerId);
    if (!prevDate || col.date > prevDate) {
      customerLastCollectionDate.set(col.customerId, col.date);
    }
  }

  const settlementsByCustomerId = new Map<string, CustomerSettlement[]>();
  const customerLastSettlementDate = new Map<string, string>();
  for (const st of data.customerSettlements || []) {
    if (!st.customerId) continue;
    let arr = settlementsByCustomerId.get(st.customerId);
    if (!arr) { arr = []; settlementsByCustomerId.set(st.customerId, arr); }
    arr.push(st);
    const prevDate = customerLastSettlementDate.get(st.customerId);
    if (!prevDate || st.date > prevDate) customerLastSettlementDate.set(st.customerId, st.date);
  }

  const returnsByCustomerId = new Map<string, Return[]>();
  for (const ret of data.returns || []) {
    if (!ret.customerId) continue;
    let arr = returnsByCustomerId.get(ret.customerId);
    if (!arr) {
      arr = [];
      returnsByCustomerId.set(ret.customerId, arr);
    }
    arr.push(ret);
  }

  const repReceiptsByRepId = new Map<string, StockReceipt[]>();
  for (const rec of data.stockReceipts || []) {
    let arr = repReceiptsByRepId.get(rec.representativeId);
    if (!arr) {
      arr = [];
      repReceiptsByRepId.set(rec.representativeId, arr);
    }
    arr.push(rec);
  }

  const repReturnsByRepId = new Map<string, RepresentativeReturn[]>();
  for (const rr of data.representativeReturns || []) {
    let arr = repReturnsByRepId.get(rr.representativeId);
    if (!arr) {
      arr = [];
      repReturnsByRepId.set(rr.representativeId, arr);
    }
    arr.push(rr);
  }

  const repPaymentsByRepId = new Map<string, Payment[]>();
  for (const p of data.payments || []) {
    let arr = repPaymentsByRepId.get(p.representativeId);
    if (!arr) {
      arr = [];
      repPaymentsByRepId.set(p.representativeId, arr);
    }
    arr.push(p);
  }

  const customerBalanceById = new Map<string, number>();
  // AG-P2-M86/TX06: **معادلة واحدة** — `getCustomerBalance` نفسها اللي بتقرأ منها شاشة الرصيد
  // والكشف والمساعد لما الفهرس ما يلاقيش الصف. النسخة اللي كانت هنا بتجمع كل صف بـ`toAmount`
  // والدالة الموحدة بتستبعد الصف اللي فيه مبلغ غير مقروء وتسمّيه، فعميل عنده مرتجع إجماليه ٣٠٠
  // وسطر فيه «غير محدد» كان رصيده في المساعد يقل ٣٠٠ عن رصيده في الشاشة — رقمين لحقيقة واحدة.
  for (const c of data.customers || []) {
    customerBalanceById.set(c.id, getCustomerBalance(c, data as any));
  }

  const built: AIIndex = {
    fingerprint: fp,
    customers,
    representatives,
    products,
    invoices,
    invoicesByNumber,
    invoicesById,
    invoicesByCustomerId,
    collectionsByCustomerId,
    settlementsByCustomerId,
    returnsByCustomerId,
    customerLastCollectionDate,
    customerLastSettlementDate,
    customerLastInvoiceDate,
    productLastSaleDate,
    repReceiptsByRepId,
    repReturnsByRepId,
    repPaymentsByRepId,
    customerBalanceById
  };

  cache.set(data, built);
  return built;
}
