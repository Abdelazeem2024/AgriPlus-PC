/**
 * BigSim 20,009 فاتورة (2026-12-30): التقريب مرة واحدة عند الإجمالي.
 * - تكلفة السطر/المرتجع كسر دقيق (لا قرش لكل سطر: +8.55/+0.67 على الملف الكبير).
 * - صافي سطور الخصم مجموعه = صافي المستند بالقرش (ملف منقّح الكل مجهول:
 *   كان unknownCostSales أكبر من المبيعات بـ1.18 والربح المؤكد تحت المصروفات).
 * - معاينة الاستيراد: مشتريات الاستلامات من totalValue لا صفر.
 * - ملف قديم بلا طبقات: الطبقات المتبقية تُبنى من الاستلامات لا تقييم صفر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const os = require('node:os');
const accOut = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agri-bigsim-')), 'accounting.cjs');
esbuild.buildSync({ entryPoints: [path.resolve('src/lib/accounting.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: accOut, logLevel: 'silent' });
const A = require(accOut);
let checks = 0;
const eq = (got, want, label) => { checks++; assert.equal(got, want, `${label}: متوقع ${want} مقاس ${got}`); };

// 3 سطور × (0.333 × 95 = 31.635): الدقيق 94.905 → 94.91، وتقريب كل سطر 94.92
const line = () => ({ productId: 'p1', productName: 'x', quantity: 0.333, unitPrice: 125, total: 41.63,
  costAtSale: 95, consumedLayers: [{ layerId: 'l1', productId: 'p1', quantity: 0.333, unitCost: 95 }] });
const inv = { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'c', items: [line(), line(), line()],
  subtotal: 124.89, discount: 0, total: 124.89, date: '2026-01-01', createdAt: '2026-01-01T00:00:00.000Z' };
eq(A.getProfitSummary([inv], [], [], 0).cost, 94.91, 'تكلفة بيع دقيقة لا تقريب سطر');
const ret = { id: 'r1', invoiceId: 'i1', customerId: 'c1', customerName: 'c', items: [line(), line(), line()],
  total: 124.89, totalCost: 0, refundAmount: 0, discount: 0, date: '2026-01-02', createdAt: '2026-01-02T00:00:00.000Z' };
eq(A.getProfitSummary([], [ret], [], 0).returnsCost, 94.91, 'تكلفة مرتجع دقيقة لا تقريب سطر');

// الكل مجهول مع خصم: المجهول = المبيعات بالقرش، والمؤكد = -المصروفات فقط
const unknownInv = { ...inv, id: 'i2', items: [1, 2, 3].map(() => ({ productId: 'p1', productName: 'x',
    quantity: 1, unitPrice: 33.33, total: 33.33, costAtSale: 0, costUnknown: true })),
  subtotal: 99.99, discount: 10, total: 89.99 };
const s = A.getProfitSummary([unknownInv], [], [], 5);
eq(s.unknownCostSales, 89.99, 'مبيعات مجهولة = صافي المستند');
eq(s.netProfit, -5, 'ربح مؤكد = -المصروفات فقط');

// معاينة + بناء طبقات ملف قديم بلا طبقات
const { db, work } = loadDbModule({ tag: 'bigsim-exact' });
const payload = basePayload();
payload.stockReceipts = [{ id: 'rcp1', representativeId: 'rep1', representativeName: 'مندوب', items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 10, unitCost: 100 }],
  totalValue: 1000, paidAmount: 0, date: '2026-11-01', notes: '', createdAt: '2026-11-01T00:00:00.000Z' }];
payload.representatives = [{ id: 'rep1', name: 'مندوب', phone: '', openingBalance: 0, createdAt: '2026-11-01T00:00:00.000Z' }];
payload.representativeReturns = [{ id: 'rr1', representativeId: 'rep1', representativeName: 'مندوب',
  items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 1, unitCost: 100 }], totalValue: 100,
  date: '2026-11-03', notes: '', createdAt: '2026-11-03T00:00:00.000Z' }];
payload.inventoryLayers = [];
payload.products[0].currentStock = 7;
const file = path.join(work, 'legacy.json');
fs.writeFileSync(file, JSON.stringify(payload));
const preview = db.inspectJsonFileStreaming(file);
eq(preview.success, true, 'معاينة ناجحة');
eq(preview.financial.stockReceiptsTotal, 1000, 'معاينة مشتريات من totalValue');
eq(preview.financial.representativeReturnsTotal, 100, 'معاينة مرتجعات مناديب من totalValue');
const res = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true, sanitizedConfirmed: true });
eq(res.success, true, 'استيراد قديم: ' + JSON.stringify(res.error || ''));
const loaded = db.loadAllData();
// استلام 10 − بيع 2 − مرتجع مندوب 1 = 7 × 100
eq((loaded.inventoryLayers || []).reduce((a, l) => a + Number(l.quantity), 0), 7, 'طبقات متبقية مبنية كمية');
eq((loaded.inventoryLayers || []).reduce((a, l) => a + Number(l.quantity) * Number(l.unitCost), 0), 700, 'طبقات متبقية مبنية قيمة');
console.log(`guard-bigsim-20009-exact-money: ${checks} checks passed`);
