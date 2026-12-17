/**
 * حارس اعتراض التكرار في مسار الفاتورة (`NewInvoice.tsx` → `addLine`).
 *
 * النوع: بيشغّل المنتج الحقيقي (شاشة NewInvoice + AppContext) في حزمة الاختبار.
 *
 * شرط خط الأساس (القائد، ١١ ديسمبر ١٤:٤٨): «`addLine` بيدمج نفس الصنف بنفس السعر بسكوت،
 * وبيعمل سطرين لو السعر مختلف. اعمل مسار الفاتورة كمان — الاعتراض قبل الإضافة، وتسمية
 * السطر الموجود».
 *
 * المقاس بالحرف:
 *   · نفس الصنف نفس السعر تاني ⇒ **سؤال واحد** بيسمّي السطر الموجود (العدد × السعر) ⇒
 *     «نجمّع» بيدمج في سطر واحد بالمجموع · «لأ» **صفر إضافة** والسطر الأول زي ما هو.
 *   · نفس الصنف بسعر مختلف ⇒ سؤال بيسمّي السعرين ⇒ «سطر تاني» بيعمل سطرين · «لأ» صفر إضافة.
 *   · ضابط: صنفين مختلفين ⇒ صفر سؤال.
 *
 * الحد اللي ما بيتقاسش: الحوار نفسه حوار ويندوز النظامي — الاختبار بيقيس الحمولة اللي
 * بتوصل العملية الرئيسية (النص) والنتيجة، مش الشكل المرسوم.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const P1 = {
  id: 'p1', name: 'صنف ألف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة',
  purchasePrice: 100, salePrice: 160, minStock: 5, currentStock: 400, category: 'insecticide', notes: '',
  createdAt: '2026-01-01', updatedAt: '2026-01-01'
};
const P2 = { ...P1, id: 'p2', name: 'صنف باء' };
const CUSTOMER = { id: 'c1', name: 'أحمد', phone: '01000000000', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const bundlePath = await buildPagesBundle(['NewInvoice']);

/** جلسة واحدة: بنضيف سطور بالكيبورد ونسجّل الحوارات. */
async function session(steps, answers) {
  const mounted = await mountAppProvider({
    bundlePath,
    dbSave: async () => ({ success: true }),
    initialData: {
      customers: [CUSTOMER], representatives: [], products: [P1, P2], invoices: [], collections: [], returns: [],
      stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
      openingInventoryDocs: [], openingInventoryAdjustments: [],
      settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
      license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
    }
  });
  const { stub, mod } = mounted;
  const render = () => { stub.__beginRender('page:NewInvoice'); return mod.NewInvoicePage({}); };
  const field = (tree, placeholder) => collect(tree).find(n => n.props && n.props.placeholder === placeholder);

  // الصفحة بتتكلم مع ستّاب dialogs بتاع هارنس الصفحات، مش مع showConfirmSync
  globalThis.__DIALOG_ANSWERS__ = [...answers];
  if (globalThis.__DIALOGS__) { globalThis.__DIALOGS__.confirms.length = 0; globalThis.__DIALOGS__.alerts.length = 0; }
  const confirms = [];
  const collectConfirms = () => { if (globalThis.__DIALOGS__) confirms.push(...globalThis.__DIALOGS__.confirms); };

  let tree = render();
  field(tree, 'ابحث باسم العميل أو رقم الهاتف...').props.onPick('c1', 'أحمد');
  await mounted.settle(15);

  for (const step of steps) {
    tree = render();
    field(tree, 'ابحث عن اسم الصنف...').props.onPick(step.productId, step.name);
    await mounted.settle(15);
    tree = render();
    field(tree, 'عدد العبوات').props.onRawText(String(step.qty));
    field(tree, 'عدد العبوات').props.onChange(step.qty);
    await mounted.settle(10);
    tree = render();
    field(tree, 'سعر البيع للعبوة').props.onRawText(String(step.price));
    field(tree, 'سعر البيع للعبوة').props.onChange(step.price);
    await mounted.settle(10);
    tree = render();
    field(tree, 'سعر البيع للعبوة').props.onKeyDown({ key: 'Enter', preventDefault() {} });
    await mounted.settle(20);
  }

  const rows = collect(render()).filter(n => n.type === 'tr').map(r => textOf(r));
  collectConfirms();
  globalThis.__DIALOG_ANSWERS__ = [];
  return { confirms, rows, alerts: mounted.alerts };
}

