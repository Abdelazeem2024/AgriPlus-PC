/**
 * المرحلة 1 — البند 3: حفظ خزّن رقماً غير الذي وصله يُنبّه المحل في شريطه.
 *
 * العيب: الحفظ يخزّن أحياناً غير ما جاءه (بنود لم تتغيّر، صف مجمَّد، شاشة قديمة)، ولا يعلم المحل
 * شيئاً: الرقم المخزَّن هو الذي يُطبع ويُحاسب عليه. الإصلاح: التنبيه يصل إلى شريط المحل نفسه،
 * ويحمل رقم الفاتورة والرقمين، ولا يظهر في حفظ عادي لم يخالف فيه المخزَّن ما وصل.
 *
 * كل حالات «مخالف» هنا تمرّ على قاعدة البيانات الحقيقية: dbSave في الحزمة يمرّر الحمولة إلى
 * saveAllData، فالعلم بأن الرقم اختلف يأتي من الحفظ لا من وهم في الاختبار.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 3: تنبيه الشريط عندما يخزّن الحفظ رقماً غير الذي وصله ===\n');

const ITEMS = [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 }];
const CUSTOMER = { id: 'c1', name: 'مزارع تجريبي', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z' };

function invoiceAt(total, subtotal) {
  return {
    id: 'i1', number: 'INV-261209-0001', customerId: 'c1', customerName: 'مزارع تجريبي',
    items: ITEMS, subtotal, discount: 0, total, notes: '', date: '2026-12-09',
    createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z'
  };
}

/** قاعدة تحمل 300/300، وشاشة تحمل نسخة قديمة من الفاتورة بمجموع فرعي آخر. */
async function mountOnRealDb(tag, screenSubtotal) {
  const { db } = loadDbModule({ tag });
  // القاعدة تُهيَّأ بنفس ما تحمله الشاشة: بلا تحصيلات وطبقات مخزون، فلا حذف في هذه الجداول
  // (البند 3 يقيس تنبيه الرقم المخزَّن، لا حذف صفوف).
  assert.equal(db.saveAllData(basePayload({ invoices: [invoiceAt(300, 300)], collections: [], stockMovements: [], inventoryLayers: [] }), { replaceAll: true }).success, true, 'تهيئة القاعدة فشلت');
  const bundlePath = await buildAppContextBundle();
  const h = await mountAppProvider({
    bundlePath,
    initialData: {
      customers: [CUSTOMER], representatives: [],
      products: [{ id: 'p1', name: 'مبيد تجريبي', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 2, category: 'insecticide', notes: '', createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z' }],
      invoices: [invoiceAt(screenSubtotal, screenSubtotal)],
      collections: [], returns: [], stockReceipts: [], inventoryLayers: [], representativeReturns: [],
      payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
      license: { activated: false, type: 'trial', machineId: '' },
      auditLogs: [], trialStart: '2026-12-09T09:00:00.000Z'
    },
    dbSave: (payload) => db.saveAllData(payload)
  });
  return { db, h };
}

await test('3أ) حفظ خزّن 250 والشاشة أرسلت 230: التنبيه يصل إلى شريط المحل بالرقمين', async () => {
  const { db, h } = await mountOnRealDb('p1i3a', 280);
  const ok = await h.ctx().updateInvoice('i1', { discount: 50 });
  await h.settle(500);
  assert.equal(ok, true, 'التعديل لم يُقبل: ' + h.ctx().saveError);
  const stored = db.loadAllData().invoices.find((i) => i.id === 'i1');
  assert.equal(Number(stored.total), 250, 'القاعدة لم تخزّن 250 بل ' + stored.total);
  const notice = h.ctx().saveNotice;
  assert.ok(notice, 'الشريط بقي صامتاً والقاعدة خزّنت 250 بدل 230 الذي وصلها');
  assert.match(String(notice), /INV-261209-0001/, 'التنبيه لا يسمّي رقم الفاتورة: ' + notice);
  assert.match(String(notice), /230/, 'التنبيه لا يقول ما وصل الحفظ: ' + notice);
  assert.match(String(notice), /250/, 'التنبيه لا يقول ما خُزّن: ' + notice);
});

await test('3ب) حفظ عادي لم يخالف فيه المخزَّن ما وصل: الشريط صامت', async () => {
  const { db, h } = await mountOnRealDb('p1i3b', 300);
  const ok = await h.ctx().updateInvoice('i1', { discount: 50 });
  await h.settle(500);
  assert.equal(ok, true, 'التعديل لم يُقبل: ' + h.ctx().saveError);
  const stored = db.loadAllData().invoices.find((i) => i.id === 'i1');
  assert.equal(Number(stored.total), 250, 'القاعدة لم تخزّن 250 بل ' + stored.total);
  assert.equal(h.ctx().saveNotice, null, 'تنبيه ظهر في حفظ عادي: ' + h.ctx().saveNotice);
});

await test('3ج) نص التنبيه بلا معرّف داخلي وبلا رمز لاتيني، والحفظ نجح فعلاً', async () => {
  const { db, h } = await mountOnRealDb('p1i3c', 280);
  await h.ctx().updateInvoice('i1', { discount: 50 });
  await h.settle(500);
  const notice = String(h.ctx().saveNotice || '');
  assert.ok(notice.length > 0, 'لا تنبيه');
  assert.doesNotMatch(notice, /\bi1\b/, 'التنبيه يحمل معرّف الصف: ' + notice);
  assert.doesNotMatch(notice, /[A-Z_]{3,}\d|ERR_|AG-P1/, 'التنبيه يحمل رمزاً لاتينياً: ' + notice);
  assert.equal(Number(db.loadAllData().invoices.find((i) => i.id === 'i1').total), 250, 'الحفظ لم يقع');
  assert.equal(h.ctx().data.invoices.find((i) => i.id === 'i1').total, 230, 'الشاشة لم تعرض ما أرسلته');
});

await test('3د) الشريط هو الذي يعرض التنبيه، لا قيمة مُرجَعة لنداء واحد', async () => {
  // التنبيه يُقرأ من سياق التطبيق — وهو المصدر الوحيد الذي يرسمه شريط التخطيط.
  const layout = fs.readFileSync('src/components/Layout.tsx', 'utf8');
  assert.match(layout, /\{saveNotice && \(/, 'شريط التخطيط لا يرسم saveNotice');
  const { h } = await mountOnRealDb('p1i3d', 280);
  const returned = await h.ctx().updateInvoice('i1', { discount: 50 });
  await h.settle(500);
  assert.equal(returned, true, 'نداء التعديل لم ينجح');
  assert.ok(h.ctx().saveNotice, 'التنبيه لم يصل إلى سياق الشاشة (الشريط يرسم هذا الحقل وحده)');
});

await test('3هـ) فتح فاتورة وحفظها بلا تغيير: لا سطر تدقيق يقول إنها عُدّلت', async () => {
  const { h } = await mountOnRealDb('p1i3e', 300);
  const updates = () => h.ctx().data.auditLogs.filter((l) => l.action === 'update' && l.entity === 'invoice').length;
  const before = updates();
  // الحفظ بلا أي تغيير من مسار «بيانات الفاتورة»
  assert.equal(await h.ctx().updateInvoice('i1', {}), true, 'الحفظ بلا تغيير لم يُقبل');
  await h.settle(400);
  assert.equal(updates(), before, 'سطر «تعديل بيانات الفاتورة (20 ← 20)» كُتب لحفظ لم يغيّر شيئاً: ' +
    JSON.stringify(h.ctx().data.auditLogs.filter((l) => l.action === 'update' && l.entity === 'invoice').map((l) => l.details)));
  // ونفس الحفظ من مسار «البنود» ببنود مطابقة كما هي — لا سطر تدقيق ولا حركة مخزون
  const movementsBefore = h.ctx().data.stockMovements.length;
  assert.equal(await h.ctx().updateInvoice('i1', { items: ITEMS }), true, 'حفظ البنود كما هي لم يُقبل: ' + h.ctx().saveError);
  await h.settle(400);
  assert.equal(updates(), before, 'سطر «تعديل بنود (20 ← 20)» كُتب لبنود لم تتغيّر');
  assert.equal(h.ctx().data.stockMovements.length, movementsBefore,
    'فاتورة لم تُمَسّ كتبت ' + (h.ctx().data.stockMovements.length - movementsBefore) + ' حركة مخزون');
});

await test('3و) تعديل فعلي ما زال يكتب سطره (الكتم لم يصر أعمى)', async () => {
  const { h } = await mountOnRealDb('p1i3f', 300);
  const before = h.ctx().data.auditLogs.filter((l) => l.action === 'update' && l.entity === 'invoice').length;
  assert.equal(await h.ctx().updateInvoice('i1', { discount: 50 }), true, 'تعديل الخصم لم يُقبل');
  await h.settle(400);
  const rows = h.ctx().data.auditLogs.filter((l) => l.action === 'update' && l.entity === 'invoice');
  assert.equal(rows.length, before + 1, 'تعديل فعلي لم يكتب سطر تدقيق');
  assert.match(String(rows[rows.length - 1].details), /← 250/, 'السطر لا يحمل الرقم المخزَّن: ' + rows[rows.length - 1].details);
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
