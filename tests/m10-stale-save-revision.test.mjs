/**
 * AG-P2-M10 — حفظ من شاشة محمّلة قبل تعديل أحدث ما يكتبش فوقه.
 *
 * العيب: الحفظ ما بيعرفش إذا البيانات اتغيرت من آخر تحميل. نافذتين محمّلتين من نفس اللقطة:
 * التانية بتضيف فاتورة، والأولى بتحفظ حمولتها القديمة — فتكتب فوقها بصمت، والفاتورة الجديدة تختفي
 * ولا رسالة. الإصلاح: رقم مراجعة مع التحميل، يُرجَع مع الحفظ، ويُرفض الحفظ الأقدم.
 *
 * الأرقام: عدد الفواتير بعد حفظ الشاشة القديمة (المطلوب 2 — الجديدة تفضل)، وحالة الرفض.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const treeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(treeRoot);
const { loadDbModule, basePayload } = await import('./helpers/db-harness.mjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== M-10: رقم مراجعة الحفظ ===\n');

function clone(o) { return JSON.parse(JSON.stringify(o)); }

// نفس اللي `asReplaceSnapshot` في الشاشة بيبعته مع كل حفظ: الاستبدال هو اللي بيمسح صفوف
// الجداول اللي مش في الحمولة — وبدونه الحفظ بيضيف/يعدّل بس، فالعيب مش بيظهر.
const REPLACE_TABLES = ['customers', 'representatives', 'products', 'invoices', 'collections', 'returns',
  'stockReceipts', 'representativeReturns', 'payments', 'inventoryLayers',
  'openingInventoryDocs', 'openingInventoryAdjustments'];

function rendererPayload(base) {
  const p = clone(base);
  p.__replaceTables = [...REPLACE_TABLES];
  return p;
}

function payloadWithExtraInvoice(base, revision, writerId) {
  const p = rendererPayload(base);
  p.invoices.push({
    ...p.invoices[0], id: 'i-late', number: 'INV-261211-0002', date: '2026-12-11',
    createdAt: '2026-12-11T08:00:00.000Z', updatedAt: '2026-12-11T08:00:00.000Z'
  });
  if (revision !== undefined) p.__loadRevision = revision;
  if (writerId !== undefined) p.__writerId = writerId;
  return p;
}

await test('M-10) شاشة قديمة بتحفظ بعد كتابة أحدث: مرفوضة والفاتورة الأحدث باقية', async () => {
  const { db } = loadDbModule({ tag: 'm10' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);

  const loaded = db.loadAllData();
  const revision = loaded.__loadRevision;

  // نافذة تانية (كاتب مختلف) كتبت فاتورة جديدة من نفس اللقطة
  const rB = db.saveAllData(payloadWithExtraInvoice(basePayload(), revision, 'writer-B'));
  assert.equal(rB.success, true, 'حفظ النافذة التانية فشل: ' + JSON.stringify(rB.error));
  assert.equal(db.loadAllData().invoices.length, 2, 'الفاتورة الجديدة ما اتكتبتش أصلاً');

  // الشاشة الأولى (حمولتها من نفس اللقطة، بلا الفاتورة الجديدة) بتحفظ
  const stalePayload = rendererPayload(basePayload());
  stalePayload.__loadRevision = revision;
  stalePayload.__writerId = 'writer-A';
  const rA = db.saveAllData(stalePayload);

  const invoicesAfter = db.loadAllData().invoices.length;
  console.log('       القياس: حفظ الشاشة القديمة = ' + (rA && rA.success ? 'مقبول' : 'مرفوض')
    + '  ·  الفواتير بعد الحفظ = ' + invoicesAfter + '  (المطلوب 2)');
  assert.equal(invoicesAfter, 2, 'فاتورة النافذة التانية ضاعت بحفظ الشاشة القديمة');
  assert.equal(rA.success, false, 'الحفظ القديم عدّى وكتب فوق أحدث');
  assert.notEqual(revision, undefined, 'التحميل مالوش رقم مراجعة (__loadRevision) — مفيش أساس للمقارنة');
  assert.equal(rA.staleRevision, true, 'الرفض مش معلَّم إنه «شاشة قديمة» — الشاشة مش هتعرف تعمل إيه');
});

await test('M-10ب) نفس الشاشة بتحفظ ورا بعضها: مفيش رفض كاذب', async () => {
  const { db } = loadDbModule({ tag: 'm10b' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const revision = db.loadAllData().__loadRevision;
  const p = rendererPayload(basePayload());
  p.__loadRevision = revision;
  p.__writerId = 'writer-same';
  const first = db.saveAllData(p);
  const second = db.saveAllData({ ...clone(p), customers: [...p.customers, { ...p.customers[0], id: 'c2', name: 'عميل تاني' }] });
  console.log('       القياس: حفظ متتابع من نفس الشاشة = ' + (first.success ? 1 : 0) + '/' + (second.success ? 1 : 0) + '  (المطلوب 1/1)');
  assert.equal(first.success, true, 'أول حفظ اترفض: ' + JSON.stringify(first.error));
  assert.equal(second.success, true, 'تاني حفظ من نفس الشاشة اترفض — قفل كاذب على المحل');
});

await test('M-10ج) شاشة بلا رقم مراجعة (توافق قديم) ما بتتقفلش', async () => {
  const { db } = loadDbModule({ tag: 'm10c' });
  assert.equal(db.saveAllData(basePayload(), { replaceAll: true }).success, true);
  const res = db.saveAllData(clone(basePayload()));
  assert.equal(res.success, true, 'حفظ بلا رقم مراجعة اترفض — توافق مكسور');
});

console.log('\nالنتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة');
process.exitCode = failed ? 1 : 0;
