/**
 * R-069: حراس حذف كاملة — مسودات/مجموعات/تسويات/حركات/مصروفات.
 * عدّ نقي فقط (لا حسابات محاسبية): AppContext يقرأ الأعداد ويعرض الرفض.
 */
import { isOpeningDocApproved } from './accounting';

type Row = Record<string, any>;
type Data = Record<string, any>;

const rows = (data: Data, key: string): Row[] => (Array.isArray(data?.[key]) ? data[key] : []);
const itemsOf = (row: Row): Row[] => (Array.isArray(row?.items) ? row.items : []);

export interface ProductDeleteUsage {
  invoices: number; returns: number; receipts: number; repReturns: number;
  openingDocs: number; openingDrafts: number; openingGroups: number;
  adjustments: number; movements: number; layers: number; total: number;
}

export function productDeleteUsage(data: Data, productId: string): ProductDeleteUsage {
  const id = String(productId);
  const openingDocs = rows(data, 'openingInventoryDocs');
  const usage = {
    invoices: rows(data, 'invoices').filter(r => itemsOf(r).some(it => String(it.productId) === id)).length,
    returns: rows(data, 'returns').filter(r => itemsOf(r).some(it => String(it.productId) === id)).length,
    receipts: rows(data, 'stockReceipts').filter(r => itemsOf(r).some(it => String(it.productId) === id)).length,
    repReturns: rows(data, 'representativeReturns').filter(r => itemsOf(r).some(it => String(it.productId) === id)).length,
    openingDocs: openingDocs.filter(d => itemsOf(d).some(it => String(it.productId) === id)).length,
    openingDrafts: openingDocs.filter(d => !isOpeningDocApproved(d) && itemsOf(d).some(it => String(it.productId) === id)).length,
    // مجموعة مصدر تحمل الصنف عبر سطورها (sourceGroupId) حتى لو تغيّر ترتيب السطور
    openingGroups: openingDocs.reduce((n, d) => n + (Array.isArray(d.groups) ? d.groups.filter((g: Row) =>
      itemsOf(d).some(it => String(it.productId) === id && String(it.sourceGroupId || '') === String(g.id))).length : 0), 0),
    adjustments: rows(data, 'openingInventoryAdjustments').filter(a =>
      String(a.productId || '') === id || itemsOf(a).some(it => String(it.productId) === id)).length,
    movements: rows(data, 'stockMovements').filter(m => String(m.productId) === id).length,
    layers: rows(data, 'inventoryLayers').filter(l => String(l.productId) === id).length,
    total: 0
  };
  usage.total = usage.invoices + usage.returns + usage.receipts + usage.repReturns
    + usage.openingDocs + usage.adjustments + usage.movements;
  return usage;
}

export interface RepresentativeDeleteUsage {
  receipts: number; payments: number; repReturns: number; customers: number;
  openingDrafts: number; openingGroups: number; expenses: number; total: number;
}

export function representativeDeleteUsage(data: Data, representativeId: string): RepresentativeDeleteUsage {
  const id = String(representativeId);
  const openingDocs = rows(data, 'openingInventoryDocs');
  const usage = {
    receipts: rows(data, 'stockReceipts').filter(r => String(r.representativeId) === id).length,
    payments: rows(data, 'payments').filter(r => String(r.representativeId) === id).length,
    repReturns: rows(data, 'representativeReturns').filter(r => String(r.representativeId) === id).length,
    customers: rows(data, 'customers').filter(r => String(r.representativeId || '') === id).length,
    // مسودة أول مدة باسمه أو بسطوره: حذف المندوب يتركها بلا صاحب مثل المعتمدة تمامًا
    openingDrafts: openingDocs.filter(d => !isOpeningDocApproved(d)
      && itemsOf(d).some(it => String(it.representativeId || '') === id)).length,
    openingGroups: openingDocs.reduce((n, d) => n + (Array.isArray(d.groups)
      ? d.groups.filter((g: Row) => String(g.representativeId || '') === id).length : 0), 0),
    expenses: rows(data, 'expenses').filter(r => String(r.representativeId || '') === id).length,
    total: 0
  };
  usage.total = usage.receipts + usage.payments + usage.repReturns + usage.customers
    + usage.openingDrafts + usage.openingGroups + usage.expenses;
  return usage;
}

export interface InvoiceDeleteLinks {
  collections: Row[]; settlements: Row[];
  collectionsTotal: number; settlementsTotal: number; total: number;
}

/**
 * عالٍ ١+٩ (دمج 1.7.67): فاتورة عليها تحصيل أو تسوية مربوطة لا تُحذف.
 * قبلها: 1000 − تسوية 400 = 600 ثم حذف ⇒ −400 وتسوية يتيمة؛ وفاتورة مسددة
 * 1000 حُذفت فبقي تحصيل يتيم ورصيد −1000 وتصدير يرفض البرنامج استيراده.
 * التحصيل «مع فاتورة البيع <رقمها>» بلا invoiceId مربوط بها بالاسم كما كان
 * يُحسب في رسالة الحذف القديمة. الحل مسمّى: احذف التحصيل/التسوية أولًا من
 * شاشته (كل حذف مدقّق ويرجع الرصيد خطوة مفهومة) ثم احذف الفاتورة.
 */
export function invoiceDeleteLinks(data: Data, invoice: Row): InvoiceDeleteLinks {
  const id = String(invoice?.id || '');
  const noteLink = ('تحصيل مع فاتورة البيع ' + String(invoice?.number || '')).trim();
  const collections = rows(data, 'collections').filter(c =>
    String(c.invoiceId || '') === id
    || (String(c.customerId) === String(invoice?.customerId) && String(c.notes || '').trim() === noteLink));
  const settlements = rows(data, 'customerSettlements').filter(s => String(s.invoiceId || '') === id);
  const sum = (list: Row[]) => Math.round(list.reduce((n, r) => n + (Number(r.amount) || 0), 0) * 100) / 100;
  const collectionsTotal = sum(collections);
  const settlementsTotal = sum(settlements);
  return { collections, settlements, collectionsTotal, settlementsTotal, total: collections.length + settlements.length };
}
