/**
 * بندين من التحقق المستقل على 1.7.19 — الاتنين ترخيص، والاتنين بيخلّوا محل يشتغل بلا حق:
 *
 * ١) **الاستيراد بيكتب `trial_start`**: قاعدة تجربتها منتهية + استيراد JSON فيه `trialStart`
 *    = ٣٠ يوم جديدة، مكررة بلا حد (التصدير بيطلّع الحقل أصلاً). مسار الأرشيف ما بيكتبهوش —
 *    والاستيراد بقى بنفس القاعدة.
 * ٢) **شاشة الترخيص بتحكم من الصف**: صف دائم + حالة `expired`/`canWrite=false` ⇒ الشاشة
 *    «مفعّل» والبرنامج رافض يحفظ. الحكم من الحالة المحسوبة، مش من الصف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const { loadDbModule, basePayload } = await import('./helpers/db-harness.mjs');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== ١) الاستيراد ما بيكتبش trial_start ===\n');

await test('استيراد فيه trialStart جديد ⇒ القيمة على الجهاز ما بتتغيّرش، والرد بيقول اتجاهلت', () => {
  const { db, userData } = loadDbModule({ tag: 'trialimport' });
  db.initDatabase();
  // تجربة منتهية: نضبط البداية لسنة فاتت
  const oldStart = '2025-01-01T00:00:00.000Z';
  const { DatabaseSync } = require('node:sqlite');
  const p = typeof db.getDbPath === 'function' ? db.getDbPath() : path.join(userData, 'data', 'agri-plus.db');
  const raw = new DatabaseSync(p);
  raw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(oldStart);
  raw.close();
  // ١٥ ديسمبر: الكتابة المباشرة بتغيّر الملف بعد آخر ختم ⇒ الحفظ بعده كان بيترفض «اتغيّرت من برّه»
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }

  const payload = { ...basePayload(), trialStart: new Date().toISOString() };
  const res = db.saveAllData(payload, { replaceAll: true, fullRestore: true, internal: true });
  assert.ok(res && res.success, 'الحفظ فشل: ' + JSON.stringify(res).slice(0, 200));

  const after = new DatabaseSync(p);
  const now = after.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value;
  after.close();
  assert.equal(now, oldStart, 'الاستيراد كتب trial_start من الملف — ٣٠ يوم تجربة جديدة ببلاش');
  assert.equal(res.trialStartIgnored, true, 'الرد مش بيقول إن trialStart اتجاهل');
});

await test('ضابط: الحفظ العادي (بلا replaceAll) ما بيلمسش trial_start كمان', () => {
  const { db, userData } = loadDbModule({ tag: 'trialplain' });
  db.initDatabase();
  const { DatabaseSync } = require('node:sqlite');
  const p = typeof db.getDbPath === 'function' ? db.getDbPath() : path.join(userData, 'data', 'agri-plus.db');
  const raw = new DatabaseSync(p);
  // تجربة **سارية** (النهاردة) — التجربة المنتهية بترفض الكتابة بحق، وده مش موضوع الاختبار ده
  const fresh = new Date().toISOString();
  raw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(fresh);
  raw.close();
  try { db.resignDbSeal(db.initDatabase()); } catch { /* ignore */ }
  const res = db.saveAllData(basePayload(), {});
  assert.ok(res && res.success, 'الحفظ فشل');
  const after = new DatabaseSync(p);
  const now = after.prepare("SELECT value FROM meta WHERE key = 'trial_start'").get()?.value;
  after.close();
  assert.equal(now, fresh, 'الحفظ العادي غيّر trial_start');
});

console.log('\n=== ٢) شاشة الترخيص بتحكم من الحالة مش من الصف ===\n');

const out = path.join(os.tmpdir(), `licscreen-${process.pid}.mjs`);
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/db/storage.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  external: ['electron']
});
let caseNo = 0;
/**
 * كل حالة بتاخد **نسخة وحدة جديدة** من المخزن: `memoryCache` على مستوى الوحدة، فلو استخدمنا
 * نفس النسخة الحالة الأولى بتحكم على الباقي (وده اللي خلّى «valid» تطلع false أول مرة).
 */
async function validWith(license) {
  const data = { ...basePayload(), license, trialStart: '2020-01-01T00:00:00.000Z' };
  globalThis.localStorage = {
    getItem: (k) => (k === 'agri-plus-data' ? JSON.stringify(data) : null),
    setItem: () => undefined, removeItem: () => undefined
  };
  const store = await import(`file://${out}?case=${caseNo++}`);
  return store.isLicenseValid();
}

await test('صف دائم + الحالة expired ⇒ مش مفعّل (كان بيقول مفعّل)', async () => {
  assert.equal(await validWith({ activated: true, type: 'permanent', state: 'expired' }), false, 'الشاشة بتقول مفعّل والحالة منتهية');
});

await test('صف دائم + canWrite=false ⇒ مش مفعّل', async () => {
  assert.equal(await validWith({ activated: true, type: 'permanent', canWrite: false }), false, 'الشاشة بتقول مفعّل والبرنامج بيرفض يحفظ');
});

await test('صف دائم + الحالة valid ⇒ مفعّل', async () => {
  assert.equal(await validWith({ activated: true, type: 'permanent', state: 'valid' }), true, 'حالة صحيحة اترفضت');
});

await test('ضابط: صف دائم بلا state (بيانات قديمة) ⇒ مفعّل زي الأول', async () => {
  assert.equal(await validWith({ activated: true, type: 'permanent' }), true, 'حالة قايمة اتكسرت');
});

try { fs.unlinkSync(out); } catch { /* ignore */ }
console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
