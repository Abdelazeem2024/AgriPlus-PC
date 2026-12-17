/**
 * المرحلة 2 — N1 وM-19: الكتابات الفعلية على القاعدة، لا حالة الشاشة.
 *
 * الضياع الذي وقع كان كتابةً: حمولتان في نافذة تأجيل واحدة تُكتب واحدة. فالمقياس هنا عدّاد على
 * dbSave نفسه: كم حمولة كُتبت، وماذا تحمل آخر حمولة.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const product = { id: 'p1', name: 'مبيد حشري', category: 'insecticide', purchasePrice: 60, salePrice: 100, minStock: 0, currentStock: 100, notes: '', createdAt: DAY, updatedAt: DAY };
const product2 = { id: 'p2', name: 'مبيد فطري', category: 'fungicide', purchasePrice: 70, salePrice: 110, minStock: 0, currentStock: 100, notes: '', createdAt: DAY, updatedAt: DAY };
const baseShop = (m) => ({
  ...m.emptyData,
  products: [product, product2],
  customers: [{ id: 'c1', name: 'مزارع أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }]
});
const line = (id, name, price) => ({ productId: id, productName: name, quantity: 1, unitPrice: price, total: price });
const invoice = (id, name, price) => ({ customerId: 'c1', customerName: 'مزارع أول', date: DAY, notes: '', items: [line(id, name, price)], subtotal: price, discount: 0, total: price });

function forceRender(mounted) {
  mounted.stub.__beginRender();
  mounted.mod.AppProvider({ children: null });
  for (const eff of mounted.stub.__takeEffects()) { try { eff(); } catch { /* ignore */ } }
}

console.log('\n=== المرحلة 2 / N1 وM-19: الحمولات المكتوبة ===\n');

await test('N1: فاتورتان في نافذة تأجيل واحدة ⇒ آخر حمولة تحمل الاثنتين، وكتابتان لا واحدة', async () => {
  const mounted = await mountAppProvider({ initialData: null });
  const m2 = await mountAppProvider({ initialData: baseShop(mounted) });
  const app = m2.ctx();
  const first = app.addInvoice(invoice('p1', 'مبيد حشري', 100));
  const second = app.addInvoice(invoice('p2', 'مبيد فطري', 110));
  await Promise.all([first, second]);
  await m2.settle(120);
  const writes = m2.saveCalls.filter((p) => Array.isArray(p.invoices));
  const last = writes[writes.length - 1] || {};
  assert.equal((last.invoices || []).length, 2, 'آخر حمولة فيها ' + (last.invoices || []).length + ' فاتورة لا 2');
  assert.ok(writes.length <= 3, 'عدد الكتابات ' + writes.length + ' أكبر من المتوقع لحركتين');
});

await test('M-19: رسم بين الحركتين لا يعيد النسخة المرجعية لورا ⇒ الفاتورة تبقى', async () => {
  const mounted = await mountAppProvider({ initialData: null });
  const m2 = await mountAppProvider({ initialData: baseShop(mounted) });
  const app = m2.ctx();
  const pending = app.addInvoice(invoice('p1', 'مبيد حشري', 100));
  forceRender(m2);
  await app.addCustomer({ name: 'مزارع ثاني', phone: '0101', address: '', region: '', notes: '', status: 'active', openingBalance: 0 });
  await pending;
  await m2.settle(150);
  const writes = m2.saveCalls.filter((p) => Array.isArray(p.invoices));
  const last = writes[writes.length - 1] || {};
  assert.equal((last.invoices || []).length, 1, 'الفاتورة ضاعت بعد الرسم: ' + (last.invoices || []).length);
  assert.equal((last.customers || []).length, 2, 'العميل الثاني لم يُكتب: ' + (last.customers || []).length);
});

await test('N1: حركة واحدة لا تنتج أكثر من كتابتين (الحفظ + سطر التدقيق)', async () => {
  const mounted = await mountAppProvider({ initialData: null });
  const m2 = await mountAppProvider({ initialData: baseShop(mounted) });
  const app = m2.ctx();
  await app.addInvoice(invoice('p1', 'مبيد حشري', 100));
  await m2.settle(150);
  const writes = m2.saveCalls.filter((p) => Array.isArray(p.invoices));
  assert.ok(writes.length >= 1 && writes.length <= 2, 'حركة واحدة كتبت ' + writes.length + ' حمولة');
  const last = writes[writes.length - 1] || {};
  assert.equal((last.invoices || []).length, 1);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
// مؤقّت الترخيص (60 ثانية) يُبقي العملية حيّة بعد انتهاء الاختبار
process.exit(failed > 0 ? 1 : 0);
