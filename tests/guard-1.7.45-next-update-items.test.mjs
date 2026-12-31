// حارس 1.7.45 (بنود التحديث القادم المسجلة): عدّاد التجريبي في كل حالة،
// «آخر سعر شراء»، وعدم إعادة تسعير تقدير بيع العجز عند تعديل نفس اليوم.
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import esbuild from 'esbuild';
const ROOT = process.cwd();
const bundle = async (rel, name) => {
  const out = path.join(os.tmpdir(), `${name}-${process.pid}.mjs`);
  esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, rel))};`, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  const m = await import(out); fs.unlinkSync(out); return m;
};
const lic = await bundle('src/lib/licenseUi.ts', 'lic145');
const acc = await bundle('src/lib/accounting.ts', 'acc145');
let n = 0; const eq = (a, b, m) => { assert.equal(a, b, m); n++; };
const ok = (c, m) => { assert.ok(c, m); n++; };
const DAY = 86400000, iso = (d) => new Date(Date.now() + d * DAY).toISOString();

// كل حالات الترخيص من مصدر واحد
eq(lic.licenseBadge({ activated: false, trialDaysLeft: 30 }).label, 'متبقي 30 يوم تجريبي', 'بداية التجربة 30');
eq(lic.licenseBadge({ activated: false, trialDaysLeft: 29 }).label, 'متبقي 29 يوم تجريبي', 'تنقص يوميًا');
eq(lic.licenseBadge({ activated: false, trialDaysLeft: 1 }).label, 'متبقي 1 يوم تجريبي', 'آخر يوم');
ok(lic.licenseBadge({ activated: false, trialDaysLeft: 0 }).label.includes('انتهت الفترة التجريبية'), 'منتهية صريحة لا تختفي');
eq(lic.licenseBadge({ activated: true, type: 'permanent', licenseValid: true, trialDaysLeft: 999 }).show, false, 'دائم: لا شارة ولا 999');
eq(lic.licenseBadge({ activated: true, type: 'yearly', licenseValid: true, trialDaysLeft: 300, expiresAt: iso(300) }).show, false, 'سنوي سارٍ: مؤشر الانتهاء وحده');
const days7 = lic.licenseBadge({ activated: true, type: 'temporary', licenseValid: true, trialDaysLeft: 7, expiresAt: iso(7) });
ok(days7.label.includes('متبقي 7 يوم'), 'DAYS7 بأيام حقيقية');
const daysLong = lic.licenseBadge({ activated: true, type: 'temporary', licenseValid: true, trialDaysLeft: 1500, expiresAt: iso(1500) });
ok(daysLong.label.includes('1500') && !daysLong.label.includes('999'), 'مدة أطول من 999 تظهر برقمها الحقيقي');
ok(lic.licenseBadge({ activated: true, type: 'temporary', licenseValid: true, trialDaysLeft: 0, expiresAt: null }).label.includes('انتهى'), 'مؤقت بلا تاريخ نهاية: منتهٍ صريح');
ok(lic.licenseBadge({ activated: true, type: 'yearly', licenseValid: false, trialDaysLeft: 0 }).label.includes('انتهى الترخيص السنوي'), 'سنوي منتهٍ لا يختفي (حالة لقطة المالك)');
ok(lic.licenseBadge({ activated: true, type: 'permanent', licenseValid: false, trialDaysLeft: 0 }).show, true, 'مفعّل غير متحقق على الجهاز: شارة ظاهرة');

ok(lic.licenseBadge({ activated: true, type: 'yearly', state: 'needs_reactivation', licenseValid: false, trialDaysLeft: 200, expiresAt: iso(200) }).label.includes('يحتاج تأكيدًا'), 'مهلة إعادة التفعيل ليست انتهاءً');
ok(lic.licenseBadge({ activated: true, type: 'permanent', state: 'tampered', licenseValid: false, trialDaysLeft: 999 }).label.includes('سلامة ملفات'), 'tampered لا يوجّه لطلب كود');
// الشاشتان من نفس المصدر
const dash = fs.readFileSync(path.join(ROOT, 'src/pages/Dashboard.tsx'), 'utf8');
const top = fs.readFileSync(path.join(ROOT, 'src/components/TopBar.tsx'), 'utf8');
ok(!dash.includes('licenseBadge(') && !dash.includes('data-trial-countdown'), 'لا تكرار لرسالة الترخيص في الرئيسية');
ok(top.includes('licenseBadge(') && top.includes('badge.label'), 'الهيدر من licenseBadge');

// «آخر سعر شراء» على بطاقة الصنف والمساعد؛ عمود الاستلام الفعلي وسجل التدقيق التاريخي كما هما
const prod = fs.readFileSync(path.join(ROOT, 'src/pages/Products.tsx'), 'utf8');
ok(prod.includes('آخر سعر شراء') && !prod.includes('سعر الشراء الافتراضي'), 'بطاقة الصنف: آخر سعر شراء');
ok(fs.readFileSync(path.join(ROOT, 'src/lib/ai/queryExecutor.ts'), 'utf8').includes("label: 'آخر سعر شراء'"), 'المساعد: آخر سعر شراء');

// بيع عجز بالأرقام: مخزون صفر، بيع 2 بسعر شراء وقت البيع 50 ⇒ تقدير 50؛
// تغيّر السعر إلى 70 ثم تعديل نفس اليوم: التقدير المسترجع من السطر الأصلي 50 لا 70.
const sale = acc.consumeFifoLayers([], 'p1', 2, 50, { atSaleTime: true });
eq(sale.averageCost, 50, 'تقدير وقت البيع 50'); eq(sale.costEstimated, true, 'موسوم تقديري'); eq(sale.shortfall, 2, 'عجز 2');
const priorLine = { productId: 'p1', quantity: 2, costAtSale: sale.averageCost, costEstimated: true, stockShortfall: 2, consumedLayers: [] };
const seg = acc.returnSegmentsForLine(priorLine, 0, '2026-12-20').find(s => s.shortfall);
eq(seg.unitCost, 50, 'تقدير الوحدة المسترجع 50 رغم أن سعر اليوم 70');
const edited = acc.consumeFifoLayers([], 'p1', 2, seg.unitCost, { atSaleTime: true });
eq(edited.averageCost, 50, 'بعد التعديل يبقى 50 (كان سيصير 70 بسعر اليوم)');
const ctx = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
ok(ctx.includes('priorEstimate') && ctx.includes('priorShortfall') && ctx.includes('todayPrice'), 'الأصلي بتقديره والزيادة بسعر اليوم (مزج مرجّح)');
// زيادة كمية نفس اليوم: عجز أصلي 2@50 + وحدة جديدة بسعر 70 ⇒ متوسط العجز (100+70)/3
const blended = acc.consumeFifoLayers([], 'p1', 3, (2*50+70)/3, { atSaleTime: true });
eq(Math.round(blended.averageCost*100)/100, 56.67, 'زيادة العجز بسعر اليوم لا بسعر الأمس');
// قرار المالك (خصوصية): لا بطاقة/نص لصافي الربح على الرئيسية، ويبقى في الأرباح والتقارير.
ok(!dash.includes('صافي الربح'), 'الرئيسية: لا نص صافي الربح');
ok(!dash.includes('profitAll') && !dash.includes('getProfitSummary') && !dash.includes('netProfit'), 'الرئيسية: لا حساب/عرض لصافي الربح');
ok(dash.includes("label: 'المصروفات'") && dash.includes('expensesAll.total'), 'بطاقة المصروفات باقية على الرئيسية');
const profits = fs.readFileSync(path.join(ROOT, 'src/pages/Profits.tsx'), 'utf8');
const reports = fs.readFileSync(path.join(ROOT, 'src/pages/Reports.tsx'), 'utf8');
ok(profits.includes('صافي الربح'), 'صفحة الأرباح: صافي الربح باقٍ');
ok(reports.includes('صافي الربح بعد المصروفات') && reports.includes('periodProfitSummary.netProfit'), 'التقارير: صافي الربح بعد المصروفات باقٍ بقيمته');
console.log(`guard-1.7.45-next-update-items: ${n} checks passed`);
