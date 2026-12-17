/**
 * المرحلة 1 — البند 12 (ح): تعارض أرقام الفواتير لا يُقفل المحل بسبب بيانات كتبها الإصدار السابق
 *
 * رقمان يفترقان بمسافة في النهاية يقبلهما الفهرس الفريد (يقارن النص الخام) ويرفضهما المدقّق
 * (يقارن بعد trim)، فيُقفل المحل برسالة «رقم مكرر» لا يرى صاحبها الفرق. القاعدة: الحفظ يرفض
 * الرقم الجديد أو المعدَّل فقط؛ التعارض الموجود أصلاً ويُحفظ كما هو يمرّ ويُبلَّغ عنه.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const moduleOnce = loadDbModule({ tag: 'h12num' });
function fresh() {
  // نفس الوحدة المحمّلة، قاعدة جديدة في كل حالة: نحذف ملف القاعدة ثم نزرع من جديد.
  moduleOnce.db.closeDb();
  const dir = path.join(moduleOnce.userData, 'data');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f.startsWith('agri-plus.db')) fs.rmSync(path.join(dir, f), { force: true });
  const seed = basePayload();
  seed.invoices.push({ ...seed.invoices[0], id: 'i2', number: 'INV-261102-0002' });
  try { moduleOnce.db.resignDbSeal(moduleOnce.db.initDatabase()); } catch { /* ignore */ }
  const seedRes = moduleOnce.db.saveAllData(seed, { replaceAll: true });
  if (!seedRes || seedRes.success !== true) throw new Error('بذر القاعدة فشل: ' + JSON.stringify(seedRes && (seedRes.error || seedRes)).slice(0, 160));
  if ((moduleOnce.db.loadAllData().invoices || []).length !== 2) throw new Error('البذر ما كتبش فاتورتين');
  return { db: moduleOnce.db, dbPath: path.join(dir, 'agri-plus.db') };
}
const clean = (d) => { const p = JSON.parse(JSON.stringify(d)); delete p.damagedJsonCells; delete p.damagedInvoiceIds; return p; };

console.log('\n=== البند 12 (ح): تعارض الأرقام لا يُقفل المحل ===\n');

test('ح.8 رقم محفوظ بمسافة زائدة، والمحل يعدّل الملاحظة فقط: يُقبل', () => {
  const { db, dbPath } = fresh();
  const raw = new DatabaseSync(dbPath);
  raw.prepare("UPDATE invoices SET number = 'INV-261102-0002 ' WHERE id = 'i2'").run();
  raw.close();
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
  const payload = clean(db.loadAllData());
  payload.invoices.find((i) => i.id === 'i2').notes = 'ملاحظة أضافها المحل';
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ رُفض بسبب رقم لم يتغيّر: ' + JSON.stringify(res.refusals || res.error));
  const after = db.loadAllData();
  assert.equal(after.invoices.find((i) => i.id === 'i2').number, 'INV-261102-0002 ', 'الرقم المخزَّن تغيّر من تلقاء نفسه');
  db.closeDb();
});

test('ح.9 رقمان يفترقان بمسافة، وتعديل ملاحظة أحدهما: يُقبل', () => {
  const { db, dbPath } = fresh();
  const raw = new DatabaseSync(dbPath);
  raw.prepare("UPDATE invoices SET number = 'INV-261102-0001 ' WHERE id = 'i2'").run();
  raw.close();
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
  const payload = clean(db.loadAllData());
  payload.invoices.find((i) => i.id === 'i2').notes = 'تعديل';
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ رُفض بسبب تعارض قديم: ' + JSON.stringify(res.refusals || res.error));
  const after = db.loadAllData();
  assert.equal(after.invoices.length, 2, 'عدد الفواتير تغيّر بعد الحفظ');
  assert.equal(after.invoices.find((i) => i.id === 'i2').notes, 'تعديل', 'التعديل لم يُحفظ');
  db.closeDb();
});

test('ح.10 رقم جديد مكرر فعلاً: يُرفض، والرسالة تقول الرقم والعميل وما يجب فعله', () => {
  const { db } = fresh();
  const payload = clean(db.loadAllData());
  payload.invoices.push({
    ...payload.invoices[0], id: 'i-new', number: 'INV-261102-0001',
    customerName: 'مزارع آخر', items: [], subtotal: 0, total: 0
  });
  const res = db.saveAllData(payload);
  assert.equal(res.success, false, 'رقم مكرر جديد مرّ بدون رفض');
  const hit = (res.refusals || []).find((r) => r.id === 'i-new');
  assert.ok(hit, 'الرفض لم يسمِّ الفاتورة الجديدة: ' + JSON.stringify(res.refusals));
  const visible = String(res.error || '');
  assert.ok(visible.includes('INV-261102-0001'), 'الرسالة لا تذكر رقم الفاتورة: ' + visible);
  assert.ok(visible.includes('مزارع آخر'), 'الرسالة لا تذكر العميل: ' + visible);
  // توقّع قائم غُيّر بحكم (المراجع، 22:00): «غيّر رقم إحداهما» تطلب ما يمنعه البرنامج — الرقم للقراءة فقط
  // في EditInvoice.tsx:128 ولا حقل رقم في شاشة الفاتورة الجديدة. البديل الممكن: الاتصال بالدعم برقم الفاتورة.
  assert.ok(/اتصل بالدعم/.test(visible), 'الرسالة لا تقول ما يجب فعله: ' + visible);
  assert.ok(!/i-new|inv-|i1\b/.test(visible), 'الرسالة الظاهرة تحتوي معرّف صف داخلي: ' + visible);
  assert.equal(db.loadAllData().invoices.some((i) => i.id === 'i-new'), false, 'الفاتورة المرفوضة كُتبت مع ذلك');
  db.closeDb();
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
