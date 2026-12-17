/**
 * الحد الأدنى من المخزون سالبًا — على **صفحة الأصناف نفسها**، مش على نسخة من قاعدتها.
 *
 * القياس اللي بيمنع العيب: `minStock: '-5'` في الفورم ⇒ مفيش نداء حفظ، والرسالة بتسمّي الحقل
 * والنص. الحارس القديم (القصّ بـ`Math.max(0, …)`) كان بيحفظ 0 بصمت والفورم بتعرض -5.
 *
 * التيست ده بيركّب `src/pages/Products.tsx` ويبعت الفورم، فلو الرفض اتشال بيرجع أحمر.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const bundlePath = await buildPagesBundle(['Products']);
const mounted = await mountAppProvider({ bundlePath, dbSave: async () => ({ success: true }) });
const { mod, stub, alerts, saveCalls } = mounted;
const render = () => { stub.__beginRender('page:Products'); return mod.ProductsPage({}); };

async function fillAndSubmit(minStockText) {
  alerts.length = 0;
  if (globalThis.__DIALOGS__) { globalThis.__DIALOGS__.alerts.length = 0; globalThis.__DIALOGS__.confirms.length = 0; }
  saveCalls.length = 0;
  let tree = render();
  const addBtn = collect(tree).find(n => n.type === 'button' && textOf(n).includes('إضافة صنف'));
  assert.ok(addBtn, 'زر «إضافة صنف» مش موجود');
  addBtn.props.onClick();
  tree = render();
  const nameInput = collect(tree).find(n => n.type === 'input' && n.props && n.props.placeholder === 'اسم الصنف');
  assert.ok(nameInput, 'النموذج مش مفتوح');
  nameInput.props.onChange({ target: { value: 'صنف تجربة' } });
  tree = render();
  // خانة الحد الأدنى: مكوّن `NumberInput` — بنبعت النص الخام زي ما المتصفح بيعمله
  const minField = collect(tree).find(n => n.props && n.props.fieldLabel === 'الحد الأدنى من المخزون');
  assert.ok(minField, 'خانة الحد الأدنى مش موجودة');
  minField.props.onRawText?.(minStockText);
  minField.props.onChange?.(Number(minStockText));
  tree = render();
  const form = collect(tree).find(n => n.type === 'form');
  assert.ok(form, 'مفيش فورم');
  await form.props.onSubmit({ preventDefault() {} });
  await mounted.settle(30);
  if (globalThis.__DIALOGS__ && globalThis.__DIALOGS__.alerts.length) alerts.push(...globalThis.__DIALOGS__.alerts);
  return render();
}

await test('الحد الأدنى «-5» ⇒ مفيش حفظ، والرسالة بتسمّي الحقل والنص', async () => {
  await fillAndSubmit('-5');
  assert.equal(saveCalls.length, 0, 'اتحفظ! الرفض مش شغال');
  const msg = alerts.join(' | ');
  assert.match(msg, /الحد الأدنى/, 'الرسالة مش بتسمّي الحقل: ' + msg);
  assert.match(msg, /-5/, 'الرسالة مش بتقول النص: ' + msg);
  assert.match(msg, /لم يُحفظ شيء/, 'الرسالة مش بتقول إنه ما اتحفظش: ' + msg);
});

await test('الحد الأدنى «4» ⇒ بيتحفظ رقم ٤ (الرفض مش بيمنع الصح)', async () => {
  await fillAndSubmit('4');
  assert.equal(saveCalls.length, 1, 'الحفظ الصح اتمنع');
  const saved = saveCalls[saveCalls.length - 1].products.slice(-1)[0];
  assert.equal(saved.minStock, 4, 'القيمة المحفوظة: ' + JSON.stringify(saved.minStock));
  assert.equal(typeof saved.minStock, 'number');
});

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل — ${ROOT}`);
process.exit(failed === 0 ? 0 : 1);
