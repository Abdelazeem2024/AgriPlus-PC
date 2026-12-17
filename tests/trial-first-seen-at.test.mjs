/**
 * `trial_start` بتاريخ مستقبلي ما بيمدّدش التجربة.
 *
 * المقيس على 1.7.27: الحكم بيتحسب من «الآن» في كل مرة (`trialExpiredAt`)، فقاعدة اتزرعت وساعة
 * الجهاز مقدَّمة ٢٠ يوم بتدي ٥٠ يوم تجربة حقيقية بدل ٣٠. وقاعدة `trial_start` بتتكتب مرة واحدة
 * (`INSERT OR IGNORE`) فالمدة الزيادة بتفضل للأبد. (محاولة «المستقبلي يتقرا كأنه الآن» جوه الحكم
 * ما بتقفلش حاجة: الرقم نفسه هو اللي بيتحسب منه، فالساعة المقدَّمة بتشتري وقتاً حقيقياً.)
 *
 * الإصلاح: مفتاح `first_seen_at` في `meta` بيتكتب **مرة واحدة** في فتحة القاعدة
 * (`INSERT OR IGNORE`)، والقيمة الابتدائية = الأقدم بين «الآن» و`trial_start` لو كان ماضي.
 * بداية التجربة = `min(trial_start, first_seen_at)`.
 *
 * الحارس بيقيس على قاعدة حقيقية من `electron/db.cjs` نفسه، والساعة بتتقدّم بمفتاح المنتج
 * `trial_high_water` (نفس اللي الحكم بيقراه) — مش بساعة مصنوعة في التست.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { loadMainIpc } from './helpers/main-ipc-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

await loadMainIpc();
const db = require(path.join(ROOT, 'electron', 'db.cjs'));
const DAY = 24 * 60 * 60 * 1000;
const sqliteUtc = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

db.initDatabase();
const conn = () => db.initDatabase();
const get = (key) => conn().prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
const set = (key, value) => conn().prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
const del = (key) => conn().prepare('DELETE FROM meta WHERE key = ?').run(key);
const reopen = () => { db.closeDb(); return db.initDatabase(); };

const nowMs = Date.now();

// ١) التاريخ المستقبلي بيتقيّد بلحظة أول فتحة (مش بيتكتب زي ما هو).
await test('١) `trial_start` = الآن+20 يوم ⇒ `first_seen_at` بيتكتب بلحظة الفتحة، مش بالتاريخ المستقبلي', () => {
  del('first_seen_at');
  set('trial_start', sqliteUtc(nowMs + 20 * DAY));
  reopen();
  const firstSeen = get('first_seen_at');
  assert.ok(firstSeen, 'مفيش مفتاح first_seen_at في meta — التجربة لسه بتتحسب من trial_start لوحده');
  const fsMs = Date.parse(firstSeen);
  assert.ok(Number.isFinite(fsMs), 'first_seen_at مش تاريخ مقروء: ' + firstSeen);
  // ١٢ ديسمبر: القيمة بقت بتتقيّد بتاريخ البيلد كمان، فمش لازم تساوي «الآن» بالثانية —
  // المهم إنها **مش في المستقبل** وإنها قريبة (خلال يوم)، ومش التاريخ المستقبلي بتاع trial_start.
  assert.ok(fsMs <= Date.now() + 2000,
    'first_seen_at في المستقبل بـ' + Math.round((fsMs - Date.now()) / 1000) + ' ثانية');
  assert.ok(fsMs >= Date.now() - 24 * 60 * 60 * 1000,
    'first_seen_at أقدم من يوم: ' + new Date(fsMs).toISOString());
  assert.ok(fsMs < nowMs + 20 * DAY, 'first_seen_at واخد التاريخ المستقبلي زي ما هو');
});

// ٢) مكتوب مرة واحدة: فتحة تانية ما بتغيّرش القيمة، والقيمة الأقدم بتفضل.
await test('٢) المفتاح بيتكتب مرة واحدة وما بيتحدّثش في فتحة تانية', () => {
  const first = get('first_seen_at');
  assert.ok(first, 'المفتاح مش موجود قبل إعادة الفتح');
  reopen();
  assert.equal(get('first_seen_at'), first, 'إعادة فتح القاعدة غيّرت first_seen_at');
  const older = new Date(Date.now() - 20 * DAY).toISOString();
  set('first_seen_at', older);
  reopen();
  assert.equal(get('first_seen_at'), older, 'الفتحة التانية كتبت فوق القيمة الأقدم');
});

// ٣) ضابط: قاعدة بـ`trial_start` ماضي — نفس الحالة، ونفس حكم الانتهاء، زي 1.7.27 بالحرف.
await test('٣) ضابط: `trial_start` من ١٠ أيام ⇒ الحالة زي 1.7.27 ونفس حكم الانتهاء بالثانية', () => {
  const tenDaysAgo = sqliteUtc(nowMs - 10 * DAY);
  set('trial_start', tenDaysAgo);
  set('first_seen_at', tenDaysAgo);
  reopen();
  const gate = db.licenseGate();
  assert.equal(gate.state, 'unknown', 'حالة قاعدة تجربتها بدأت من ١٠ أيام اتغيّرت: ' + gate.state);
  assert.equal(gate.canWrite, true, 'الكتابة اتقفلت على قاعدة تجربتها من ١٠ أيام');
  const licenseState = require(path.join(ROOT, 'electron', 'licenseState.cjs'));
  const withFirstSeen = licenseState.trialExpiredAt(tenDaysAgo, nowMs, tenDaysAgo);
  const withoutFirstSeen = licenseState.trialExpiredAt(tenDaysAgo, nowMs);
  assert.equal(withFirstSeen, withoutFirstSeen, 'first_seen_at غيّر حكم الانتهاء لتجربة بدأت من ١٠ أيام');
  assert.equal(withFirstSeen, false, 'تجربة من ١٠ أيام بقت منتهية');
});

// ٤) الحكم بعد ٣٥ يوم: الشكل المستقبلي والشكل الحالي لازم يتصرفوا زي بعض (الاتنين منتهيين).
await test('٤) بعد ٣٥ يوم: `trial_start` = الآن+20 يوم زي `trial_start` = الآن بالظبط (منتهية)', () => {
  const at35 = nowMs + 35 * DAY;
  set('trial_high_water', String(at35));
  set('trial_start', sqliteUtc(nowMs + 20 * DAY));
  set('first_seen_at', new Date(nowMs).toISOString());
  reopen();
  const futureShaped = db.licenseGate();
  set('trial_start', sqliteUtc(nowMs));
  reopen();
  const nowShaped = db.licenseGate();
  assert.equal(futureShaped.state, nowShaped.state,
    'الحكم اختلف بين تاريخ مستقبلي وتاريخ حالي: ' + futureShaped.state + ' مقابل ' + nowShaped.state);
  assert.equal(futureShaped.state, 'expired', 'بعد ٣٥ يوم التجربة لسه مش منتهية: ' + futureShaped.state);
});

// ٥) ضابط: التصدير ما بيحملش المفتاح، فالنسخ والاستيراد ما يقدروش يحرّكوه.
await test('٥) ضابط: `loadAllData` (ومنه التصدير) ما بيحملش first_seen_at', () => {
  const payload = db.loadAllData();
  assert.equal(Object.prototype.hasOwnProperty.call(payload, 'firstSeenAt'), false, 'الحمولة فيها firstSeenAt');
  assert.equal(JSON.stringify(payload).includes('first_seen_at'), false, 'الحمولة فيها نص first_seen_at');
});

// ٦) ساعة مقدَّمة وقت أول تشغيل: السقف بقى تاريخ البيلد، مش ساعة الجهاز.
// قرار main (١٦ ديسمبر، نقلًا عن المالك): الساعة بتتكتب زي ما هي. ربط `first_seen_at` بتاريخ
// البيلد كان بيضر عميل حقيقي: أي حد بيركّب نسخة اتبنت من شهور بيلاقي التجربة خلصت قبل ما يفتحها.
// الثمن المعروف: مقدّم الساعة بياخد أيام تجربة زيادة — مقبول لأنه مش بيفتح أي ميزة مدفوعة
// (التفعيل لسه محتاج كود موقّع)، ومسجَّل كخطر مقبول في الليدجر.
await test('٦) قاعدة جديدة + ساعة مقدَّمة ٢٠ يوم ⇒ first_seen_at = ساعة الجهاز، والسقف = first_seen + ٣٠', () => {
  const fsMod = require(path.join(ROOT, 'electron', 'firstSeen.cjs'));
  const buildMs = Date.parse(JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'build-id.json'), 'utf8')).generatedAt);
  assert.ok(Number.isFinite(buildMs), 'مفيش تاريخ بيلد مقروء في build-id.json');
  const ahead = nowMs + 20 * DAY;
  const r = fsMod.computeFirstSeenAt({ nowMs: ahead, trialStart: sqliteUtc(ahead), buildMs });
  // `trial_start` المخزَّن ثانية كاملة، فالمقارنة بتسمح بفرق أقل من ثانية بينه وبين ساعة الجهاز.
  assert.ok(Math.abs(r.ms - ahead) < 1000, 'first_seen_at اتغيّر عن ساعة الجهاز: ' + new Date(r.ms).toISOString());
  assert.ok(['now', 'trial_start'].includes(r.cappedBy), 'السقف جه من "' + r.cappedBy + '" بدل ساعة الجهاز');
  // النتيجة اللي بتهم العميل: تاريخ الانتهاء = البداية + ٣٠، مش أقل منها ولا أطول.
  assert.ok(Math.abs((r.ms + 30 * DAY) - (ahead + 30 * DAY)) < 1000, 'تاريخ الانتهاء اتغيّر');
});

// ٧) استعادة نسخة: `first_seen_at` حالة جهاز — قيمة النسخة ما تغذّيهوش أبداً (قارئ D).
await test('٧) قيمة first_seen_at الجاية من نسخة مستعادة بتتجاهل — قيمة الجهاز تفوز بالحرف', () => {
  const deviceValue = new Date(nowMs - 2 * DAY).toISOString();
  set('first_seen_at', deviceValue);
  // محاكاة الاستعادة: القاعدة بقت فيها قيمة النسخة القديمة.
  set('first_seen_at', '2023-01-01T00:00:00.000Z');
  set('trial_start', sqliteUtc(nowMs - 2 * DAY));
  db.writeFirstSeenAt(deviceValue);
  assert.equal(get('first_seen_at'), deviceValue, 'قيمة النسخة القديمة فضلت: ' + get('first_seen_at'));
  reopen();
  assert.equal(get('first_seen_at'), deviceValue, 'بعد إعادة الفتح القيمة اتغيّرت');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