const lineRows = (rows) => rows.filter(t => t.includes('صنف') && !t.includes('الصنف')); // بدون صف العناوين

await test('نفس الصنف نفس السعر ⇒ سؤال بيسمّي السطر الموجود، و«نجمّع» بيدمج في سطر واحد', async () => {
  const s = await session(
    [{ productId: 'p1', name: 'صنف ألف', qty: 2, price: 160 }, { productId: 'p1', name: 'صنف ألف', qty: 3, price: 160 }],
    [true]
  );
  assert.equal(s.confirms.length, 1, `عدد الحوارات ${s.confirms.length} مش واحد`);
  const msg = s.confirms[0];
  assert.ok(msg.includes('مضاف بالفعل'), 'السؤال مش بيقول إنه مضاف: ' + msg);
  assert.ok(msg.includes('2 × 160.00'), 'السؤال مش بيسمّي العدد والسعر الموجودين: ' + msg);
  const rows = lineRows(s.rows);
  assert.equal(rows.length, 1, `السطور ${rows.length} مش واحد`);
  assert.ok(rows[0].includes('5'), 'الكمية اتجمّعتش لـ٥: ' + rows[0]);
});

await test('نفس الصنف نفس السعر + «لأ» ⇒ صفر إضافة والسطر الأول زي ما هو', async () => {
  const s = await session(
    [{ productId: 'p1', name: 'صنف ألف', qty: 2, price: 160 }, { productId: 'p1', name: 'صنف ألف', qty: 3, price: 160 }],
    [false]
  );
  assert.equal(s.confirms.length, 1, 'السؤال ما اتعرضش');
  const rows = lineRows(s.rows);
  assert.equal(rows.length, 1, `السطور ${rows.length} مش واحد`);
  assert.ok(!rows[0].includes('5'), 'الكمية اتغيّرت رغم الرفض: ' + rows[0]);
  assert.ok(rows[0].includes('2'), 'السطر الأول مش زي ما هو: ' + rows[0]);
});

await test('نفس الصنف بسعر مختلف ⇒ سؤال بيسمّي السعرين، و«سطر تاني» بيعمل سطرين', async () => {
  const s = await session(
    [{ productId: 'p1', name: 'صنف ألف', qty: 2, price: 160 }, { productId: 'p1', name: 'صنف ألف', qty: 1, price: 170 }],
    [true]
  );
  assert.equal(s.confirms.length, 1, `عدد الحوارات ${s.confirms.length} مش واحد`);
  const msg = s.confirms[0];
  assert.ok(msg.includes('160.00') && msg.includes('170.00'), 'السؤال مش بيسمّي السعرين: ' + msg);
  assert.equal(lineRows(s.rows).length, 2, `السطور ${lineRows(s.rows).length} مش اتنين`);
});

await test('نفس الصنف بسعر مختلف + «لأ» ⇒ صفر إضافة', async () => {
  const s = await session(
    [{ productId: 'p1', name: 'صنف ألف', qty: 2, price: 160 }, { productId: 'p1', name: 'صنف ألف', qty: 1, price: 170 }],
    [false]
  );
  assert.equal(lineRows(s.rows).length, 1, 'السطر التاني اتضاف رغم الرفض');
});

await test('ضابط: صنفين مختلفين ⇒ صفر سؤال وسطرين', async () => {
  const s = await session(
    [{ productId: 'p1', name: 'صنف ألف', qty: 1, price: 160 }, { productId: 'p2', name: 'صنف باء', qty: 1, price: 160 }],
    []
  );
  assert.equal(s.confirms.length, 0, 'طلع سؤال مش متوقع: ' + JSON.stringify(s.confirms));
  assert.equal(lineRows(s.rows).length, 2, `السطور ${lineRows(s.rows).length} مش اتنين`);
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
