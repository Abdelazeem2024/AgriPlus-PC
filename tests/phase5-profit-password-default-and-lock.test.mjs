/**
 * كلمة سر الأرباح — القرار النافذ **١٤ ديسمبر** (ألغى قرار ١١/١٢):
 *  (١) **مفيش كلمة افتراضية**. «1234» ما بيفتحش أي حاجة، وأول فتح = تعيين إجباري بكلمة
 *      يختارها المحل (٨ أحرف على الأقل). المخزَّن «1234» من نسخة قديمة بيتعامل «ما اتعيّنتش».
 *  (٢) القفل عند **الخروج** من صفحة الأرباح، مش كل ثانية وهي مفتوحة.
 *
 * ١٥ ديسمبر: الملف كان لسه بيقيس قرار ١١/١٢ («1234 بيفتح أول مرة» + «فورم قفل واحد»)، وكان
 * أحمر على البناء المسلَّم وعلى الشجرة — يعني الاختبار هو اللي فات، مش المنتج. اتصلح على القرار
 * النافذ، وبقى يقيس مسار القاعدة الحقيقي + الصفحة الحقيقية.
 *
 * حد القياس: مسار القاعدة (`electron/db.cjs`) ومسار الستور (`AppContext.tsx`) والصفحة
 * (`Profits.tsx`) — التلاتة بيتنادوا هنا. مش مقيس: نافذة إلكترون حقيقية.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadDbModule } from './helpers/db-harness.mjs';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// ── (١) مسار القاعدة ─────────────────────────────────────────────
const { db } = loadDbModule({ tag: 'profit-pw' });

await test('قاعدة جديدة: «1234» ما بيفتحش، والتعيين مطلوب', () => {
  const r = db.verifyProfitPassword('1234');
  assert.equal(r.valid, false, 'الكود الافتراضي فتح: ' + JSON.stringify(r));
  assert.equal(r.hasPassword, false, 'القاعدة الجديدة بتقول فيه كلمة معيَّنة: ' + JSON.stringify(r));
});

await test('تعيين «1234» نفسه مرفوض (الافتراضي القديم مش كلمة)', () => {
  const set = db.setProfitPassword('', '1234');
  assert.equal(set.success, false, 'الافتراضي القديم اتقبل ككلمة جديدة');
});

await test('تعيين كلمة حقيقية: بيفتح بيها، و«1234» ما بيفتحش', () => {
  const set = db.setProfitPassword('', '5678-abcd');
  assert.equal(set.success, true, 'التعيين فشل: ' + JSON.stringify(set && set.error));
  assert.equal(db.verifyProfitPassword('5678-abcd').valid, true, 'الكلمة المعيَّنة مش بتفتح');
  assert.equal(db.verifyProfitPassword('1234').valid, false, '1234 لسه بيفتح بعد التعيين');
});

// ── (٢) الصفحة الحقيقية: تعيين إجباري، وبعدها قفل عند الخروج ─────
// الحالة المخزَّنة بتتغيّر زي ما العملية الرئيسية بتغيّرها (تعيين ⇒ hasPassword = true)، و
// `dbLoad` بيرجّع نفس الكائن — نفس اللي بيحصل بعد `authSetProfitPassword` في إلكترون.
const stored = { settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '', hasProfitPassword: false } };
const bundlePath = await buildPagesBundle(['Profits']);
const mounted = await mountAppProvider({
  bundlePath,
  initialData: { settings: stored.settings },
  dbSave: async () => ({ success: true })
});
const { mod, stub } = mounted;

mounted.api.authVerifyProfitPassword = async (pw) => ({
  valid: !!stored.settings.hasProfitPassword && String(pw) === String(stored.settings.profitPassword),
  hasPassword: !!stored.settings.hasProfitPassword
});
mounted.api.authSetProfitPassword = async (oldPw, newPw) => {
  if (String(newPw).length < 8 || String(newPw) === '1234') return { success: false, error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' };
  if (stored.settings.hasProfitPassword && String(oldPw) !== String(stored.settings.profitPassword)) return { success: false, error: 'كلمة المرور الحالية غير صحيحة' };
  stored.settings.profitPassword = String(newPw);
  stored.settings.hasProfitPassword = true;
  return { success: true };
};

function renderProfits() {
  stub.__beginRender('page:Profits');
  return mod.ProfitsPage({});
}
const byPlaceholder = (tree, ph) => collect(tree).find(n => n.props && n.props.placeholder === ph);
const setupForm = (tree) => collect(tree).find(n => n.type === 'form' && collect(n).some(x => x.props && x.props.placeholder === 'تأكيد كلمة المرور'));

async function fillSetup(pass, confirm) {
  stub.__resetHooks();
  let tree = renderProfits();
  byPlaceholder(tree, 'كلمة المرور الجديدة').props.onChange({ target: { value: pass } });
  tree = renderProfits();
  byPlaceholder(tree, 'تأكيد كلمة المرور').props.onChange({ target: { value: confirm } });
  tree = renderProfits();
  await setupForm(tree).props.onSubmit({ preventDefault() {} });
  await mounted.settle(150);
  return renderProfits();
}

await test('أول فتح: تعيين إجباري (خانتان) — مش قفل بكلمة افتراضية', () => {
  stub.__resetHooks();
  const tree = renderProfits();
  assert.ok(setupForm(tree), 'مفيش فورم تعيين أول فتح');
  assert.ok(byPlaceholder(tree, 'كلمة المرور الجديدة'), 'مفيش خانة كلمة جديدة');
  assert.ok(!byPlaceholder(tree, 'كلمة المرور'), 'الصفحة عرضت خانة قفل — يعني فيه كلمة افتراضية بتفتح');
});

await test('«1234» في فورم التعيين مرفوض — الصفحة ما بتفتحش', async () => {
  const tree = await fillSetup('1234', '1234');
  assert.ok(setupForm(tree) || byPlaceholder(tree, 'كلمة المرور الجديدة'), '«1234» فتح الصفحة');
  assert.equal(stored.settings.hasProfitPassword, false, '«1234» اتخزنت ككلمة');
  // نص الرفض مقيس في مسار القاعدة فوق وفي `tip31-profit-password-default` (الرسالة نفسها).
  // هنا المقيس إن الصفحة **ما اتفتحتش** وإن مفيش كتابة حصلت — وده اللي المستخدم بيشوفه.
  assert.equal(mounted.saveCalls.length, 0, 'الصفحة كتبت إعدادات بعد كلمة مرفوضة');
});

await test('كلمة ٨ أحرف: التعيين بيفتح الصفحة، والرجوع ليها بيقفلها تاني', async () => {
  const tree = await fillSetup('shop-pass-1', 'shop-pass-1');
  assert.equal(stored.settings.hasProfitPassword, true, 'التعيين ما وصلش للمخزَّن');
  assert.ok(!setupForm(tree), 'الصفحة لسه بتطلب تعيين بعد كلمة صحيحة');
  assert.ok(collect(tree).some(n => n.type === 'button' && textOf(n).includes('تغيير كلمة السر')), 'الصفحة ما فتحتش بعد التعيين');
  stub.__resetHooks();
  const back = renderProfits();
  assert.ok(byPlaceholder(back, 'كلمة المرور'), 'بعد الرجوع الصفحة فضلت مفتوحة (القفل مش عند الخروج)');
});

await test('ضابط: الاعتماد بيقرا نفس الحقل — hasProfitPassword بقى true بعد التعيين', () => {
  const settings = (mounted.ctx() || {}).data?.settings || {};
  assert.equal(settings.hasProfitPassword, true, 'الستور مش شايف الكلمة المعيَّنة');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
