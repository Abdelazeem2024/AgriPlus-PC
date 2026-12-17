/**
 * المرحلة 1 — البند 13 (إعادة الفتح): الشاشة تنتظر نتيجة الحفظ ولا تُغلق النموذج على رفض.
 *
 * المراجع قاسها في الصفحة الحقيقية: يكتب العامل اسم العميل، يفشل الحفظ، فيُغلق النموذج ويضيع ما كتبه.
 * اختبار على قيمة الإرجاع وحدها يمر حتى والشاشة تتجاهلها — لذلك هنا تُركَّب صفحة العملاء فعلياً:
 * يُفتح النموذج، يُكتب الاسم، يُرفض الحفظ، ويُشترط أن يبقى النموذج مفتوحاً والاسم داخله.
 *
 * وبقية المتغيرات السبعة تُفحص بعقدها: كل واحد يعيد نتيجة الحفظ منتظَرة، وكل شاشة تنتظرها قبل الإغلاق.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

const ROOT = process.cwd();

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 13: الشاشة لا تُغلق النموذج على حفظ مرفوض ===\n');

const bundlePath = await buildPagesBundle(['Customers']);
const mounted = await mountAppProvider({
  bundlePath,
  dbSave: () => ({ success: false, error: 'تعذّر الكتابة على القرص — لم تُحفظ العملية' })
});
const { mod, stub } = mounted;
const renderPage = () => {
  stub.__beginRender('page:Customers');
  return mod.CustomersPage({});
};

await test('13.7 نموذج «إضافة عميل» يبقى مفتوحاً بالاسم المكتوب بعد رفض الحفظ', async () => {
  let tree = renderPage();
  const addBtn = collect(tree).find((n) => n.type === 'button' && textOf(n).includes('إضافة عميل'));
  assert.ok(addBtn, 'زر إضافة العميل غير موجود في الصفحة');
  addBtn.props.onClick();
  tree = renderPage();
  let nameInput = collect(tree).find((n) => n.type === 'input' && n.props && n.props.placeholder === 'اسم العميل *');
  assert.ok(nameInput, 'النموذج لم يُفتح بعد الضغط على إضافة عميل');
  nameInput.props.onChange({ target: { value: 'مزارع الحقل' } });
  tree = renderPage();
  nameInput = collect(tree).find((n) => n.type === 'input' && n.props && n.props.placeholder === 'اسم العميل *');
  assert.equal(nameInput.props.value, 'مزارع الحقل', 'الاسم المكتوب لم يصل إلى حالة النموذج');
  const form = collect(tree).find((n) => n.type === 'form');
  assert.ok(form, 'لا نموذج في الشجرة');
  await form.props.onSubmit({ preventDefault() {} });
  tree = renderPage();
  const formAfter = collect(tree).find((n) => n.type === 'form');
  assert.ok(formAfter, 'أُغلق النموذج رغم أن الحفظ رُفض — ما كتبه العامل ضاع');
  const inputAfter = collect(tree).find((n) => n.type === 'input' && n.props && n.props.placeholder === 'اسم العميل *');
  assert.equal(inputAfter.props.value, 'مزارع الحقل', 'الاسم داخل النموذج تغيّر بعد الرفض');
});

console.log('\n--- عقد بقية المتغيرات: نتيجة حفظ منتظَرة، وشاشة تنتظرها ---\n');

const MUTATORS = [
  ['addCustomer', 'src/pages/Customers.tsx'],
  ['updateCustomer', 'src/pages/Customers.tsx'],
  ['addRepresentative', 'src/pages/Representatives.tsx'],
  ['updateRepresentative', 'src/pages/Representatives.tsx'],
  ['addProduct', 'src/pages/Products.tsx'],
  ['updateProduct', 'src/pages/Products.tsx'],
  ['addCollection', 'src/pages/Collections.tsx'],
  ['addPayment', 'src/pages/RepPayments.tsx'],
  ['updatePayment', 'src/pages/RepPayments.tsx'],
  ['addStockReceipt', 'src/pages/StockReceipts.tsx']
];
const storeSrc = fs.readFileSync(path.join(ROOT, 'src', 'store', 'AppContext.tsx'), 'utf8');

for (const [name, page] of MUTATORS) {
  await test(`13.8 ${name}: يعيد نتيجة الحفظ منتظَرة، و${path.basename(page)} تنتظرها قبل الإغلاق`, () => {
    const decl = new RegExp('const\\s+' + name + '\\s*=\\s*async\\s*\\(');
    assert.match(storeSrc, decl, `${name} ما زال متزامناً`);
    assert.match(storeSrc, new RegExp('const\\s+' + name + '\\s*=\\s*async[\\s\\S]{0,2400}?:\\s*Promise<boolean>'), `${name} لا يعلن نتيجة حفظ`);
    const pageSrc = fs.readFileSync(path.join(ROOT, page), 'utf8');
    // ١٣ ديسمبر: النداء بقى جوه هوية طلب الكتابة (توكن الضغط المكرر) — الانتظار لسه شرط.
    assert.match(pageSrc, new RegExp('await\\s+(?:write\\(\\(\\)\\s*=>\\s*)?' + name + '\\('), `${page} لا تنتظر ${name}`);
    const bare = new RegExp('(^|[^t\\s])\\s' + name + '\\(');
    const lines = pageSrc.split('\n').filter((l) => bare.test(l) && !/await\s+/.test(l) && !/await\s+write\(/.test(l) && !/^\s*\/\//.test(l));
    assert.equal(lines.length, 0, `${page}: استدعاء بلا انتظار لـ ${name}: ${lines[0] || ''}`);
  });
}

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
