/**
 * AGP-174 (قرار المالك ١٥ ديسمبر ٩:٣٧ م) — ختم قاعدة البيانات **موقّع** بمفتاح مربوط بالجهاز.
 *
 * المقاس على البناء المسلَّم (`04a47638`): الختم كان بصمة SHA-256 **بلا مفتاح** في `db-seal.json`.
 * أي حد يفتح القاعدة بأداة SQL، يغيّر رقم، ويعيد حساب البصمة ويكتبها ⇒ البرنامج يقبل التعديل.
 *
 * الحارس بيحاكي بالحرف اللي المالك طلبه:
 *  ١) قاعدة نضيفة: الختم بيتكتب **موقّع**، والتحقق سليم (تحكّم إيجابي).
 *  ٢) البرنامج نفسه بيكتب ويعيد الختم ⇒ لسه سليم (مفيش رفض لقاعدة شغالة).
 *  ٣) **أداة SQL**: تعديل قيمة + إعادة حساب البصمة في `db-seal.json` ⇒ التعديل بيبان ويترفض.
 *  ٤) توافق: ختم قديم غير موقّع بيتقبل **مرة واحدة** (بيبان legacy)، والختم القديم الغلط بيترفض.
 *
 * **حد الحماية مكتوب هنا صريح:** المفتاح مربوط بالجهاز، فاللي عنده الجهاز ويقدر يوصل لمفتاح
 * الحماية (DPAPI) يقدر يوقّع برضه. اللي بنمنعه هو التعديل بأداة قاعدة بيانات — مش مهاجم ماسك
 * الجهاز. وDPAPI نفسه مش مقيس على لينكس: المقيس هنا **السياسة**، والتحقق من DPAPI محتاج تشغيل
 * ويندوز واحد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const safetyKey = require(path.join(ROOT, 'electron', 'safetyKey.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const { db, userData } = loadDbModule({ tag: 'agp174' });
// مفتاح الجهاز موجود (في الإنتاج بيتعمل تلقائيًا عند أول تشغيل؛ هنا بنجهّزه صريح).
safetyKey.ensureSafetyKey(userData);

// مسار ملف الختم جنب ملف القاعدة الفعلي (اللي البرنامج فاتحه).
const realSealPath = () => path.join(path.dirname(db.getDbPath()), 'db-seal.json');
const dbFilePath = () => db.getDbPath();
const readSeal = () => JSON.parse(fs.readFileSync(realSealPath(), 'utf8'));
const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('قاعدة نضيفة: الختم بيتكتب موقّع، والتحقق سليم', () => {
  db.saveAllData(basePayload());
  db.resignDbSeal(db.initDatabase());
  const seal = readSeal();
  assert.ok(seal && typeof seal.sig === 'string' && seal.sig.length > 0, 'الختم مكتوب بلا توقيع: ' + JSON.stringify(seal));
  assert.equal(seal.sigVersion, 1, 'إصدار التوقيع مش 1: ' + seal.sigVersion);
  const check = db.verifyDbSeal(db.initDatabase());
  assert.equal(check.match, true, 'التحقق رفض ختم البرنامج نفسه: ' + JSON.stringify(check));
  assert.equal(check.reason, 'ok', 'السبب مش ok: ' + JSON.stringify(check));
});

test('البرنامج بيكتب ويعيد الختم ⇒ القاعدة تفضل سليمة (مفيش رفض لقاعدة شغالة)', () => {
  const payload = basePayload();
  payload.customers = [...(payload.customers || []), { id: 'c9', name: 'عميل جديد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-12-01', updatedAt: '2026-12-01' }];
  const res = db.saveAllData(payload);
  assert.equal(res && res.success, true, 'الحفظ فشل: ' + JSON.stringify(res && res.error));
  db.resignDbSeal(db.initDatabase());
  const check = db.verifyDbSeal(db.initDatabase());
  assert.equal(check.match, true, 'قاعدة كتبها البرنامج نفسه اترفضت: ' + JSON.stringify(check));
});

test('أداة SQL: تعديل قيمة + إعادة حساب البصمة ⇒ التعديل بيبان ويترفض', () => {
  const database = db.initDatabase();
  database.prepare("UPDATE settings SET name = 'اسم متعدّل من برّه' WHERE id = 1").run();
  try { database.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* مش مانع */ }
  const dbFile = dbFilePath();
  const seal = readSeal();
  // المهاجم بيعيد حساب البصمة اللي كان البرنامج بيحسبها (بلا مفتاح) ويكتبها.
  const forged = { ...seal, sha256: sha256File(dbFile), size: fs.statSync(dbFile).size };
  fs.writeFileSync(realSealPath(), JSON.stringify(forged));
  const check = db.verifyDbSeal(db.initDatabase());
  assert.equal(check.match, false, 'تعديل بأداة SQL عدّى بعد إعادة حساب البصمة');
  assert.equal(check.reason, 'signature', 'الرفض مش مسمّى بالتوقيع: ' + JSON.stringify(check));
});

test('توافق: ختم قديم غير موقّع بيتقبل مرة واحدة وبيبان legacy', () => {
  const database = db.initDatabase();
  try { database.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* مش مانع */ }
  const dbFile = dbFilePath();
  const legacy = { sha256: sha256File(dbFile), size: fs.statSync(dbFile).size, at: new Date().toISOString() };
  fs.writeFileSync(realSealPath(), JSON.stringify(legacy));
  const check = db.verifyDbSeal(db.initDatabase());
  assert.equal(check.match, true, 'الختم القديم السليم اترفض — قاعدة عميل شغالة هتتقفل');
  assert.equal(check.legacy, true, 'الختم القديم ما اتعرفش كـlegacy: ' + JSON.stringify(check));
});

test('توافق: ختم قديم غلط (بصمة مختلفة) بيترفض', () => {
  const database = db.initDatabase();
  const wrong = { sha256: 'f'.repeat(64), size: 1, at: new Date().toISOString() };
  fs.writeFileSync(realSealPath(), JSON.stringify(wrong));
  const check = db.verifyDbSeal(database);
  assert.equal(check.match, false, 'بصمة غلط عدّت');
});

test('التوقيع بيتحسب على البصمة والحجم — تغيير الحجم بيكشفه التوقيع', () => {
  db.resignDbSeal(db.initDatabase());
  const seal = readSeal();
  const forged = { ...seal, size: Number(seal.size) + 1 };
  fs.writeFileSync(realSealPath(), JSON.stringify(forged));
  const check = db.verifyDbSeal(db.initDatabase());
  assert.equal(check.match, false, 'تغيير الحجم في الختم عدّى');
  assert.equal(check.reason, 'signature', 'الحجم مش محمي بالتوقيع: ' + JSON.stringify(check));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
