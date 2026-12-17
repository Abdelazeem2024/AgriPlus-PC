/**
 * المرحلة 1 — البند 12: تعارض رقم الفاتورة علامة دائمة، لا لافتة تعود مع كل حفظ.
 *
 * القياس الذي جاء من المراجع: اللافتة تعود بعد كل حفظ لاحق حتى بعد «فهمت»، والفاتورتان
 * لا يمكن تمييزهما في أي قائمة لأن الرقمين متطابقان بعد تجاهل المسافة.
 * الحل بلا أي تغيير في الهيكل: علامة محسوبة عند التحميل على الفاتورتين في القائمة (تبقى حتى يُصلَح الرقم)،
 * ولافتة تظهر مرة واحدة، وملاحظة يكتبها العامل في حقل الملاحظات الموجود أصلاً لتمييز إحداهما.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند 12: علامة الرقم المكرر دائمة واللافتة مرة واحدة ===\n');
const { db } = loadDbModule({ tag: 'dupmark' });
db.saveAllData(basePayload(), { replaceAll: true });
const dbPath = db.getDbPath();
// فاتورتان برقمين يتفقان بعد تجاهل المسافة، كما في تقرير المراجع
{
  const raw = new DatabaseSync(dbPath);
  raw.prepare("UPDATE invoices SET number = 'INV-261102-0001 ' WHERE id = 'i1'").run();
  raw.prepare(`INSERT INTO invoices (id, number, customer_id, customer_name, items_json, subtotal, discount, total, notes, date, created_at, updated_at)
    VALUES ('i2', 'INV-261102-0001', 'c1', 'مزارع تجريبي', '[]', 50, 0, 50, '', '2026-11-05', '2026-11-05T09:00:00.000Z', '2026-11-05T09:00:00.000Z')`).run();
  raw.close();
  db.resignDbSeal();
}

await test('12.9 التحميل يعلّم الفاتورتين المتفقتين بعد تجاهل المسافة', () => {
  const loaded = db.loadAllData();
  const ids = Array.isArray(loaded.duplicateNumberIds) ? loaded.duplicateNumberIds : [];
  assert.deepEqual([...ids].sort(), ['i1', 'i2'], 'العلامة لم تُحسب للفاتورتين: ' + JSON.stringify(ids));
});

await test('12.10 بعد إصلاح الرقم تختفي العلامة', () => {
  const payload = JSON.parse(JSON.stringify(db.loadAllData()));
  delete payload.damagedJsonCells; delete payload.damagedInvoiceIds; delete payload.duplicateNumberIds;
  const inv = payload.invoices.find((i) => i.id === 'i2');
  inv.number = 'INV-261102-0002';
  const res = db.saveAllData(payload);
  assert.equal(res.success, true, 'الحفظ رُفض: ' + JSON.stringify(res.refusals || res.error));
  const after = db.loadAllData();
  assert.deepEqual(after.duplicateNumberIds || [], [], 'العلامة بقيت بعد إصلاح الرقم');
});

await test('12.11 قائمة الفواتير تعرض علامة دائمة على الفاتورة المكررة', async () => {
  const bundlePath = await buildPagesBundle(['Invoices']);
  // بيانات التحميل قبل الإصلاح: العلامة محسوبة عند التحميل، فهي موجودة في القائمة كما في الواقع
  const mounted = await mountAppProvider({ bundlePath, initialData: { ...db.loadAllData(), duplicateNumberIds: ['i1', 'i2'] } });
  const { mod, stub } = mounted;
  stub.__beginRender('page:Invoices');
  const tree = mod.InvoicesPage({});
  const flags = collect(tree).filter((n) => textOf(n).includes('رقم مكرر') && n.type === 'span');
  assert.ok(flags.length >= 1, 'لا علامة «رقم مكرر» في قائمة الفواتير');
  assert.equal(flags.length, 2, 'العلامة لم تظهر على الفاتورتين معاً');
  const title = flags.map((f) => String(f.props.title || '')).join(' | ');
  assert.match(title, /INV-261102-0001/, 'العلامة لا تسمّي الرقم');
  assert.match(title, /مزارع تجريبي/, 'العلامة لا تسمّي العميل');
  assert.match(title, /ملاحظة/, 'العلامة لا تقول للعامل كيف يميّز إحداهما');
  assert.match(title, /تعديل/, 'العلامة لا تدل على مكان كتابة الملاحظة');
});

await test('12.12 اللافتة تظهر مرة واحدة ولا تعود بعد «فهمت»', async () => {
  const bundlePath = await buildPagesBundle(['Customers']);
  const warn = 'الفاتورة رقم «INV-261102-0001» للعميل مزارع تجريبي مكررة مع فاتورة محفوظة — الفرق مسافة زائدة في نهاية أحد الرقمين.';
  const mounted = await mountAppProvider({ bundlePath, dbSave: () => ({ success: true, warnings: [warn] }) });
  const { ctx, settle } = mounted;
  await ctx().addCustomer({ name: 'عميل أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0 });
  await settle(30);
  assert.equal(ctx().saveNotice, warn, 'اللافتة لم تظهر في أول حفظ');
  ctx().dismissSaveNotice();
  await settle(20);
  assert.equal(ctx().saveNotice, null, 'اللافتة لم تُخفَ بعد «فهمت»');
  await ctx().addCustomer({ name: 'عميل ثانٍ', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0 });
  await settle(30);
  assert.equal(ctx().saveNotice, null, 'اللافتة عادت في حفظ لاحق بعد أن ضغط العامل «فهمت»');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
