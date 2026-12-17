/**
 * حارس ترتيب الـTab في شاشة «فاتورة بيع جديدة».
 *
 * النوع: (أ) بيرسم المنتج الحقيقي (Layout + Sidebar + TopBar + NewInvoice) بـReact الحقيقي
 *       ويقرأ ترتيب وقفات الـTab من الـDOM الناتج. (ب) بيشغّل المنتج نفسه (منطق الصفحة) في
 *       حزمة الـstub ويكتب ١٠ سطور بالكيبورد فقط.
 *
 * المقاس بالحرف:
 *   · ترتيب الحقول: بحث الصنف ⇒ العدد ⇒ السعر ⇒ «إضافة صنف».
 *   · المسافة من السعر لزرار «إضافة صنف» = ضغطة Tab واحدة.
 *   · روابط الشريط الجانبي (١٤) كلها بعد حقول الشاشة، مش قبلها.
 *
 * الحد اللي ما بيتقاسش:
 *   · مفيش DOM حي (مفيش jsdom) ⇒ مفيش تنقّل كيبورد حقيقي؛ الترتيب محسوب من الـDOM زي ما
 *     المتصفح بيمشي عليه لما مفيش `tabindex` موجب.
 *   · اختيار الصنف في الاختبار بينده `onPick` — نفس الدالة اللي بينده عليها Enter جوه
 *     `SearchSelect` (السطر: `if (activeIndex >= 0 && filtered[activeIndex]) pick(...)`).
 *     مسار الأسهم/Enter جوه المكوّن نفسه ما بيتقاسش هنا.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = process.cwd();
import { renderShellWithPage, focusables } from './helpers/ssr-shell-harness.mjs';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

/* ================= (أ) ترتيب الـTab في الـDOM الحقيقي ================= */
const html = await renderShellWithPage('NewInvoice');
const stops = focusables(html);
const at = (label, pred) => {
  const i = stops.findIndex(pred);
  assert.ok(i >= 0, 'مش لاقي ' + label + ' في الشاشة');
  return i;
};

const productSearch = at('خانة بحث الصنف', f => f.placeholder === 'ابحث عن اسم الصنف...');
const qtyField = at('خانة العدد', f => f.placeholder === 'عدد العبوات');
const priceField = at('خانة السعر', f => f.placeholder === 'سعر البيع للعبوة');
const addButton = at('زرار «إضافة صنف»', f => f.tag === 'button' && f.text.includes('إضافة صنف'));
const saveButton = at('زرار «حفظ فاتورة البيع»', f => f.tag === 'button' && f.text.includes('حفظ فاتورة البيع'));

console.log(`\n  قياس: ${stops.length} وقفة Tab · بحث الصنف #${productSearch} · العدد #${qtyField} · السعر #${priceField} · إضافة #${addButton}\n`);

await test('الترتيب: بحث الصنف ⇒ العدد ⇒ السعر ⇒ «إضافة صنف»', () => {
  assert.ok(productSearch < qtyField, `العدد قبل بحث الصنف (${productSearch} vs ${qtyField})`);
  assert.ok(qtyField < priceField, `السعر قبل العدد (${qtyField} vs ${priceField})`);
  assert.ok(priceField < addButton, `«إضافة صنف» قبل السعر (${priceField} vs ${addButton})`);
});

await test('من السعر لزرار «إضافة صنف» = ضغطة Tab واحدة', () => {
  assert.equal(addButton - priceField, 1, `بين السعر والزرار ${addButton - priceField} وقفة، مش واحدة`);
});

// تعديل مقصود ١١/١٢: العدد كان ثابت ١٤، والشاشة الجديدة «ربط الموبايل» (/sync) بقت رابط خامس
// عشر — فالحارس كان بيحمرّ على إضافة شاشة، مش على عيب. العدد بقى بيتقرأ من قايمة روابط الشريط
// نفسها في `Sidebar.tsx`، فالرابط الناقص لسه بيفشل والقايمة الجديدة ما بتكسرش الحارس.
const sidebarLinkCount = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Sidebar.tsx'), 'utf8');
  const block = src.slice(src.indexOf('const links = ['), src.indexOf('];', src.indexOf('const links = [')));
  return (block.match(/to:\s*'/g) || []).length;
})();

