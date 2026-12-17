/**
 * س2 (د) — الإقرار حقيقي لا نص: الشاشة تقرأ `needsDestructiveConfirmation`، تسأل المحل بعدد
 * الصفوف لكل جدول، وبموافقته تعيد الحفظ بإقرار صريح فيعدّي؛ وبرفضه لا يُكتب شيء.
 *
 * العيب الذي أغلق هذا الاختبار: الرسالة كانت تقول «أكّد المسح من الشاشة» ولا شيء في `src` يقرأ
 * العلم، ولا خيار إقرار في `saveAllData` — فحذف جماعي مشروع بقي مقفولاً بلا طريق.
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== س2 (د): إقرار الحذف الواسع في الشاشة ===\n');

const REFUSAL = {
  success: false,
  needsDestructiveConfirmation: true,
  removal: { invoices: 50, collections: 3 },
  error: 'هذا الحفظ سيمسح ٥٣ صفاً من بيانات المحل (٥٠ من ٢٠٠ فواتير، ٣ من ٥ تحصيلات) ولم يُطلب ذلك صراحةً. لم يُكتب شيء.'
};

const CUSTOMER = {
  id: 'c-new', name: 'مزارع جديد', phone: '', address: '', region: '', notes: '',
  status: 'active', openingBalance: 0
};

/** يشغّل الشاشة بسكربت حفظ يرفض أول مرة (حذف واسع) ثم ينجح، ويسجّل ما وصله. */
async function mountWithRefusal(tag, confirmAnswer) {
  const bundlePath = await buildAppContextBundle();
  const seen = [];
  const h = await mountAppProvider({
    bundlePath,
    dbSave: async (payload, options) => {
      seen.push({ options: options || null, invoices: (payload.invoices || []).length });
      if (seen.length === 1) return { ...REFUSAL };
      return { success: true };
    }
  });
  h.env.win.electronAPI.showConfirmSync = (m) => { h.alerts.push('CONFIRM: ' + String(m)); return confirmAnswer; };
  await h.settle(60);
  return { h, seen, tag };
}

try {
  await test('س2و.1 الحوار يسمّي العدد لكل جدول، والموافقة تعيد الحفظ بإقرار صريح', async () => {
    const { h, seen } = await mountWithRefusal('wdc-yes', true);
    const ok = await h.ctx().addCustomer(CUSTOMER);
    await h.settle(200);
    assert.equal(ok, true, 'الحفظ بعد الإقرار لم ينجح: ' + h.ctx().saveError);
    const question = h.alerts.find((a) => String(a).startsWith('CONFIRM: '));
    assert.ok(question, 'ما فيش حوار إقرار أصلاً');
    assert.match(question, /50/, 'الحوار لا يذكر عدد الفواتير: ' + question);
    assert.match(question, /فواتير/, 'الحوار لا يسمّي الجدول: ' + question);
    assert.match(question, /تحصيل/, 'الحوار لا يذكر التحصيلات: ' + question);
    assert.ok(seen.length >= 2, 'الحفظ لم يُعَد بعد الإقرار (' + seen.length + ' محاولة)');
    assert.equal(seen[1].options && seen[1].options.destructiveConfirmed, true,
      'الإعادة لم تحمل إقراراً صريحاً: ' + JSON.stringify(seen[1].options));
    // ما بعد الإعادة حفظ عادي (سطر التدقيق) ولا يحمل إقراراً ولا يُسأل عنه المحل مرة أخرى.
    assert.deepEqual(seen.slice(2).filter((c) => c.options && c.options.destructiveConfirmed), [],
      'إقرار تكرّر بعد نجاح الحفظ: ' + JSON.stringify(seen.slice(2)));
    assert.equal(h.ctx().data.customers.some((c) => c.name === CUSTOMER.name), true, 'البيانات لم تُحفظ بعد الإقرار');
  });

  await test('س2و.2 الرفض: لا إعادة ولا كتابة، والرسالة تقول إن شيئاً لم يُكتب', async () => {
    const { h, seen } = await mountWithRefusal('wdc-no', false);
    const ok = await h.ctx().addCustomer(CUSTOMER);
    await h.settle(200);
    assert.equal(ok, false, 'الحفظ مضى رغم رفض المحل');
    assert.equal(seen.length, 1, 'أُعيد الحفظ رغم الرفض (' + seen.length + ' محاولة)');
    const err = String(h.ctx().saveError || '');
    assert.match(err, /لم يُكتب شيء/, 'الرسالة لا تطمئن أن شيئاً لم يُكتب: ' + err);
    assert.equal(h.ctx().data.customers.some((c) => c.name === CUSTOMER.name), false, 'العميل ظهر في الشاشة رغم الرفض');
  });

  await test('س2و.3 حفظ عادي لا يسأل: لا حوار ولا إقرار', async () => {
    const bundlePath = await buildAppContextBundle();
    const seen = [];
    const h = await mountAppProvider({
      bundlePath,
      dbSave: async (payload, options) => { seen.push(options || null); return { success: true }; }
    });
    h.env.win.electronAPI.showConfirmSync = (m) => { h.alerts.push('CONFIRM: ' + String(m)); return true; };
    await h.settle(60);
    assert.equal(await h.ctx().addCustomer(CUSTOMER), true);
    await h.settle(200);
    assert.equal(h.alerts.filter((a) => String(a).startsWith('CONFIRM: ')).length, 0, 'حوار إقرار ظهر في حفظ عادي');
    assert.ok(seen.length >= 1, 'ما فيش حفظ أصلاً');
    assert.deepEqual(seen.filter((o) => o && o.destructiveConfirmed), [], 'حفظ عادي حمل إقراراً: ' + JSON.stringify(seen));
  });
} catch (e) {
  console.log('  ✗ خطأ غير متوقع:', e && e.message ? e.message : e);
  failed++;
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed === 0 ? 0 : 1);
