/**
 * ثلاث ملاحظات قبل التسليم (كمبيوتر، محتجزة بلا إصدار):
 * ١) صنف برصيد بلا مستندات/طبقات في ملف منقّح: لا تحذير اختلاف زيادة —
 *    غياب المستندات مش دليل إن الرصيد صفر.
 * ٢) مرتجع ret-008: سطره صافي بعد خصم فاتورته (110 − 10% = 99) — لا
 *    رسالتي اختلاف؛ يُطبَّع لشكل البرنامج (سطر إجمالي 110 + خصم مختوم 11).
 * ٣) تعديل صنف من الموبايل حامل currentStock مختلف مع حقول مشروعة:
 *    الحقول المشروعة تتطبق والرصيد ما يتكتبش، بدل رفض العملية وبقائها
 *    في الطابور. currentStock وحده يفضل مرفوضاً بالاسم.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mount, libs } from './super/harness.mjs';
import { buildAll } from './super/build.mjs';

await buildAll();
const L = libs();
let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, m + ` — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcnotes-'));
let seq = 0;
function baseFile(over = {}) {
  return {
    settings: { name: 'محل ملاحظات', phone: '0100', address: '', currency: 'ج.م', logo: null },
    exportMeta: { kind: 'transfer-json', costsStripped: true, simulated: true },
    customers: [{ id: 'c15', name: 'عمرو فؤاد', phone: '0100', openingBalance: 0, createdAt: '2026-01-01T10:00:00.000Z', notes: '' }],
    representatives: [{ id: 'rep1', name: 'شركة', phone: '0100', createdAt: '2026-01-01T10:00:00.000Z' }],
    products: [{ id: 'p01', name: 'ديازينون', unit: 'لتر', category: 'insecticide', salePrice: 110, currentStock: 5, createdAt: '2026-01-01T10:00:00.000Z' }],
    invoices: [], collections: [], customerSettlements: [], returns: [],
    stockReceipts: [], payments: [], expenses: [], representativeReturns: [],
    inventoryLayers: [], auditLogs: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
    ...over
  };
}
async function importFile(tag, file) {
  const m = await mount({ tag });
  const fp = path.join(tmpDir, `f${++seq}.json`);
  fs.writeFileSync(fp, JSON.stringify(file));
  const res = m.db.importJsonFromFile(fp, {
    sanitizedConfirmed: true, noFingerprintConfirmed: true,
    differencesConfirmed: true, destructiveConfirmed: true
  });
  return { m, res, warnings: res.warnings || [] };
}

// ── ١) رصيد بلا مستندات في منقّح: لا تحذير زيادة، والرصيد يفضل ──
{
  const { m, res, warnings } = await importFile('note1', baseFile());
  eq(res.success, true, '١ استيراد المنقّح نجح: ' + JSON.stringify(res.message || res.error));
  eq(m.db.loadAllData().products[0].currentStock, 5, '١ الرصيد 5 فضل كما هو');
  ok(!warnings.join(' | ').includes('تخالف طبقاتها'), '١ لا تحذير اختلاف لصنف بلا مستندات: ' + warnings.join(' | '));
  ok(!warnings.join(' | ').includes('اتملت'), '١ لا تحذير ملء زيادة: ' + warnings.join(' | '));
  // مسار renderer نفس الحكم
  const web = L.reallocateImportCosts(baseFile(), { rawProducts: baseFile().products });
  eq(web.warnings.length, 0, '١ renderer بلا تحذيرات زيادة: ' + web.warnings.join(' | '));
  // شاهد مضاد: مستندات موجودة وتخالف فعلاً ⇒ التحذير يفضل
  const contra = await importFile('note1b', baseFile({
    stockReceipts: [{ id: 'rc1', representativeId: 'rep1', representativeName: 'شركة', date: '2026-01-05',
      items: [{ productId: 'p01', productName: 'ديازينون', quantity: 10, unitCost: 80 }],
      totalValue: 800, paidAmount: 0, notes: '', createdAt: '2026-01-05T09:00:00.000Z' }]
  }));
  ok(contra.warnings.join(' | ').includes('تخالف طبقاتها'), '١ اختلاف حقيقي بمستندات لسه بيتحذّر: ' + contra.warnings.join(' | '));
}

// ── ٢) ret-008: سطر صافي بعد خصم الفاتورة ──
{
  const inv = { id: 'inv-007', number: 'EC-INV-007', customerId: 'c15', customerName: 'عمرو فؤاد',
    items: [
      { productId: 'p01', productName: 'ديازينون', quantity: 3, unitPrice: 110, total: 330 },
      { productId: 'p02', productName: 'كبريت', quantity: 10, unitPrice: 30, total: 300 },
      { productId: 'p05', productName: 'منظم', quantity: 2, unitPrice: 60, total: 120 }
    ],
    subtotal: 750, discount: 75, total: 675, paid: 0, date: '2026-01-25',
    createdAt: '2026-01-25T10:00:00.000Z', updatedAt: '2026-01-25T10:00:00.000Z' };
  const ret = { id: 'ret-008', invoiceId: 'inv-007', customerId: 'c15', customerName: 'عمرو فؤاد',
    items: [{ productId: 'p01', productName: 'ديازينون', quantity: 1, unitPrice: 110, total: 99 }],
    total: 99, refundAmount: 0, date: '2026-01-26', createdAt: '2026-01-26T15:00:00.000Z' };
  const { m, res, warnings } = await importFile('note2', baseFile({ invoices: [inv], returns: [ret] }));
  eq(res.success, true, '٢ الاستيراد نجح: ' + JSON.stringify(res.message || res.error));
  const joined = warnings.join(' | ');
  ok(!joined.includes('اختلاف إجمالي مستند'), '٢ لا رسالة اختلاف على ret-008: ' + joined);
  const saved = m.db.loadAllData().returns.find((r) => r.id === 'ret-008');
  eq(saved.total, 99, '٢ الصافي 99 زي ما هو');
  eq(saved.discount, 11, '٢ الخصم اتختم 110−99=11');
  eq(saved.items[0].total, 110, '٢ السطر رجع إجمالياً 110 (شكل البرنامج)');
  eq(saved.items[0].discountSharePi, 1100, '٢ حصة الخصم على السطر 1100 قرش');
  // سطح التقارير/الكشف: لا اختلاف بعد التطبيع، ولا على الشكل الخام المخزَّن قديماً
  const d = m.db.loadAllData();
  eq(L.documentTotalMismatches(d).filter((x) => x.id === 'ret-008').length, 0, '٢ لا اختلاف في أسطح العرض بعد الاستيراد');
  eq(L.documentTotalMismatches({ invoices: [inv], returns: [ret] }).filter((x) => x.id === 'ret-008').length, 0,
    '٢ الشكل الخام الصافي المفسَّر بخصم فاتورته مش اختلافاً في العرض');
  // شاهد مضاد: سطر ناقص بلا خصم فاتورة يفضل اختلافاً مسمّى
  const bad = { ...ret, id: 'ret-bad', invoiceId: 'inv-none' };
  eq(L.documentTotalMismatches({ invoices: [inv], returns: [bad] }).filter((x) => x.id === 'ret-bad').length, 1,
    '٢ نقص بلا خصم مفسّر يفضل اختلافاً');
}

// ── ٣) تعديل صنف من الموبايل حامل currentStock ──
// الإثبات العملي على الخادم في sync-api-no-file-access (عزلة قاعدته)؛
// هنا مسار تطبيق الطابور في الواجهة بينزع الصدى كمان لعملية قديمة.
{
  const app = fs.readFileSync(path.resolve('src/store/AppContext.tsx'), 'utf8');
  ok(app.includes('const { currentStock: _cs, id: _pid, createdAt: _ca, updatedAt: _ua, ...fields }'),
    '٣ مسار product.update في الطابور بينزع حقول الصدى المحمية');
  const queueSrc = fs.readFileSync(path.resolve('electron/sync/syncQueue.cjs'), 'utf8');
  ok(queueSrc.includes('echoFields') && queueSrc.includes('hasAllowed'),
    '٣ باب الاستقبال بينزع الصدى لو فيه حقل مشروع، ويرفض المحمي وحده');
}

console.log(`guard-pc-notes-held: ${checks} فحص ناجح`);
process.exit(0);