await test('روابط الشريط الجانبي بعد حقول الشاشة، مش قبلها', () => {
  const links = stops.filter(f => f.tag === 'a');
  assert.ok(sidebarLinkCount > 0, 'قايمة روابط الشريط ما اتقرأتش');
  assert.equal(links.length, sidebarLinkCount, `عدد الروابط ${links.length} مش ${sidebarLinkCount} (قايمة الشريط)`);
  const beforeForm = links.filter(l => stops.indexOf(l) < productSearch);
  assert.equal(beforeForm.length, 0,
    `فيه ${beforeForm.length} رابط قبل خانة الصنف: ` + beforeForm.map(l => l.href).join('، '));
  const beforeSave = links.filter(l => stops.indexOf(l) < saveButton);
  assert.equal(beforeSave.length, 0, `فيه ${beforeSave.length} رابط قبل زرار الحفظ`);
});

/* ================= (ب) ١٠ سطور بالكيبورد بدون ماوس ================= */
const mkProduct = (i) => ({
  id: 'p' + i, name: 'صنف ' + (i + 1), tradeName: '', activeIngredient: '', concentration: '', company: '',
  unit: 'عبوة', purchasePrice: 100, salePrice: 160, minStock: 5, currentStock: 400,
  category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01'
});
const PRODUCTS = Array.from({ length: 10 }, (_, i) => mkProduct(i));
const CUSTOMER = { id: 'c1', name: 'أحمد', phone: '01000000000', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' };

await test('١٠ سطور تتكتب وتتضاف بالكيبورد فقط (صفر ماوس، صفر رسائل)', async () => {
  const bundlePath = await buildPagesBundle(['NewInvoice']);
  const mounted = await mountAppProvider({
    bundlePath,
    dbSave: async () => ({ success: true }),
    initialData: {
      customers: [CUSTOMER], representatives: [], products: PRODUCTS, invoices: [], collections: [], returns: [],
      stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
      license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
    }
  });
  const { stub, mod } = mounted;
  const render = () => { stub.__beginRender('page:NewInvoice'); return mod.NewInvoicePage({}); };
  const field = (tree, placeholder) => collect(tree).find(n => n.props && n.props.placeholder === placeholder);

  // العميل كمان بالكيبورد (اختيار من نتيجة البحث = نفس دالة Enter)
  let tree = render();
  field(tree, 'ابحث باسم العميل أو رقم الهاتف...').props.onPick('c1', 'أحمد');
  await mounted.settle(20);

  for (let i = 0; i < 10; i++) {
    const name = 'صنف ' + (i + 1);
    tree = render();
    field(tree, 'ابحث عن اسم الصنف...').props.onQueryChange(name);   // كتابة في خانة البحث
    await mounted.settle(10);
    tree = render();
    field(tree, 'ابحث عن اسم الصنف...').props.onPick('p' + i, name); // اختيار النتيجة
    await mounted.settle(10);
    tree = render();
    field(tree, 'عدد العبوات').props.onRawText('2');
    field(tree, 'عدد العبوات').props.onChange(2);
    await mounted.settle(10);
    tree = render();
    field(tree, 'سعر البيع للعبوة').props.onRawText('160');
    field(tree, 'سعر البيع للعبوة').props.onChange(160);
    await mounted.settle(10);
    tree = render();
    field(tree, 'سعر البيع للعبوة').props.onKeyDown({ key: 'Enter', preventDefault() {} }); // Enter = إضافة السطر
    await mounted.settle(20);
  }

  const rows = collect(render()).filter(n => n.type === 'tr');
  assert.equal(rows.length, 11, `السطور في الجدول ${rows.length - 1} مش ١٠ (مع صف العناوين)`);
  assert.equal(mounted.alerts.length, 0, 'ظهرت رسالة أثناء الكتابة: ' + mounted.alerts.join(' / '));
  const tableText = rows.map(r => textOf(r)).join(' ');
  for (let i = 0; i < 10; i++) assert.ok(tableText.includes('صنف ' + (i + 1)), 'السطر ' + (i + 1) + ' مش في الجدول');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
