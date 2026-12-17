/**
 * يطبع حمولة الفتح والأرقام المشتقة منها، بترتيب ثابت، لمقارنة شجرة بشجرة على نفس ملف القاعدة.
 * التشغيل: node tools/dump-payload.mjs <workDir> <outFile>
 */
import fs from 'node:fs';
import { loadDbModule } from '../tests/helpers/db-harness.mjs';

const [, , work, outFile] = process.argv;
const { db } = loadDbModule({ tag: 'dump', work });
const data = db.loadAllData();

const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const invoices = (data.invoices || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id))).map((inv) => ({
  id: inv.id, number: inv.number, customerId: inv.customerId, customerName: inv.customerName,
  subtotal: round(inv.subtotal), discount: round(inv.discount), total: round(inv.total),
  date: inv.date, createdAt: inv.createdAt, updatedAt: inv.updatedAt,
  dataDamaged: !!inv.dataDamaged,
  items: (Array.isArray(inv.items) ? inv.items : []).map((it) => ({
    productId: it.productId, name: it.name, unit: it.unit,
    quantity: round(it.quantity), price: round(it.price), total: round(it.total)
  }))
}));

// الأرقام التي تهمّ المحل، محسوبة من الحمولة نفسها لا من شاشة.
const derivedSubtotal = (inv) => round(inv.items.reduce((s, it) => s + (Number.isFinite(Number(it.total)) ? Number(it.total) : (Number(it.quantity) || 0) * (Number(it.price) || 0)), 0));
const totalSales = round(invoices.reduce((s, inv) => s + inv.total, 0));
const totalSubtotal = round(invoices.reduce((s, inv) => s + inv.subtotal, 0));
const totalDiscount = round(invoices.reduce((s, inv) => s + inv.discount, 0));
const derivedTotals = invoices.map((inv) => ({ id: inv.id, derivedSubtotal: derivedSubtotal(inv), derivedTotal: round(derivedSubtotal(inv) - inv.discount) }));
const byProduct = new Map();
for (const inv of invoices) {
  for (const it of inv.items) {
    const key = String(it.productId || '');
    const cur = byProduct.get(key) || { productId: key, name: it.name || '', quantity: 0, value: 0 };
    cur.quantity = round(cur.quantity + (Number(it.quantity) || 0));
    cur.value = round(cur.value + (Number(it.total) || 0));
    byProduct.set(key, cur);
  }
}
const products = [...byProduct.values()].sort((a, b) => (b.quantity - a.quantity) || String(a.productId).localeCompare(String(b.productId)));
const out = {
  counts: {
    invoices: invoices.length,
    items: invoices.reduce((s, i) => s + i.items.length, 0),
    returns: (data.returns || []).length,
    collections: (data.collections || []).length,
    stockReceipts: (data.stockReceipts || []).length
  },
  totals: { totalSales, totalSubtotal, totalDiscount },
  derivedTotals,
  topProduct: products[0] || null,
  products,
  damagedInvoiceIds: (data.damagedInvoiceIds || []).slice().sort(),
  invoices
};
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log('wrote', outFile, '| invoices', out.counts.invoices, '| items', out.counts.items, '| sales', totalSales, '| top', out.topProduct && out.topProduct.name);
