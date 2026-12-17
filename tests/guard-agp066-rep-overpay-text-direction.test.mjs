/**
 * AGP-066 (B-NEW-6 · R-123) — «نص تأكيد الدفع الزائد معكوس الاتجاه» (دفعات مندوبين).
 *
 * المقاس في التقرير: نص التأكيد كان بيقول للمستخدم الاتجاهين في نفس الجملة — «عليه ١٠٠» و«هيبقى
 * ليه ٤٠٠» — والموظف مش عارف مين مدين لمين، فيوافق على رقم بالعكس.
 *
 * الرصيد في `getRepresentativeBalance` موجب = **المستحق للمندوب على المحل**. الحارس بيمشي على
 * `addPayment` الحقيقي وبيقرا نص التأكيد اللي الموظف بيشوفه:
 *  ١) رصيد للمندوب ٥٠٠ ودفعة ٧٠٠ ⇒ النص بيقول «المستحق للمندوب … على المحل: 500» و«الزيادة 200
 *     هتبقى للمندوب عندك».
 *  ٢) النص **ما بيقولش** «عليه» ولا «مدين» ولا «هيبقى ليه».
 *  ٣) رفض التأكيد ⇒ مفيش دفعة اتحفظت.
 */
import assert from 'node:assert/strict';
import { mountAppProvider, buildAppContextBundle } from './helpers/app-context-harness.mjs';

const D = '2026-12-01';
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const bundlePath = await buildAppContextBundle();
const rep = { id: 'r1', name: 'مندوب أ', phone: '', region: '', notes: '', balance: 0, createdAt: D, updatedAt: D };

const initialData = {
  customers: [], representatives: [rep], products: [{ id: 'p1', name: 'مبيد', unit: 'عبوة', purchasePrice: 100, salePrice: 300, minStock: 0, currentStock: 50, createdAt: D, updatedAt: D }],
  // استلام ٥×١٠٠ = ٥٠٠ للمندوب (مستحق له على المحل)، ومفيش دفعات ⇒ الرصيد ٥٠٠
  stockReceipts: [{ id: 'sr1', representativeId: 'r1', representativeName: 'مندوب أ', supplierName: 'مورد', date: D, items: [{ productId: 'p1', productName: 'مبيد', quantity: 5, unitCost: 100, total: 500, unit: 'عبوة' }], totalValue: 500, paidAmount: 0, notes: '', paymentMethod: 'cash', createdAt: D }],
  invoices: [], collections: [], returns: [], payments: [], stockMovements: [], inventoryLayers: [],
  representativeReturns: [], openingInventoryDocs: [], openingInventoryAdjustments: [], auditLogs: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: false, type: 'trial', machineId: '' }, trialStart: D
};

const mounted = await mountAppProvider({ bundlePath, initialData });
await mounted.settle(150);
const ctx = () => mounted.ctx();

await test('رصيد ٥٠٠ ودفعة ٧٠٠ ⇒ التأكيد بيقول الاتجاه الصح مرة واحدة', async () => {
  const ok = await ctx().addPayment({ representativeId: 'r1', representativeName: 'مندوب أ', amount: 700, date: D, notes: '', method: 'cash' });
  await mounted.settle(150);
  assert.equal(ok, true, 'الدفعة ما اتحفظتش (المفروض تتأكد وتكمّل)');
  const said = mounted.confirms.join(' | ');
  assert.match(said, /المستحق للمندوب/, 'النص مش بيقول إن الرصيد مستحق للمندوب: ' + said);
  assert.match(said, /500/, 'النص مش بيقول الرصيد ٥٠٠: ' + said);
  assert.match(said, /الزيادة/, 'النص مش بيسمّي الزيادة: ' + said);
  assert.match(said, /200/, 'الزيادة مش محسوبة ٢٠٠: ' + said);
  assert.match(said, /للمندوب عندك/, 'النص مش بيقول الزيادة تبقى للمندوب عندك: ' + said);
});

await test('النص ما بيقلبش الاتجاه (مفيش «عليه» ولا «مدين» ولا «هيبقى ليه»)', () => {
  const said = mounted.confirms.join(' | ');
  assert.doesNotMatch(said, /عليه/, 'النص لسه بيقول «عليه»: ' + said);
  assert.doesNotMatch(said, /مدين/, 'النص لسه بيقول «مدين»: ' + said);
  assert.doesNotMatch(said, /هيبقى ليه/, 'النص لسه بيقول «هيبقى ليه»: ' + said);
});

await test('الرفض في التأكيد ⇒ مفيش دفعة اتحفظت', async () => {
  const before = (ctx().data.payments || []).length;
  const realConfirm = mounted.env.win.electronAPI.showConfirmSync;
  mounted.env.win.electronAPI.showConfirmSync = () => false;
  try {
    const ok = await ctx().addPayment({ representativeId: 'r1', representativeName: 'مندوب أ', amount: 900, date: D, notes: '', method: 'cash' });
    await mounted.settle(150);
    assert.equal(ok, false, 'الرفض ما وقفش الحفظ');
  } finally {
    mounted.env.win.electronAPI.showConfirmSync = realConfirm;
  }
  assert.equal((ctx().data.payments || []).length, before, 'فيه دفعة اتحفظت رغم الرفض');
});

await test('دفعة أقل من الرصيد ⇒ مفيش تأكيد زيادة', async () => {
  // تركيب نضيف: الدفعات اللي فوق غيّرت الرصيد، والمقيس هنا حالة «دفعة عادية» على رصيد ٥٠٠.
  const fresh = await mountAppProvider({ bundlePath, initialData: JSON.parse(JSON.stringify(initialData)) });
  await fresh.settle(150);
  const ok = await fresh.ctx().addPayment({ representativeId: 'r1', representativeName: 'مندوب أ', amount: 100, date: D, notes: '', method: 'cash' });
  await fresh.settle(150);
  assert.equal(ok, true, 'دفعة عادية اترفضت');
  assert.equal(fresh.confirms.filter((c) => /الزيادة/.test(String(c))).length, 0, 'سأل عن زيادة في دفعة عادية');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
