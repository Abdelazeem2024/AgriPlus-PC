/**
 * م9 · علامة «آخر تغيير قبل الإغلاق لم يُحفظ» بتتكتب عند الإغلاق الفاشل وما بتتمسحش بعد نجاح الحفظ.
 *
 * المقيس قبل: `writeUnsavedMarker` بتتنادى في `storage.ts:475` (فلاش الإغلاق)، و`clearUnsavedMarker`
 * بتتنادى مرة واحدة عند التحميل (`AppContext.tsx:269`). صفر مسار حفظ بينادي عليها ⇒ المحل بيفتح
 * على «آخر تغيير قبل الإغلاق لم يُحفظ» والبيانات محفوظة. وعلى جهة القاعدة نفس الحكاية:
 * `writePendingUnsavedMarker` بتكتب ملفاً عند الإغلاق وما فيه حاجة بتمسحه بعد نجاح كتابة لاحقة.
 *
 * الحالتين المطلوبتين: نجحت الكتابة ⇒ مفيش علامة · فشلت ⇒ العلامة موجودة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// ── جهة الشاشة (localStorage) ──
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); }
};
const bundle = path.join(os.tmpdir(), `unsaved-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/db/storage.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' }
});
const S = await import(bundle);

// ١٢ ديسمبر (المراجع العدائي): الانتظار كان ٤٠٠ مللي ثابتة، فتحت التزامن (٤–٨ حراس مع بعض) الشرط
// ما بيلحقش يتحقق والحارس بيحمرّ مرة ويخضر مرة. الانتظار بقى على الشرط نفسه بمهلة سقف.
const waitFor = async (pred, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (pred()) return true; await new Promise((r) => setTimeout(r, 20)); }
  return pred();
};

function stubApi(saveResult) {
  globalThis.window = { electronAPI: { dbLoad: async () => ({ success: true, data: basePayload() }), dbSave: async () => saveResult } };
}

// التهيئة: الحفظ ممنوع قبل ما القاعدة تبقى ready — نفس اللي بيحصل في التطبيق عند الفتح.
await S.loadDataAsync();

await test('نجحت الكتابة ⇒ العلامة اتسمحت', async () => {
  store.set('agri_unsaved_at_close', new Date().toISOString());
  stubApi({ success: true });
  await S.saveData(basePayload());
  await waitFor(() => !store.has('agri_unsaved_at_close'));
  assert.equal(store.has('agri_unsaved_at_close'), false, 'العلامة فضلت بعد حفظ ناجح');
});

await test('فشلت الكتابة ⇒ العلامة موجودة', async () => {
  store.set('agri_unsaved_at_close', new Date().toISOString());
  stubApi({ success: false, error: 'القاعدة مش قابلة للكتابة' });
  await S.saveData(basePayload());
  // فشل الكتابة: العلامة المفروض تفضل — الانتظار على ظهور الشرط مش على ساعة
  await waitFor(() => store.has('agri_unsaved_at_close'), 1500);
  assert.equal(store.has('agri_unsaved_at_close'), true, 'العلامة اتمسحت والكتابة فشلت');
});

// ── جهة القاعدة (ملف على القرص) ──
const { db, userData } = loadDbModule({ tag: 'm9' });
const markerPath = path.join(userData, 'pending-unsaved.marker');

await test('القاعدة: حفظ ناجح بيمسح ملف العلامة', () => {
  fs.writeFileSync(markerPath, JSON.stringify({ at: new Date().toISOString() }), 'utf8');
  assert.equal(fs.existsSync(markerPath), true, 'التجهيز: العلامة ما اتكتبتش');
  const res = db.saveAllData(basePayload(), { replaceAll: true });
  assert.equal(res && res.success, true, 'الحفظ فشل: ' + JSON.stringify(res && res.error));
  assert.equal(fs.existsSync(markerPath), false, 'ملف العلامة فضل بعد حفظ ناجح');
});

await test('القاعدة: حفظ مرفوض بيسيب العلامة', () => {
  fs.writeFileSync(markerPath, JSON.stringify({ at: new Date().toISOString() }), 'utf8');
  const bad = { ...basePayload(), customers: [{ id: 'c1', name: '', createdAt: '' }] };
  const res = db.saveAllData(bad, { replaceAll: true });
  assert.equal(res && res.success, false, 'الحفظ المرفوض عدّى');
  assert.equal(fs.existsSync(markerPath), true, 'العلامة اتمسحت والحفظ اترفض');
});

// ── الحالة اللي عدّت من غير ما حد يشوفها (قياس القارئ، ١١ ديسمبر) ──
// `closePending` كانت معناها «كان فيه تغيير معلّق أول الفلاش» مش «الطابور ما فرغش»، فحفظ إغلاق
// ناجح وطابوره فرغ كان بيسيب علامة على القرص، والفتح اللي بعده يقول «آخر تغيير لم يُحفظ» وهو محفوظ.

await test('إغلاق وطابوره فرغ ⇒ closePending=false ومفيش علامة على الوسيط', async () => {
  const seen = [];
  globalThis.window = { electronAPI: {
    dbLoad: async () => ({ success: true, data: basePayload() }),
    dbSave: async (_p, opts) => { seen.push(opts || {}); return { success: true }; }
  } };
  S.registerMutationDrain(async () => { /* بيفرغ فوراً */ });
  store.delete('agri_unsaved_at_close');
  // التجهيز الحاسم: حفظ معلّق في الطابور (pendingCache موجود) — من غيره الفرق مش بيبان أصلاً،
  // والقياس اللي كشف العيب كان على حفظ إغلاق وفيه تغيير معلّق لحظةَ الفلاش.
  const pending = S.saveData(basePayload());
  const res = await S.flushToSqlite(basePayload());
  await pending.catch(() => {});
  assert.equal(res && res.success, true, 'الفلاش فشل');
  assert.equal(seen.length, 1, 'dbSave ما اتناداش');
  assert.equal(seen[0].closePending, false, 'closePending=' + seen[0].closePending);
  assert.equal(store.has('agri_unsaved_at_close'), false, 'علامة الوسيط اتكتبت والطابور فرغ');
  S.registerMutationDrain(null);
});

await test('القاعدة: إغلاق وطابوره فرغ ⇒ مفيش ملف علامة ومفيش إشعار عند الفتح', () => {
  fs.rmSync(markerPath, { force: true });
  const res = db.saveAllData(basePayload(), { replaceAll: true, closeFlush: true, closePending: false });
  assert.equal(res && res.success, true, 'الحفظ فشل: ' + JSON.stringify(res && res.error));
  assert.equal(fs.existsSync(markerPath), false, 'ملف العلامة اتكتب وحفظ الإغلاق طابوره فرغ');
  const d = db.loadAllData();
  assert.equal(!!d.pendingUnsavedNotice, false, 'إشعار «مش محفوظ» طلع والطابور فرغ');
});

await test('القاعدة: إغلاق وطابوره معلَّق ⇒ ملف علامة وإشعار عند الفتح', () => {
  fs.rmSync(markerPath, { force: true });
  db.saveAllData(basePayload(), { replaceAll: true, closeFlush: true, closePending: true });
  assert.equal(fs.existsSync(markerPath), true, 'العلامة ما اتكتبتش والطابور معلَّق');
  const d = db.loadAllData();
  assert.ok(!!d.pendingUnsavedNotice, 'مفيش إشعار والطابور معلَّق');
});

console.log(`النتيجة: ${passed} ناجحة، ${failed} فاشلة`);
process.exit(failed === 0 ? 0 : 1);
