/**
 * 1.7.62 — قرار المالك 2026-12-29: «تسوية عميل» أعلى صفحة العملاء.
 * أرقام محسوبة بالإيد: عميل عليه 1000 (بيع 5×200 بتكلفة 100 ⇒ ربح 500).
 *  تسوية 250 ⇒ الرصيد 750 · تعديلها لـ300 ⇒ 700 · حذفها ⇒ 1000 بالضبط.
 *  الخزينة (التحصيلات) والمخزون والربح لا يتحركون في أي خطوة.
 *  صفر/سالب/بلا عميل مرفوضة · أكبر من الرصيد بتحذير مسمّى بالمبلغين وتأكيد.
 *  تصدير كامل + متدفق + استيراد: التسوية تدور كما هي، وملف قديم بلا القسم
 *  يُبقي تسويات الجهاز، والقسم الفارغ الصريح يستبدل بفارغ، والحفظ التفاضلي
 *  والأرشيف الكامل يدورانها، والأرشفة السنوية تطويها في الرصيد الافتتاحي بالقرش.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, m + ` — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const DAY = '2026-12-01';
const balance = (d) => Math.round((
  d.customers[0].openingBalance
  + d.invoices.reduce((s, i) => s + i.total, 0)
  - d.collections.reduce((s, c) => s + c.amount, 0)
  - (d.customerSettlements || []).reduce((s, x) => s + x.amount, 0)
  - d.returns.filter(r => !r.cancelled).reduce((s, r) => s + r.total - (r.refundAmount || 0), 0)
) * 100) / 100;
const profit = (d) => d.invoices.reduce((s, i) => s + i.total - i.items.reduce((x, it) => x + it.quantity * (it.costAtSale || 0), 0), 0);

// ── الشاشة: الزر بالاسم الحرفي وحارس الإرسال المزدوج ──
{
  const customersSrc = fs.readFileSync('src/pages/Customers.tsx', 'utf8');
  ok(customersSrc.includes('تسوية عميل'), 'زر «تسوية عميل» في صفحة العملاء');
  const modalSrc = fs.readFileSync('src/components/CustomerSettlementModal.tsx', 'utf8');
  ok(modalSrc.includes("submitWrite('customerSettlement'"), 'حارس إرسال مزدوج في نافذة التسوية');
  ok(modalSrc.includes('SearchSelect'), 'بحث ذكي باختيار صريح');
  ok(modalSrc.includes('data-settlement-preview'), 'معاينة الرصيد قبل/بعد');
  const stmtSrc = fs.readFileSync('src/pages/CustomerStatement.tsx', 'utf8');
  ok(stmtSrc.includes("desc: 'تسوية عميل'"), 'سطر التسوية في كشف الحساب (شاشة وطباعة وPDF من نفس الصفوف)');
}

// ── المتجر: الأرقام ──
{
  const seed = {
    customers: [{ id: 'c1', name: 'أحمد محمد', phone: '0100', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }],
    representatives: [],
    products: [{ id: 'p1', name: 'مبيد', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 200, minStock: 0, currentStock: 10, category: 'insecticide', notes: '', createdAt: DAY, updatedAt: DAY }],
    invoices: [], collections: [], customerSettlements: [], returns: [],
    stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
    openingInventoryDocs: [], openingInventoryAdjustments: [], expenses: [], auditLogs: [], trialStart: DAY,
    inventoryLayers: [{ id: 'L1', productId: 'p1', quantity: 10, unitCost: 100, receiptId: 'R0', date: '2026-11-01', seq: 1, createdAt: DAY }],
    settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
    license: { activated: false, type: 'trial', machineId: '', state: 'trial', canWrite: true }
  };
  const h = await mountAppProvider({ initialData: seed }); await h.settle(80);
  eq(await h.ctx().addInvoice({ customerId: 'c1', customerName: 'أحمد محمد', items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitPrice: 200, total: 1000 }], subtotal: 1000, discount: 0, total: 1000, notes: '', date: '2026-12-02' }, 0), true, 'بيع 5×200');
  await h.settle(80);
  let d = h.ctx().data;
  eq(balance(d), 1000, 'الرصيد قبل التسوية 1000');
  eq(profit(d), 500, 'الربح قبل التسوية 500');
  eq(d.products[0].currentStock, 5, 'المخزون قبل التسوية 5');

  // رفض: بلا عميل / صفر / سالب
  eq(await h.ctx().addCustomerSettlement({ customerId: '', customerName: '', amount: 10, date: DAY, notes: '' }), false, 'بلا عميل مرفوضة');
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد محمد', amount: 0, date: DAY, notes: '' }), false, 'صفر مرفوضة');
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد محمد', amount: -50, date: DAY, notes: '' }), false, 'سالب مرفوضة');
  await h.settle(50);
  eq((h.ctx().data.customerSettlements || []).length, 0, 'لا تسوية اتحفظت من الرفض');

  // تسوية 250 ⇒ 750
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد محمد', amount: 250, date: '2026-12-03', notes: 'خصم اتفاق' }), true, 'تسوية 250');
  await h.settle(80);
  d = h.ctx().data;
  eq(balance(d), 750, '1000 − 250 = 750');
  eq(d.collections.length, 0, 'الخزينة لم تُمس (لا تحصيل)');
  eq(d.products[0].currentStock, 5, 'المخزون لم يُمس');
  eq(profit(d), 500, 'ربح الفاتورة القديمة لم يُمس');
  eq(d.expenses.length, 0, 'ليست مصروفاً');
  const settId = d.customerSettlements[0].id;
  const auditCreate = (d.auditLogs || []).find(a => a.entity === 'customer_settlement' && a.action === 'create');
  ok(auditCreate && /قبل: الرصيد 1000/.test(auditCreate.details) && /بعد: الرصيد 750/.test(auditCreate.details), 'تدقيق إنشاء بقبل/بعد ' + JSON.stringify(auditCreate));

  // تعديل 300 ⇒ 700
  eq(await h.ctx().updateCustomerSettlement(settId, { amount: 300, date: '2026-12-03', notes: 'خصم اتفاق' }), true, 'تعديل التسوية لـ300');
  await h.settle(80);
  d = h.ctx().data;
  eq(balance(d), 700, '1000 − 300 = 700');
  const auditUpdate = (d.auditLogs || []).find(a => a.entity === 'customer_settlement' && a.action === 'update');
  ok(auditUpdate && /قبل:/.test(auditUpdate.details) && /بعد:/.test(auditUpdate.details), 'تدقيق تعديل بقبل/بعد');

  // حذف ⇒ 1000 بالضبط
  eq(await h.ctx().deleteCustomerSettlement(settId), true, 'حذف التسوية');
  await h.settle(80);
  d = h.ctx().data;
  eq(balance(d), 1000, 'الحذف رجّع الرصيد 1000 بالضبط');
  eq((d.customerSettlements || []).length, 0, 'المستند اتحذف');

  // أكبر من الرصيد: تحذير مسمّى بالمبلغين + تأكيد صريح
  const confirmsBefore = h.confirms.length;
  eq(await h.ctx().addCustomerSettlement({ customerId: 'c1', customerName: 'أحمد محمد', amount: 1200, date: '2026-12-04', notes: '' }), true, 'تسوية أكبر من الرصيد بعد التأكيد');
  await h.settle(80);
  const overMsg = h.confirms.slice(confirmsBefore).join('\n');
  ok(overMsg.includes('أحمد محمد') && overMsg.includes('1,200') && overMsg.includes('1,000'), 'تحذير التجاوز يسمّي العميل والمبلغين: ' + overMsg);
  eq(balance(h.ctx().data), -200, 'الرصيد بعد تجاوز مؤكد = 200 لصالحه');

  // إعادة التسمية تصل لمستند التسوية، وحذف العميل صاحب التسوية مرفوض.
  eq(await h.ctx().updateCustomer('c1', { name: 'أحمد محمد الجديد' }), true, 'إعادة تسمية العميل');
  await h.settle(80);
  eq(h.ctx().data.customerSettlements[0].customerName, 'أحمد محمد الجديد', 'اسم التسوية اتحدّث مع العميل');
  eq(await h.ctx().deleteCustomer('c1'), false, 'حذف عميل له تسوية مرفوض');
  ok(h.alerts.some(m => String(m).includes('تسوية')), 'رفض حذف العميل يسمّي التسوية: ' + h.alerts.join(' | '));
}

// ── القاعدة: حفظ/تصدير كامل ومتدفق/استيراد/ملف قديم/أرشفة ──
{
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'guard-1762' });
  const payload = basePayload({
    customerSettlements: [{ id: 'st1', customerId: 'c1', customerName: 'مزارع تجريبي', amount: 50, date: '2026-11-03', notes: 'تسوية', createdAt: '2026-11-03T09:00:00.000Z', updatedAt: '2026-11-03T09:00:00.000Z' }]
  });
  let res = db.saveAllData(payload, { replaceAll: true, internal: true });
  ok(res.success, 'حفظ فيه تسوية ' + JSON.stringify(res).slice(0, 300));
  let loaded = db.loadAllData();
  eq((loaded.customerSettlements || []).length, 1, 'التسوية رجعت من القاعدة');
  eq(loaded.customerSettlements[0].amount, 50, 'مبلغ التسوية 50');

  // تصدير كامل (غير متدفق) يشملها
  const full = JSON.parse(db.exportJson({ mode: 'full' }));
  eq((full.customerSettlements || []).length, 1, 'التصدير الكامل يشمل التسويات');
  // تصدير متدفق لملف يشملها، واستيراده يدورها
  const file = path.join(work, 'streamed.json');
  res = db.exportJsonToFile(file, { mode: 'full' });
  ok(res.success, 'تصدير متدفق ' + JSON.stringify(res).slice(0, 200));
  ok(fs.readFileSync(file, 'utf8').includes('"customerSettlements"'), 'الملف المتدفق فيه قسم التسويات');
  res = db.importJsonFromFile(file, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'استيراد الملف المتدفق ' + JSON.stringify(res).slice(0, 300));
  loaded = db.loadAllData();
  eq((loaded.customerSettlements || []).length, 1, 'التسوية بعد دورة الاستيراد');
  eq(loaded.customerSettlements[0].id, 'st1', 'نفس التسوية بالمعرّف');

  // ملف قديم بلا قسم التسويات: يُبقي تسويات الجهاز (لا يمسحها)
  const oldPayload = basePayload({});
  delete oldPayload.customerSettlements;
  const oldFile = path.join(work, 'old.json');
  fs.writeFileSync(oldFile, JSON.stringify(oldPayload));
  res = db.importJsonFromFile(oldFile, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'استيراد ملف قديم بلا تسويات ' + JSON.stringify(res).slice(0, 300));
  loaded = db.loadAllData();
  eq((loaded.customerSettlements || []).length, 1, 'ملف قديم لم يمسح تسويات الجهاز');

  // التصدير المنقح يبقي التسوية (ليست تكلفة/سراً)، وقسم فارغ صريح يستبدل بفارغ.
  const sanitized = JSON.parse(db.exportJson({ mode: 'sanitized' }));
  eq((sanitized.customerSettlements || []).length, 1, 'التصدير المنقح يشمل التسويات');
  eq(sanitized.customerSettlements[0].amount, 50, 'مبلغ التسوية في المنقح 50');
  const emptyFile = path.join(work, 'empty-settlements.json');
  fs.writeFileSync(emptyFile, JSON.stringify(basePayload({ customerSettlements: [] })));
  res = db.importJsonFromFile(emptyFile, { destructiveConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  ok(res.success, 'استيراد قسم تسويات فارغ صريح ' + JSON.stringify(res).slice(0, 300));
  eq((db.loadAllData().customerSettlements || []).length, 0, 'القسم الفارغ الصريح استبدل بفارغ');

  // الحفظ التفاضلي الحقيقي: إنشاء ثم تعديل ثم حذف ثم إعادة إنشاء للأرشيف.
  const deltaSave = (upsert, deleteIds, total) => {
    const current = db.loadAllData();
    return db.saveAllData({
      __delta: {
        tables: { customerSettlements: { upsert, deleteIds, total } },
        settings: current.settings, license: current.license, trialStart: current.trialStart,
        moneyMarks: current.moneyMarks
      }
    });
  };
  const settlementRow = (amount) => ({
    id: 'st1', customerId: 'c1', customerName: 'مزارع تجريبي', amount,
    date: '2026-11-03', notes: 'تسوية', createdAt: '2026-11-03T09:00:00.000Z',
    updatedAt: '2026-11-03T09:00:00.000Z'
  });
  res = deltaSave([settlementRow(50)], [], 1);
  ok(res.success, 'إنشاء تسوية بالحفظ التفاضلي ' + JSON.stringify(res).slice(0, 300));
  eq(db.loadAllData().customerSettlements[0].amount, 50, 'التفاضلي أنشأ 50');
  res = deltaSave([settlementRow(60)], [], 1);
  ok(res.success, 'تعديل تسوية بالحفظ التفاضلي ' + JSON.stringify(res).slice(0, 300));
  eq(db.loadAllData().customerSettlements[0].amount, 60, 'التفاضلي عدّل إلى 60');

  // أرشيف .agpbackup كامل: إنشاء ومعاينة، حذف تفاضلي، ثم استعادة ترجع التسوية.
  const archiveCtx = {
    dbMod: db,
    licenseMod: { getMachineId: () => 'guard-1762-machine' },
    userDataDir: userData,
    appVersion: '1.7.62'
  };
  const archivePath = path.join(work, 'settlement-full.agpbackup');
  const createdArchive = await backupArchive.createBackupArchive(archiveCtx, {
    destFilePath: archivePath, reason: 'guard-1762'
  });
  ok(createdArchive && createdArchive.success !== false && fs.existsSync(archivePath),
    'إنشاء أرشيف كامل فيه تسوية ' + JSON.stringify(createdArchive).slice(0, 300));
  eq(createdArchive.manifest?.tableCounts?.customerSettlements, 1, 'مانيفست الأرشيف يعدّ التسوية');
  eq(createdArchive.manifest?.financialSummary?.totalSettlements, 60, 'ملخص الأرشيف المالي فيه إجمالي التسويات 60');
  const inspectedArchive = await backupArchive.inspectBackupArchive(archiveCtx, archivePath, '', true);
  ok(inspectedArchive && inspectedArchive.success !== false,
    'معاينة الأرشيف الكامل ' + JSON.stringify(inspectedArchive).slice(0, 300));
  eq(inspectedArchive.tableCounts?.customerSettlements, 1, 'معاينة الأرشيف تعدّ التسوية');
  eq(inspectedArchive.financialSummary?.totalSettlements, 60, 'معاينة الأرشيف تعرض إجمالي التسويات 60');
  res = deltaSave([], ['st1'], 0);
  ok(res.success, 'حذف تسوية بالحفظ التفاضلي ' + JSON.stringify(res).slice(0, 300));
  eq((db.loadAllData().customerSettlements || []).length, 0, 'التفاضلي حذف التسوية من SQLite');
  const restoredArchive = await backupArchive.restoreBackupArchive(archiveCtx, {
    filePath: archivePath, password: '', backupBeforeRestore: false
  });
  ok(restoredArchive && restoredArchive.success === true,
    'استعادة الأرشيف الكامل ' + JSON.stringify(restoredArchive).slice(0, 300));
  loaded = db.loadAllData();
  eq((loaded.customerSettlements || []).length, 1, 'استعادة الأرشيف رجّعت التسوية');
  eq(loaded.customerSettlements[0].amount, 60, 'التسوية المستعادة 60');

  // أرشفة سنوية: فاتورة 300 − تحصيل 100 − تسوية 60 قبل 2027 ⇒ صافي 140 مطوي
  const preview = db.archivePreview(2027);
  eq(preview.customerSettlements, 1, 'معاينة الأرشفة تعدّ التسوية');
  res = db.archiveOldYears(2027, { confirmed: true });
  ok(res.success, 'أرشفة ' + JSON.stringify(res).slice(0, 300));
  loaded = db.loadAllData();
  eq((loaded.customerSettlements || []).length, 0, 'التسوية اتأرشفت من القاعدة الحية');
  // صافي العميل قبل الأرشفة: 0 + 300 − 100 − 50 = 150 ⇒ الافتتاحي بعد الطي 150
  eq(loaded.customers[0].openingBalance, 140, 'الطي في الافتتاحي: 300 − 100 − 60 = 140');
}

console.log(`guard-1762 customer settlement: ${checks} checks passed`);
process.exit(0);
