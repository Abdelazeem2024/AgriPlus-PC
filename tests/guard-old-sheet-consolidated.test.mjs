/**
 * بنود شيت التحديثات القديمة (كمبيوتر) — تحقق موحّد بقاعدة اليقين:
 * ١) installer فقط: رفع Artifact واحد بالاسم والمسار، وضبط سلبي
 *    بإضافة رفع unpacked بأي اسم/مسار يجب أن يُسقط الفحص.
 * ٢) كلمة سر الأرباح من ٤ في كل المسارات الأربعة (أول تعيين/تغيير/
 *    استرجاع العميل/كود المطوّر): ٣ تُرفض، ٤ تُقبل، «1234» الافتراضية
 *    القديمة تفضل مرفوضة (قرار مالك مفتوح)، والطويلة القديمة تعمل.
 * ٣) كود المطوّر: الشكل بشرطة يُرفض، والصحيح يفتح مرة واحدة.
 *    (محاكاة ٢٠ تاريخًا في guard-1754.)
 * ٤) تكلفة مختومة: كالسيوم بيع 100 وتكلفة مختومة 70 وطبقة أقدم 60
 *    ⇒ الربح 30 بعد الحفظ وإعادة الفتح والتصدير والاستيراد مرتين،
 *    لا 40 بإعادة بناء FIFO. مجهول التكلفة يبقى مجهولًا، والصفر
 *    الصريح هدية معلومة.
 * التسوية (1000−250=750، تعديل 700، حذف 1000) في guard-1762،
 * والضغط المتكرر في audit-write-gate-138، والحرفي/القديم JSON في
 * guard-extra-fields-legacy-import، و✓ بعد التحقق في
 * guard-1767-medium-16-23-old-updates.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, `${m} — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };

// ── ١) installer فقط ──
function installerOnlyViolations(wf) {
  const v = [];
  const uploads = wf.match(/uses:\s*actions\/upload-artifact@/g) || [];
  if (uploads.length !== 1) v.push(`عدد رفع Artifact = ${uploads.length} لا 1`);
  if (!/name:\s*AgriPlus-Windows-installer\s*$/.test(wf.replace(/\r/g, '')) && !wf.includes('name: AgriPlus-Windows-installer')) v.push('اسم الـArtifact مش installer');
  const paths = [...wf.matchAll(/^\s*path:\s*(.+)$/gm)].map((m) => m[1].trim());
  for (const p of paths) if (p !== 'artifacts/*.exe') v.push(`مسار رفع غريب: ${p}`);
  // أي ذكر تنفيذي لـwin-unpacked خارج تعليق
  for (const line of wf.split('\n')) {
    const t = line.trim();
    if (t.startsWith('#')) continue;
    if (/win-unpacked|unpacked/i.test(t)) v.push(`سطر unpacked تنفيذي: ${t}`);
  }
  if (/Compress-Archive/.test(wf)) v.push('Compress-Archive في سير العمل');
  return v;
}
{
  const wf = fs.readFileSync(path.join(process.cwd(), '.github/workflows/build-windows.yml'), 'utf8');
  eq(installerOnlyViolations(wf).length, 0, 'installer فقط: ' + installerOnlyViolations(wf).join('؛ '));
  // ضوابط سلبية: كل طفرة يجب أن تُسقط الفحص
  const mut1 = wf + '\n      - uses: actions/upload-artifact@v4\n        with:\n          name: something-else\n          path: release/win-unpacked/**\n';
  ok(installerOnlyViolations(mut1).length > 0, 'ضبط سلبي: رفع unpacked باسم آخر يُرفض');
  const mut2 = wf.replace('path: artifacts/*.exe', 'path: artifacts/**');
  ok(installerOnlyViolations(mut2).length > 0, 'ضبط سلبي: توسيع مسار الرفع يُرفض');
  const mut3 = wf.replace('name: AgriPlus-Windows-installer', 'name: AgriPlus-Windows-unpacked');
  ok(installerOnlyViolations(mut3).length > 0, 'ضبط سلبي: إعادة تسمية unpacked تُرفض');
  const mut4 = wf.replace('Copy-Item release/*.exe artifacts/', 'Copy-Item release/win-unpacked artifacts/ -Recurse');
  ok(installerOnlyViolations(mut4).length > 0, 'ضبط سلبي: نسخ win-unpacked للـartifacts يُرفض');
}

// ── ٢+٣) كلمة سر الأرباح من ٤ في كل المسارات + كود المطوّر ──
const { db, work } = loadDbModule({ tag: 'old-sheet' });
eq(db.saveAllData(basePayload(), { replaceAll: true }).success, true, 'زرع قاعدة');
{
  eq(db.setProfitPassword('', 'abc').success, false, 'أول تعيين: ٣ تُرفض');
  eq(db.setProfitPassword('', '1234').success, false, 'أول تعيين: 1234 الافتراضية تُرفض');
  const first = db.setProfitPassword('', 'wxyz');
  eq(first.success, true, 'أول تعيين: ٤ تُقبل');
  ok(first.recoveryCode, 'أول تعيين: كود استرجاع ظهر');
  eq(db.verifyProfitPassword('wxyz').valid, true, '٤ تفتح الأرباح');

  eq(db.setProfitPassword('wxyz', 'abc').success, false, 'تغيير: ٣ تُرفض');
  eq(db.verifyProfitPassword('wxyz').valid, true, 'تغيير مرفوض: القديمة تعمل');
  eq(db.setProfitPassword('wxyz', '1234').success, false, 'تغيير: 1234 تُرفض');
  eq(db.setProfitPassword('wxyz', '4321').success, true, 'تغيير: ٤ أخرى تُقبل');
  eq(db.verifyProfitPassword('4321').valid, true, 'الجديدة تفتح');
  eq(db.verifyProfitPassword('wxyz').valid, false, 'القديمة لا تفتح');

  eq(db.resetProfitPasswordWithRecoveryCode(first.recoveryCode, 'abc').success, false, 'استرجاع عميل: ٣ تُرفض');
  eq(db.resetProfitPasswordWithRecoveryCode(first.recoveryCode, '1234').success, false, 'استرجاع عميل: 1234 تُرفض');
  const rec = db.resetProfitPasswordWithRecoveryCode(first.recoveryCode, 'new4');
  eq(rec.success, true, 'استرجاع عميل: ٤ تُقبل بعد رفضين (الكود لم يُستهلك)');
  eq(db.verifyProfitPassword('new4').valid, true, 'كلمة الاسترجاع تفتح');
  eq(db.resetProfitPasswordWithRecoveryCode(first.recoveryCode, 'zzzz').success, false, 'كود الاسترجاع القديم بطل');

  const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const todayCode = db.deriveDeveloperDailyCode(fmt(new Date()));
  eq(db.resetProfitPasswordWithDeveloperCode(todayCode.slice(0, 6) + '-' + todayCode.slice(6), 'dev4').success, false, 'كود مطوّر بشرطة يُرفض');
  eq(db.resetProfitPasswordWithDeveloperCode(todayCode, 'abc').success, false, 'كود مطوّر: ٣ تُرفض');
  eq(db.resetProfitPasswordWithDeveloperCode(todayCode, '1234').success, false, 'كود مطوّر: 1234 تُرفض');
  const dev = db.resetProfitPasswordWithDeveloperCode(todayCode, 'dev4');
  eq(dev.success, true, 'كود مطوّر: ٤ تُقبل (الكود لم يُستهلك بالرفض)');
  eq(db.verifyProfitPassword('dev4').valid, true, 'كلمة كود المطوّر تفتح');
  eq(db.resetProfitPasswordWithDeveloperCode(todayCode, 'zzzz').success, false, 'كود المطوّر لا يُعاد استعماله');

  eq(db.setProfitPassword('dev4', 'long-password-9').success, true, 'طويلة تُقبل');
  eq(db.verifyProfitPassword('long-password-9').valid, true, 'الطويلة تعمل كما هي');
}

// ── ٤) تكلفة مختومة كالسيوم 60/70/100 ──
{
  const OLD = '2026-11-02T09:15:00.000Z';
  const p = basePayload();
  p.products = [{ id: 'ca', name: 'كالسيوم', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 3, category: 'fertilizer', notes: '', createdAt: OLD, updatedAt: OLD }];
  p.invoices = [
    { id: 'inv-ca', number: 'INV-CA-1', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'ca', productName: 'كالسيوم', quantity: 1, unitPrice: 100, total: 100, costAtSale: 70 }],
      subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD },
    { id: 'inv-unknown', number: 'INV-CA-2', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'ca', productName: 'كالسيوم', quantity: 1, unitPrice: 100, total: 100 }],
      subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD },
    { id: 'inv-gift', number: 'INV-CA-3', customerId: 'c1', customerName: 'مزارع تجريبي',
      items: [{ productId: 'ca', productName: 'كالسيوم', quantity: 1, unitPrice: 100, total: 100, costAtSale: 0, costKnownZero: true }],
      subtotal: 100, discount: 0, total: 100, notes: '', date: '2026-11-02', createdAt: OLD, updatedAt: OLD },
  ];
  p.collections = [];
  p.inventoryLayers = [
    { id: 'l-old', productId: 'ca', quantity: 2, unitCost: 60, receiptId: 'r-old', date: '2026-10-01', seq: 1, createdAt: OLD },
    { id: 'l-new', productId: 'ca', quantity: 1, unitCost: 70, receiptId: 'r-new', date: '2026-11-01', seq: 2, createdAt: OLD },
  ];
  p.stockMovements = [];
  const profitOf = (d, id) => {
    const inv = d.invoices.find((i) => i.id === id);
    const item = inv.items[0];
    return item.costAtSale === undefined || item.costAtSale === null ? null : inv.total - item.costAtSale * item.quantity;
  };
  const checkStamped = (d, label) => {
    eq(profitOf(d, 'inv-ca'), 30, `${label}: ربح الكالسيوم 30 لا 40`);
    eq(profitOf(d, 'inv-unknown'), null, `${label}: مجهول التكلفة يبقى مجهولًا`);
    eq(profitOf(d, 'inv-gift'), 100, `${label}: صفر صريح هدية معلومة ربحها 100`);
  };
  eq(db.saveAllData(p, { replaceAll: true }).success, true, 'حفظ الكالسيوم');
  checkStamped(db.loadAllData(), 'بعد الحفظ/إعادة الفتح');
  const file = path.join(work, 'stamped.json');
  eq(db.exportJsonToFile(file, { mode: 'full' }).success, true, 'تصدير كامل');
  const CONFIRM = { destructiveConfirmed: true, sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true };
  eq(db.importJsonFromFile(file, CONFIRM).success, true, 'استيراد أول');
  checkStamped(db.loadAllData(), 'بعد الاستيراد');
  eq(db.importJsonFromFile(file, CONFIRM).success, true, 'استيراد ثانٍ لنفس الملف');
  const after = db.loadAllData();
  checkStamped(after, 'بعد الاستيراد الثاني');
  eq(after.invoices.length, 3, 'استيراد مرتين استبدال لا ازدواج');
}

console.log(`guard-old-sheet-consolidated: ${checks} فحص ناجح`);
