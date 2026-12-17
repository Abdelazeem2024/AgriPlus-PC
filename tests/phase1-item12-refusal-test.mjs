/**
 * المرحلة 1 — البند 12 (بعد الرفض وإعادة البناء): الحفظ يرفض ولا يُصلح
 *
 * القاعدة: تُفحص الحمولة كاملةً قبل أي كتابة. صف بلا تاريخ، أو معرّف مكرر، أو رقم فاتورة
 * مكرر (داخل الحمولة أو مع القاعدة) = رفض الحفظ كله، ولا يُكتب شيء، ويُعاد بيان الصفوف
 * وأسبابها. لا إسقاط صف، ولا إعادة ترقيم، ولا حذف لصف لم تحمله الحمولة إلا بطلب استبدال صريح.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 12: رفض الحمولة التالفة قبل أي كتابة ===\n');

const { db } = loadDbModule({ tag: 'item12refusal' });
const seed = basePayload();
seed.invoices.push({ ...seed.invoices[0], id: 'i2', number: 'INV-261102-0002' });
seed.invoices.push({ ...seed.invoices[0], id: 'i3', number: 'INV-261102-0003' });
db.saveAllData(seed, { replaceAll: true });
const invoiceCount = () => db.loadAllData().invoices.length;

test('12أ) صف بلا createdAt: رفض الحفظ كله ولا يُحذف الصف من القاعدة', () => {
  const before = invoiceCount();
  const payload = db.loadAllData();
  payload.invoices.push({ ...payload.invoices[0], id: 'i-nodate', number: 'INV-261102-0009', createdAt: undefined });
  const res = db.saveAllData(payload, { replaceTables: ['invoices', 'customers', 'products'] });
  assert.equal(res.success, false, 'الحفظ نجح رغم صف بلا تاريخ');
  assert.equal(invoiceCount(), before, 'عدد الفواتير تغيّر بعد حفظ مرفوض');
  assert.ok((res.refusals || []).some((r) => r.id === 'i-nodate' && /createdAt/.test(r.field)), 'الرفض لم يسمِّ الصف والحقل: ' + JSON.stringify(res.refusals));
  // حكم 21:16: النص الظاهر للعامل لا يحمل معرّفات صفوف داخلية؛ الاسم يبقى في refusals للسجل.
  assert.match(String(res.error || ''), /حقل إلزامي ناقص|أكمل الحقل/, 'رسالة الرفض لا تقول ما يجب تصحيحه');
  assert.ok(!/i-nodate/.test(String(res.error || '')), 'الرسالة الظاهرة تحتوي معرّف صف داخلي');
});

test('12ب2) created_at = "" (قيمة خزّنها الإصدار القديم): رفض لا حذف', () => {
  const payload = db.loadAllData();
  payload.invoices[0].createdAt = '';
  const res = db.saveAllData(payload, { replaceTables: ['invoices'] });
  assert.equal(res.success, false, 'الحفظ نجح رغم createdAt فارغ');
  assert.equal(invoiceCount(), 3, 'الفاتورة القديمة حُذفت بدل أن يُرفض الحفظ');
});

test('12ج) معرّف مكرر داخل الحمولة: رفض بدل دهس الصف الأول', () => {
  const payload = db.loadAllData();
  payload.invoices.push({ ...payload.invoices[0], id: payload.invoices[0].id, number: 'INV-CLOBBERED', total: 999 });
  const res = db.saveAllData(payload, { replaceTables: ['invoices'] });
  assert.equal(res.success, false, 'الحفظ نجح رغم معرّف مكرر');
  const nums = db.loadAllData().invoices.map((i) => i.number);
  assert.ok(!nums.includes('INV-CLOBBERED'), 'الصف المكرر دهس الأول: ' + nums.join(', '));
});

test('12د) رقم فاتورة مكرر: رفض بدل إعادة الترقيم (الرقم مطبوع على الورق)', () => {
  const payload = db.loadAllData();
  payload.invoices.push({ ...payload.invoices[0], id: 'i-dup', number: payload.invoices[0].number });
  const res = db.saveAllData(payload, { replaceTables: ['invoices'] });
  assert.equal(res.success, false, 'الحفظ نجح رغم رقم مكرر');
  const nums = db.loadAllData().invoices.map((i) => i.number);
  assert.equal(new Set(nums).size, nums.length, 'بقيت أرقام مكررة: ' + nums.join(', '));
  assert.ok(!nums.includes('i-dup'), 'الصف المكرر كُتب');
  assert.ok((res.refusals || []).some((r) => r.field === 'number'), 'الرفض لم يذكر الرقم المكرر');
});

test('12هـ) رقم مستخدم في القاعدة لصف غير موجود في الحمولة: رفض', () => {
  const payload = db.loadAllData();
  payload.invoices = payload.invoices.filter((i) => i.id !== 'i3');           // حذف صف من الشاشة
  payload.invoices.push({ ...payload.invoices[0], id: 'i-new', number: 'INV-261102-0003' });
  const res = db.saveAllData(payload);   // حفظ فروق: i3 ما زال في القاعدة ويملك الرقم
  assert.equal(res.success, false, 'الحفظ نجح برقم يملكه صف آخر في القاعدة');
  assert.ok((res.refusals || []).some((r) => r.id === 'i-new'), 'الرفض لم يذكر الصف');
});

test('12و) الضابط السلبي: حمولة سليمة بحذف حقيقي تُنفَّذ', () => {
  const payload = db.loadAllData();
  payload.invoices = payload.invoices.filter((i) => i.id !== 'i3');
  const expected = payload.invoices.length;
  const res = db.saveAllData(payload, { replaceTables: ['invoices'] });
  assert.equal(res.success, true, 'حفظ سليم فشل: ' + (res.error || ''));
  assert.equal(db.loadAllData().invoices.length, expected, 'الحذف الحقيقي لم يُنفَّذ');
});

test('12ز) جدولا الحركات والتدقيق لا يُستبدلان أبداً حتى لو طُلب ذلك', () => {
  const before = db.loadAllData();
  const payload = { ...before, stockMovements: [], auditLogs: [] };
  const res = db.saveAllData(payload, { replaceTables: ['stockMovements', 'auditLogs', 'invoices'] });
  assert.equal(res.success, true, 'الحفظ فشل: ' + (res.error || ''));
  const after = db.loadAllData();
  assert.equal(after.stockMovements.length, before.stockMovements.length, 'حُرقت حركات المخزون رغم أنها للإضافة فقط');
  assert.ok(after.auditLogs.length >= before.auditLogs.length, 'حُرق سجل التدقيق رغم أنه للإضافة فقط');
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
