/**
 * الحدود اللي بتخلي «خطر الساعة المقدَّمة» مقبولاً (قرار main ١٦ ديسمبر نقلًا عن المالك).
 *
 * القرار: `first_seen_at` بيتكتب بساعة الجهاز زي ما هي (مش بتاريخ البيلد)، لأن ربطه بالبيلد
 * بيضر عميل حقيقي ركّب نسخة قديمة. الثمن: مقدّم الساعة بياخد أيام تجربة زيادة.
 *
 * الحارس ده مابيقيسش «الساعة اتقفلت» — بيقيس الحدود اللي بتفضل لازم تتقفل:
 *  ١) تجربة منتهية ⇒ الكتابة مرفوضة فعلاً على القرص، والحالة expired و canWrite=false.
 *  ٢) الساعة ما بتفتحش ميزة مدفوعة: مفيش كود موقّع ⇒ الحالة عمرها ما تبقى activated.
 *  ٣) ساعة راجعة ما بتقصّرش تجربة عميل حقيقي: `first_seen_at` بيتكتب مرة واحدة وما بيتغيّرش.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const DAY = 24 * 60 * 60 * 1000;

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e && e.message ? e.message : e); failed++; }
};

// قاعدة معزولة: كل تشغيل في مجلد بيانات خاص بيه
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-risk-'));
process.on('exit', () => { try { fs.rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ } });
process.env.AGRI_USER_DATA = userData;

const { loadDbModule } = await import('./helpers/db-harness.mjs');
const { db } = loadDbModule({ tag: 'trial-risk' });
const ls = require(path.join(ROOT, 'electron', 'licenseState.cjs'));

const sqliteUtc = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const setMeta = (key, value) => { db.initDatabase().prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value); db.resignDbSeal(); };
const getMeta = (key) => db.initDatabase().prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
const invoiceCount = () => Number(db.initDatabase().prepare('SELECT COUNT(*) AS c FROM invoices').get().c);
const trialPayload = (id) => ({
  products: [], customers: [], returns: [], collections: [], stockReceipts: [], representativeReturns: [],
  representatives: [], payments: [], stockMovements: [], inventoryLayers: [], openingInventoryDocs: [],
  openingInventoryAdjustments: [], auditLogs: [],
  invoices: [{ id, number: 'INV-' + id, customerId: 'c1', customerName: 'عميل', items: [], subtotal: 100, discount: 0, total: 100, date: new Date().toLocaleDateString('en-CA'), paidAmount: 0, notes: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م' }
});
const stateFor = (trialStart) => {
  const built = ls.licenseStateInput({
    integrityResult: { checked: true, ok: true }, record: {}, machineIdHash: 'x',
    storedLicense: { activated: false, type: 'trial', expiresAt: null }, verification: null, trialStart
  });
  return ls.evaluateLicenseState(built.input);
};

console.log('\n=== حدود خطر الساعة المقبول ===\n');

test('١) تجربة منتهية: الكتابة مرفوضة على القرص والحالة expired · canWrite=false', () => {
  setMeta('trial_start', sqliteUtc(Date.now() - 40 * DAY));
  setMeta('first_seen_at', sqliteUtc(Date.now() - 40 * DAY));
  const before = invoiceCount();
  const res = db.saveAllData(trialPayload('expired-1'));
  assert.equal(res.success, false, 'الكتابة نجحت والتجربة منتهية: ' + JSON.stringify(res).slice(0, 160));
  assert.equal(invoiceCount(), before, 'صف اتكتب على القرص رغم الرفض');
  const st = stateFor(sqliteUtc(Date.now() - 40 * DAY));
  assert.equal(st.state, 'expired', 'الحالة ' + st.state);
  assert.equal(st.canWrite, false, 'canWrite لسه true');
});

test('٢) الساعة ما بتفتحش ميزة مدفوعة: بلا كود موقّع الحالة عمرها ما تبقى activated', () => {
  for (const trialStart of [null, sqliteUtc(Date.now() + 20 * DAY), sqliteUtc(Date.now() - 5 * DAY), sqliteUtc(Date.now() - 400 * DAY)]) {
    const st = stateFor(trialStart);
    assert.notEqual(st.state, 'activated', 'الحالة بقت activated بلا كود: ' + JSON.stringify(st));
    if (st.state === 'expired') assert.equal(st.canWrite, false, 'expired بيكتب: ' + JSON.stringify(st));
  }
});

test('٣) ساعة راجعة ما بتقصّرش تجربة عميل حقيقي: first_seen_at بيتكتب مرة وما بيتغيّرش', () => {
  const firstSeen = sqliteUtc(Date.now() - 3 * DAY);
  setMeta('first_seen_at', firstSeen);
  // إعادة فتح القاعدة (زي ما بيحصل في كل تشغيل) — القيمة ما تتغيّرش
  db.closeDb();
  db.initDatabase();
  assert.equal(getMeta('first_seen_at'), firstSeen, 'first_seen_at اتغيّر عند إعادة الفتح: ' + getMeta('first_seen_at'));
  // والساعة الراجعة ١٠ أيام ما بتحرّكش بداية التجربة
  const stored = Date.parse(String(getMeta('first_seen_at')).replace(' ', 'T') + 'Z');
  assert.ok(Math.abs(stored - (Date.now() - 3 * DAY)) < 60 * 1000, 'first_seen_at مش اللي اتكتب');
  const st = stateFor(sqliteUtc(stored));
  assert.notEqual(st.state, 'expired', 'تجربة عمرها ٣ أيام طلعت منتهية: ' + JSON.stringify(st));
  assert.equal(st.canWrite, true, 'تجربة سارية مقفولة: ' + JSON.stringify(st));
});

console.log('\n' + (failed === 0 ? `النتيجة: نجح (${passed} فحوص)` : `النتيجة: ${failed} فاشلة من ${passed + failed}`));
process.exit(failed === 0 ? 0 : 1);
