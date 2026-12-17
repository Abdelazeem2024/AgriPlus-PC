/**
 * AGP-156 (PC-040 · R-034) — «تجاوزات تعيين الكلمة» على مسار الحفظ العادي.
 *
 * المقاس على البناء المسلَّم `04a47638`: `saveAllData` كان بياخد كلمة سر الأرباح من الحمولة في
 * **فرعين** — `settings.profitPassword` نصاً، و`settings.settingsPasswordHash` هاشاً — بلا كلمة
 * قديمة وبلا طول أدنى وبلا رفض الافتراضي القديم. أي مستدعي `dbSave` يبعت السر يغيّره بصامت،
 * فكل حراسة `setProfitPassword` كانت بتتلف من الباب الجانبي. الأثر المقيس: سر المحل بيضيع،
 * و«1234» بتقفل الصفحة بصامت (المخزَّن بقى افتراضي ⇒ يُقرأ «لسه ما اتعيّنتش»)، و«abc» بتفتح.
 *
 * الحارس بيقيس **قيمة العمود قبل/بعد** لكل فرع لوحده، ومعاه `verify(old).valid` و`verify(من الملف)`.
 * مش بيقيس الطول ولا `hasProfitPassword`: القراية بترفض الافتراضي المخزَّن كـ«لسه ما اتعيّنتش»،
 * فحارس بيسأل `verify('1234')` بيبقى أخضر والكتابة حصلت. القاعدة: العمود نفسه هو الحكم.
 */
import assert from 'node:assert/strict';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'agp156-bypass' });

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

const column = () => {
  const row = db.liveDatabase().prepare('SELECT profit_password AS v FROM settings WHERE id = 1').get();
  return String((row && row.v) || '');
};
// تجهيز حالة معلومة: العمود بقى هاش السر المطلوب (أو فاضي = محل جديد لسه ما عيّنش).
const seed = (plain) => {
  db.liveDatabase().prepare('UPDATE settings SET profit_password = ? WHERE id = 1')
    .run(plain ? db.hashProfitPassword(plain) : '');
  db.resignDbSeal(db.initDatabase());
};
const save = (settings) => {
  const payload = basePayload();
  payload.settings = { ...(payload.settings || {}), ...settings };
  const res = db.saveAllData(payload);
  db.resignDbSeal(db.initDatabase());
  return res;
};
const verify = (pw) => db.verifyProfitPassword(pw);

const OLD = 'shop-pass-9';

// ── الفرع الأول: settings.profitPassword ─────────────────────────────────────

test('فرع profitPassword — سر جديد من الحفظ: العمود ما اتلمسش والسر القديم لسه بيفتح', () => {
  seed(OLD);
  const before = column();
  save({ profitPassword: 'attacker-pass-9' });
  const after = column();
  assert.equal(after, before, 'العمود اتغيّر من مسار الحفظ: ' + before.slice(0, 12) + ' ⇒ ' + after.slice(0, 12));
  assert.equal(verify(OLD).valid, true, 'السر القديم بَطَل — التجاوز لسه موجود');
  assert.equal(verify('attacker-pass-9').valid, false, 'سر جاي من الحفظ فتح الصفحة');
});

test('فرع profitPassword — «1234» من الحفظ: العمود ما اتلمسش ومفيش قفل صامت لصاحب المحل', () => {
  seed(OLD);
  const before = column();
  save({ profitPassword: '1234' });
  const after = column();
  assert.equal(after, before, '«1234» اتكتبت في العمود — ضاع سر المحل وحلّ محلها الافتراضي');
  assert.equal(verify(OLD).valid, true, 'السر القديم بَطَل بعد حفظ «1234»');
  assert.equal(verify('1234').valid, false, '«1234» بقت تفتح الأرباح');
  assert.equal(verify(OLD).hasPassword, true, 'المحل بقى «لسه ما عيّنش» — قفل صامت');
});

test('فرع profitPassword — سر قصير «abc» من الحفظ: العمود ما اتلمسش و«abc» ما بتفتحش', () => {
  seed(OLD);
  const before = column();
  save({ profitPassword: 'abc' });
  assert.equal(column(), before, 'كلمة ٣ حروف من الحفظ كتبت العمود');
  assert.equal(verify('abc').valid, false, 'كلمة ٣ حروف بقت بتفتح الأرباح');
  assert.equal(verify(OLD).valid, true, 'السر القديم بَطَل');
});

// ── الفرع التاني: settings.settingsPasswordHash ──────────────────────────────

test('فرع settingsPasswordHash — هاش جاهز من الحفظ: العمود ما اتلمسش', () => {
  seed(OLD);
  const before = column();
  save({ profitPassword: '', settingsPasswordHash: db.hashProfitPassword('evil-pass-9') });
  assert.equal(column(), before, 'هاش جاي من الحمولة حل محل سر المحل');
  assert.equal(verify('evil-pass-9').valid, false, 'الهاش الجاي من الحفظ بيفتح الأرباح');
  assert.equal(verify(OLD).valid, true, 'السر القديم بَطَل');
});

// ── التعيين الأول لازم يفضل شغّال (الإصلاح ما يقفلش الميزة) ─────────────────

test('قاعدة بلا سر: التعيين الأول من profitPassword بيمشي ويكتب هاش', () => {
  seed('');
  save({ profitPassword: 'first-pass-1' });
  assert.ok(column().length > 0, 'التعيين الأول من مسار الحفظ ما كتبش حاجة');
  assert.equal(verify('first-pass-1').valid, true, 'التعيين الأول اترفض');
});

test('قاعدة بلا سر: التعيين الأول من settingsPasswordHash بيمشي', () => {
  seed('');
  save({ profitPassword: '', settingsPasswordHash: db.hashProfitPassword('first-hash-1') });
  assert.ok(column().length > 0, 'التعيين الأول بالهاش ما كتبش حاجة');
  assert.equal(verify('first-hash-1').valid, true, 'التعيين الأول بالهاش اترفض');
});

// ── مسار الاستيراد/الاستعادة: preserveSecrets ───────────────────────────────

test('preserveSecrets مع سر في الحمولة: العمود ما اتلمسش', () => {
  seed(OLD);
  const before = column();
  const payload = basePayload();
  payload.settings = { ...(payload.settings || {}), profitPassword: 'from-a-file-9' };
  db.saveAllData(payload, { preserveSecrets: true });
  db.resignDbSeal(db.initDatabase());
  assert.equal(column(), before, 'حفظ بـpreserveSecrets كتب السر');
  assert.equal(verify(OLD).valid, true);
  assert.equal(verify('from-a-file-9').valid, false);
});

// ── التغيير الشرعي لسه شغّال ────────────────────────────────────────────────

test('التغيير المشروع بكلمة قديمة صح لسه شغّال، والغلط مرفوض', () => {
  seed(OLD);
  const ok = db.setProfitPassword(OLD, 'new-shop-pass-7');
  assert.equal(ok && ok.success, true, 'التغيير الشرعي اترفض: ' + JSON.stringify(ok));
  assert.equal(verify('new-shop-pass-7').valid, true);
  const wrong = db.setProfitPassword('wrong-old-pass', 'another-pass-1');
  assert.equal(wrong && wrong.success, false, 'التغيير بكلمة قديمة غلط اتحقق');
  assert.equal(verify('new-shop-pass-7').valid, true);
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
