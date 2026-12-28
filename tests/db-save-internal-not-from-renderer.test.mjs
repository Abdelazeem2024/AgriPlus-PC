/**
 * `internal` مش علم من الشاشة: `db-save` ما يقبلوش من الـrenderer.
 *
 * المقيس على 1.7.26: `electron/main.cjs:1066-1074` بينسخ خيارات الواجهة ويمسح `fullRestore` بس،
 * و`internal` بيعدّي. و`electron/db.cjs:2552` بيتخطى حارس الترخيص بالكامل لما `options.internal
 * === true`. النتيجة: في حالة `expired` (الكتابة مرفوضة) `db-save` بـ`{internal:true}` بيرجّع
 * success=true وبتتكتب فاتورة على القرص.
 *
 * الحارس بيقيس الحاجتين: الرفض على قاعدة حقيقية من هاندلر `db-save` نفسه (مش نسخة من منطقه)،
 * والعلم بيتشال في العملية الرئيسية.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadMainIpc } from './helpers/main-ipc-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const ipc = await loadMainIpc();
const db = require(path.join(ROOT, 'electron', 'db.cjs'));
db.initDatabase();

// تجهيز: قاعدة فيها بيانات، وبعدين تجربة منتهية (trial_start من ٩٠ يوم) ⇒ state=expired
// (الحمولة من `loadAllData` نفسه — كل الجداول موجودة، فمفيش import لـ`db-harness` اللي بيحتاج
// `node:sqlite` ومش متاح تحت محرّك إلكترون.)
const seeded = db.loadAllData();
const seed = db.saveAllData(seeded, { replaceAll: true });
assert.equal(seed && seed.success, true, 'تجهيز القاعدة فشل: ' + JSON.stringify(seed && seed.error));
const raw = db.initDatabase();
const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
raw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(ninetyDaysAgo);
raw.prepare("UPDATE license SET activated=0, type='trial', machine_id='', license_code='', expires_at=NULL WHERE id=1").run();
const snap = db.loadAllData();
assert.equal(snap.license.state, 'expired', 'التجهيز ما وصلش لحالة expired: ' + snap.license.state);
const invoicesBefore = snap.invoices.length;

const payload = JSON.parse(JSON.stringify(db.loadAllData()));
payload.invoices = payload.invoices.concat([{
  id: 'inv-internal-probe', number: 'INV-PROBE-1', customerId: 'c1', customerName: 'عميل',
  items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 10, total: 10 }],
  subtotal: 10, discount: 0, total: 10, notes: '', date: '2026-12-12',
  createdAt: '2026-12-12T00:00:00.000Z', updatedAt: '2026-12-12T00:00:00.000Z'
}]);

await test('١) في expired: db-save بـ{internal:true} بيرفض (مش success)', async () => {
  const { res } = await ipc.call('db-save', payload, { replaceAll: true, internal: true });
  assert.equal(res && res.success, false, 'الحفظ عدّى بحارس الترخيص متخطّى: ' + JSON.stringify(res).slice(0, 160));
});

await test('٢) وصفر صفوف اتكتبت على القرص', async () => {
  const after = db.loadAllData();
  assert.equal(after.invoices.length, invoicesBefore, 'فاتورة اتكتبت والترخيص منتهٍ: ' + after.invoices.length + ' بدل ' + invoicesBefore);
  assert.equal(after.invoices.some((i) => i.id === 'inv-internal-probe'), false, 'الفاتورة التجريبية وصلت القرص');
});

await test('٣) والعلم `internal` بيتشال في هاندلر db-save', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
  // AGP-157: القنوات بقت تتسجل عن طريق الغلاف `handle(...)` اللي بيتحقق من إطار المرسل،
  // فالبحث عن `ipcMain.handle('db-save'` بقى بيدوّر على الشكل القديم ومش بيلاقي حاجة.
  const viaWrapper = src.indexOf("handle('db-save'");
  const viaRaw = src.indexOf("ipcMain.handle('db-save'");
  const start = viaWrapper > 0 ? viaWrapper : viaRaw;
  assert.ok(start > 0, 'مفيش هاندلر db-save');
  const next = (() => {
    const a = src.indexOf("handle('db-save'", start + 10);
    const b = src.indexOf("handle('db-load'", start + 10);
    return a > 0 ? a : b;
  })();
  const block = src.slice(start, next > 0 ? next : undefined);
  // ١٢ ديسمبر: `assert.match` بيفشل دايماً تحت عدّاد التنفيذ (مقاس: `assert.match('abc', /b/)` بيرمي
  // ERR_ASSERTION مع `--require tests/helpers/assert-counter.cjs`، وبينجح بدونه) — فالفحص بقى
  // `assert.ok(re.test(...))` اللي بيقيس نفس الحاجة وبيتنفّذ في البوابة.
  assert.ok(/delete\s+safeOptions\.internal/.test(block), 'db-save بيمرّر internal من الحمولة');
});

await test('٤) والمسارات الداخلية لسه بتنده القاعدة مباشرةً (internal مش محتاج IPC)', () => {
  const imp = fs.readFileSync(path.join(ROOT, 'electron', 'db.cjs'), 'utf8');
  assert.ok(/saveAllData\(checked\.data,\s*\{[^}]*internal:\s*true/.test(imp), 'importJson مش بيمرّر internal مباشرةً');
  const arch = fs.readFileSync(path.join(ROOT, 'electron', 'backupArchive.cjs'), 'utf8');
  assert.ok(/importJsonFromFile\(/.test(arch) && /fullRestore:\s*true/.test(arch), 'backupArchive مش بينده الاستيراد المتدفق بـfullRestore');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
