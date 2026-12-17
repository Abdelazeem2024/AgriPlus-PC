/**
 * المرحلة 3 — البند 36: سياسة فشل متدرجة لفحص السلامة.
 *
 * العطل اللي بيقيسه: فحص السلامة كان بيقرا ملف البيان مرة واحدة، وأي خطأ قراءة عابر
 * (ملف مقفول من برنامج الحماية، قرص مشغول، كتابة نصفية) كان بيتترجم «فشل»، و`license-validate`
 * بترفض كل كود، فالمحل الدافع يتقفل ويقع على التجربة. والفحص كمان ما كانش بيحفظ آخر حالة
 * موثوقة، فمافيش حاجة يرجع لها.
 *
 * السياسة المطلوبة: ثلاث محاولات قراءة، آخر حالة موثوقة محفوظة، والفشل يُعلن فقط عند
 * عدم تطابق فعلي (أو ملف كان في البيان واختفى). بلا بيان إطلاقاً = السلوك القديم (تطوير).
 *
 * الاختبار بينادي الوحدة مباشرة بلا Electron.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const integrity = require('../electron/integrity.cjs');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const WATCHED = integrity.WATCHED_FILES;

function makeShop(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `agri-integrity-${tag}-`));
  for (const f of WATCHED) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), `// ${f} v1\n`, 'utf8');
  }
  return {
    dir,
    manifestPath: path.join(dir, 'integrity-manifest.json'),
    statePath: path.join(dir, 'userData', 'integrity-state.json')
  };
}

function opts(shop, extra = {}) {
  return {
    dir: shop.dir,
    manifestPath: shop.manifestPath,
    statePath: shop.statePath,
    watchedFiles: WATCHED,
    retryDelayMs: 1,
    ...extra
  };
}

// ── (ج) بلا بيان إطلاقاً: السلوك كما هو ──────────────────────────────────────
test('(ج) بلا بيان (بيئة تطوير): لا فحص ولا فشل، والسلوك كما هو', () => {
  const shop = makeShop('nomanifest');
  const r = integrity.checkIntegrity(opts(shop));
  assert.equal(r.ok, true, 'ok=' + r.ok);
  assert.equal(r.checked, false, 'checked=' + r.checked);
  assert.equal(r.degraded, false);
  assert.equal(r.source, 'none');
  assert.deepEqual(r.mismatches, []);
});

// ── الأساس: فحص ناجح يسجّل آخر حالة موثوقة ───────────────────────────────────
test('فحص ناجح: ok و checked، والملف الحقيقي ما بيفشلش، وآخر حالة موثوقة تُكتب', () => {
  const shop = makeShop('green');
  integrity.generateManifest(opts(shop));
  const r = integrity.checkIntegrity(opts(shop));
  assert.equal(r.ok, true);
  assert.equal(r.checked, true);
  assert.equal(r.degraded, false);
  assert.equal(r.source, 'manifest');
  assert.equal(fs.existsSync(shop.statePath), true, 'ملف الحالة ما اتكتبش');
  const state = JSON.parse(fs.readFileSync(shop.statePath, 'utf8'));
  assert.equal(state.ok, true);
  assert.equal(typeof state.at, 'string');
});

// ── (أ) البيان مقفول مؤقتاً: الترخيص يبقى صالحاً من آخر حالة موثوقة ──────────
test('(أ) البيان مقفول: ثلاث محاولات، مافيش فشل، والترخيص من آخر حالة موثوقة', () => {
  const shop = makeShop('locked');
  integrity.generateManifest(opts(shop));
  assert.equal(integrity.checkIntegrity(opts(shop)).source, 'manifest'); // الحالة الموثوقة اتسجلت
  const trustedAt = JSON.parse(fs.readFileSync(shop.statePath, 'utf8')).at;

  // تحذير نطاق: chmod 0o000 بيمنع القراءة على لينكس/ماك. على ويندوز المستخدم صاحب الملف
  // بيقرا الملف حتى مع هذا القفل، فالحالة دي **مثبتة على لينكس فقط**، ومسار EBUSY/EPERM
  // الحقيقي (ملف مفتوح حصرياً من عملية تانية أو مضاد فيروسات) مش مقيس هنا ولا في أي مكان
  // على المنصة — حدّه جهاز ويندوز حقيقي. الاختبار بيثبت منطق «المحاولات ثم آخر حالة موثوقة»،
  // مش إن ويندوز بيرمي EBUSY.
  fs.chmodSync(shop.manifestPath, 0o000); // قفل مؤقت (لينكس فقط)
  let r;
  try {
    r = integrity.checkIntegrity(opts(shop));
  } finally {
    fs.chmodSync(shop.manifestPath, 0o644);
  }
  assert.equal(r.ok, true, 'الفحص فشل على قفل عابر: ' + JSON.stringify(r));
  assert.equal(r.checked, true);
  assert.equal(r.degraded, true);
  assert.equal(r.source, 'last-trusted');
  assert.equal(r.attempts, 3, 'المحاولات: ' + r.attempts);
  assert.deepEqual(r.mismatches, []);
  assert.equal(r.trustedAt, trustedAt);
  assert.ok(r.message && r.message.length > 0, 'مافيش رسالة توضّح إن التحقق ما تمّش');

  // وبعد فك القفل بيرجع طبيعي — يعني القفل ما سابش أثر
  const after = integrity.checkIntegrity(opts(shop));
  assert.equal(after.ok, true);
  assert.equal(after.degraded, false);
  assert.equal(after.source, 'manifest');
});

test('(أ) كتابة نصفية في البيان (JSON تالف) بعد فحص ناجح: مافيش فشل، آخر حالة موثوقة سارية', () => {
  const shop = makeShop('torn');
  integrity.generateManifest(opts(shop));
  integrity.checkIntegrity(opts(shop));
  fs.writeFileSync(shop.manifestPath, '{ "license.cjs": "abc"', 'utf8'); // مقطوع في النص
  const r = integrity.checkIntegrity(opts(shop));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.degraded, true);
  assert.equal(r.source, 'last-trusted');
  assert.equal(r.attempts, 3);
});

test('أول تشغيل ببيان تالف وبلا حالة موثوقة: ما يُسقطش الترخيص (خطأ قراءة مش عدم تطابق)', () => {
  const shop = makeShop('tornfirst');
  fs.writeFileSync(shop.manifestPath, 'not json at all', 'utf8');
  const r = integrity.checkIntegrity(opts(shop));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.degraded, true);
  assert.equal(r.source, 'unreadable');
  assert.deepEqual(r.mismatches, []);
  assert.ok(r.message.length > 0);
});

// ── (ب) تغيير بايت في ملف مراقب: فشل صريح برسالة ─────────────────────────────
test('(ب) بايت واحد اتغيّر في license.cjs: فشل صريح، الرسالة بتسمّي الملف', () => {
  const shop = makeShop('tamper');
  integrity.generateManifest(opts(shop));
  const before = integrity.checkIntegrity(opts(shop));
  assert.equal(before.ok, true);
  const p = path.join(shop.dir, 'license.cjs');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8') + '// x\n', 'utf8');
  const r = integrity.checkIntegrity(opts(shop));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.checked, true);
  assert.deepEqual(r.mismatches, ['license.cjs']);
  assert.ok(r.message.includes('license.cjs'), 'الرسالة ما سمّتش الملف: ' + r.message);
});

test('(ب) ملف مراقب اختفى: فشل صريح بيقول مفقود', () => {
  const shop = makeShop('missing');
  integrity.generateManifest(opts(shop));
  fs.unlinkSync(path.join(shop.dir, 'db.cjs'));
  const r = integrity.checkIntegrity(opts(shop));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.deepEqual(r.mismatches, ['db.cjs (مفقود)']);
  assert.ok(r.message.includes('db.cjs'));
});

// ── الأثر على مسار الترخيص: البوابة بقت الكود المتحقق (حكم 19:41) ──────────────
// الدالة القديمة integrityAllowsLicenseWrite اتشالت لأنها بقت ميتة. القياس السلوكي للبوابة
// (بيان مقفول/متعدَّل + كود صحيح → الصف بيتكتب) في tests/item36-license-row-real.test.mjs (و-1 وو-2).
test('حالة الفحص بتوصل للآلة بمسمّياتها: مقفول ≠ تعديل', () => {
  const { integrityStatusOf } = require('../electron/licenseState.cjs');
  const shop = makeShop('license');
  integrity.generateManifest(opts(shop));
  integrity.checkIntegrity(opts(shop));
  fs.chmodSync(shop.manifestPath, 0o000);
  let locked;
  try { locked = integrity.checkIntegrity(opts(shop)); } finally { fs.chmodSync(shop.manifestPath, 0o644); }
  assert.equal(locked.checked, true);
  assert.equal(locked.degraded, true);
  assert.equal(integrityStatusOf(locked), 'error', 'القفل العابر اتحسب تعديلاً');
  fs.writeFileSync(path.join(shop.dir, 'license.cjs'), '// hacked\n', 'utf8');
  assert.equal(integrityStatusOf(integrity.checkIntegrity(opts(shop))), 'mismatch', 'تلاعب فعلي ما اتسمّاش');
});

test('15) عدّاد غير المقروء لكل ملف: تبادل build-id والبيان ما بيجمعش العدّ (القارئ A)', () => {
  const shop = makeShop('counters');
  integrity.generateManifest(opts(shop));
  fs.writeFileSync(path.join(shop.dir, 'build-id.json'), '{ "buildId": ', 'utf8'); // موجود ومقطوع
  const lockedManifest = path.join(shop.dir, 'locked-manifest.json');
  fs.writeFileSync(lockedManifest, '{ "license.cjs": ', 'utf8');
  // حد التصعيد 2 عشان الحالة المسمّاة تطلع في الإقلاع التالت (build-id مقفول مرتين مش تلاتة)
  const bootBuildId = opts(shop, { packaged: true, boot: true, maxConsecutiveUnreadable: 2 });
  const bootManifest = opts(shop, { packaged: true, boot: true, manifestPath: lockedManifest, maxConsecutiveUnreadable: 2 });
  const r1 = integrity.checkIntegrity(bootBuildId);
  const r2 = integrity.checkIntegrity(bootManifest);
  const r3 = integrity.checkIntegrity(bootBuildId);
  assert.equal(r1.ok, true); assert.equal(r2.ok, true);
  assert.equal(r3.kind, 'build_id_unreadable', JSON.stringify(r3));
  assert.equal(r3.consecutiveUnreadable, 2, 'العدّ اتجمع عبر ملفين: ' + r3.consecutiveUnreadable);
  // بند 6: الرسالة بتسمّي كل مصدر بعدّده — مفيش «منذ 2 إقلاعات» واحدة مبهمة.
  // في الإقلاع التالت البيان اتقرا تماماً، فمصدر واحد بس مقفول — وبيتسمّى برضه بعدّده.
  assert.ok(r3.message.startsWith('ملف build-id مقفول من إقلاعين'), r3.message);
  assert.equal(/محاولات/.test(r3.message), false, 'رقم المحاولات في الجملة: ' + r3.message);
});

// ── آلة حالات الترخيص (حكم المالك: tampered > expired > needs_reactivation > valid) ──
const { evaluateLicenseState } = require('../electron/licenseState.cjs');
const NOW = new Date('2026-12-10T12:00:00Z');
const ev = (input) => evaluateLicenseState({ now: NOW, ...input });

test('حالة valid: قراءة وكتابة ونسخ', () => {
  const r = ev({ integrity: { status: 'ok' }, fingerprint: { status: 'same' }, expiry: { status: 'valid' } });
  assert.equal(r.state, 'valid');
  assert.equal(r.canRead, true);
  assert.equal(r.canWrite, true);
  assert.equal(r.canBackupExport, true);
});

test('الخطأ العابر ليس حالة: لا يغيّر الحالة إطلاقاً', () => {
  const staysValid = ev({ integrity: { status: 'error', reason: 'EBUSY' }, expiry: { status: 'valid' }, fingerprint: { status: 'same' }, record: { lastState: 'valid' } });
  assert.equal(staysValid.state, 'valid', 'الخطأ العابر أسقط الترخيص');
  assert.equal(staysValid.canWrite, true);
  assert.equal(staysValid.transient, true);
  // ولا يرقّي حالة أدنى: انتهاء حقيقي + خطأ عابر يفضل انتهاء
  const staysExpired = ev({ integrity: { status: 'error' }, expiry: { status: 'expired' }, fingerprint: { status: 'same' }, record: { lastState: 'expired' } });
  assert.equal(staysExpired.state, 'expired', 'خطأ عابر رجّع ترخيصاً منتهياً إلى صالح');
  assert.equal(staysExpired.canWrite, false);
});

test('بصمة متغيّرة اليوم: needs_reactivation، كتابة 14 يوماً، والبيانات مفتوحة', () => {
  const r = ev({ fingerprint: { status: 'changed', changedAt: NOW } });
  assert.equal(r.state, 'needs_reactivation');
  assert.equal(r.canRead, true);
  assert.equal(r.canWrite, true);
  assert.equal(r.canBackupExport, true);
  assert.equal(r.graceDaysLeft, 14);
});

test('بصمة متغيّرة بعد 14 يوماً: قراءة فقط، والحالة نفسها، والبيانات ما اتقفلتش', () => {
  const changedAt = new Date(NOW.getTime() - 14 * 24 * 60 * 60 * 1000);
  const r = ev({ fingerprint: { status: 'changed', changedAt } });
  assert.equal(r.state, 'needs_reactivation');
  assert.equal(r.canRead, true);
  assert.equal(r.canWrite, false, 'بعد المهلة لازم قراءة فقط');
  assert.equal(r.canBackupExport, true);
  assert.equal(r.graceDaysLeft, 0);
});

test('قبول البصمة القديمة مرة واحدة: الحالة ترجع valid وتُختم في السجل', () => {
  // بعد تصحيح 18:15: القبول بقى فعلاً مخزَّناً (record.oldAcceptedAt) ومُستهلكاً بطلب صريح،
  // بدل ما يكون حقلاً في بصمة الحالة.
  const r = ev({ integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: { status: 'changed', changedAt: NOW }, acceptOldFingerprint: true });
  assert.equal(r.state, 'valid');
  assert.equal(r.canWrite, true);
  assert.equal(typeof r.recordPatch.oldAcceptedAt, 'string');
});

test('منتهي: قراءة فقط فوراً بلا مهلة، والنسخ مسموح', () => {
  const r = ev({ expiry: { status: 'expired', expiresAt: '2026-12-01' } });
  assert.equal(r.state, 'expired');
  assert.equal(r.canRead, true);
  assert.equal(r.canWrite, false);
  assert.equal(r.canBackupExport, true);
  assert.equal(r.graceDaysLeft, null);
});

test('متلاعب به: فشل صريح برسالة تسمّي الملف، قراءة فقط، تصدير مسموح', () => {
  const r = ev({ integrity: { status: 'mismatch', files: ['license.cjs'] } });
  assert.equal(r.state, 'tampered');
  assert.equal(r.canRead, true);
  assert.equal(r.canWrite, false);
  assert.equal(r.canBackupExport, true);
  assert.match(r.message, /license\.cjs/);
});

test('الترتيب عند التعارض: tampered > expired > needs_reactivation', () => {
  assert.equal(ev({ integrity: { status: 'mismatch' }, expiry: { status: 'expired' }, fingerprint: { status: 'changed', changedAt: NOW } }).state, 'tampered');
  assert.equal(ev({ expiry: { status: 'expired' }, fingerprint: { status: 'changed', changedAt: NOW } }).state, 'expired');
  assert.equal(ev({ fingerprint: { status: 'changed', changedAt: NOW } }).state, 'needs_reactivation');
});

test('النسخ والتصدير مسموحان في كل الحالات', () => {
  const all = [
    { integrity: { status: 'ok' } },
    { fingerprint: { status: 'changed', changedAt: NOW } },
    { expiry: { status: 'expired' } },
    { integrity: { status: 'mismatch' } }
  ];
  for (const input of all) {
    assert.equal(ev(input).canBackupExport, true, 'النسخ اتمنع في حالة: ' + ev(input).state);
  }
});

// ── فجوات المدقق والقارئ A على 3cc3442f (18:15) ─────────────────────────────
test('1) دليل الانتهاء يغلب آخر حالة موثوقة: خطأ عابر + منتهي + previousState=valid → expired', () => {
  const r = ev({ integrity: { status: 'error' }, expiry: { status: 'expired' }, fingerprint: { status: 'same' }, record: { lastState: 'valid' } });
  assert.equal(r.state, 'expired', 'الحالة رجعت ' + r.state + ' — الانتهاء اتغطّى بالحالة السابقة');
  assert.equal(r.canWrite, false);
  assert.equal(r.transient, true);
});

test('5) الاستدعاء الفاضي {} ما يرجعش valid، وfingerprint unknown ليها صف في الجدول', () => {
  const empty = evaluateLicenseState({ now: NOW });
  assert.equal(empty.state, 'unknown', 'الاستدعاء الفاضي رجّع ' + empty.state);
  assert.equal(empty.canWrite, true, 'R3: unknown يكتب (ويتسمّى السبب)');
  assert.ok(empty.reasons && empty.reasons.length > 0, 'unknown بلا سبب مسمّى');
  const fpUnknown = ev({ integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: { status: 'unknown' } });
  assert.equal(fpUnknown.state, 'unknown', 'بصمة مجهولة رجّعت ' + fpUnknown.state);
  assert.ok(fpUnknown.reasons.includes('fingerprint_unknown'));
});

test('3) قبول البصمة القديمة مرة واحدة (دالة فقط — بلا مستدعٍ حتى بند 30): المرة التانية needs_reactivation', () => {
  const first = ev({ integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: { status: 'changed' }, acceptOldFingerprint: true });
  assert.equal(first.state, 'valid');
  assert.equal(typeof first.recordPatch.oldAcceptedAt, 'string', 'مافيش ختم للقبول في السجل');
  const second = ev({
    integrity: { status: 'ok' }, expiry: { status: 'valid' },
    fingerprint: { status: 'changed' }, acceptOldFingerprint: true,
    record: { oldAcceptedAt: first.recordPatch.oldAcceptedAt, firstDifferedAt: first.recordPatch.firstDifferedAt }
  });
  assert.equal(second.state, 'needs_reactivation', 'القبول اتكرر — الحالة ' + second.state);
});

test('4) المهلة مقصوصة 0..14، وchangedAt في المستقبل أو غير مقروءة ما بتبدأش المهلة من جديد', () => {
  const clampedHigh = ev({ integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: { status: 'changed', changedAt: NOW }, graceDays: 99 });
  assert.equal(clampedHigh.graceDaysLeft, 14, 'المهلة اتعدّت 14: ' + clampedHigh.graceDaysLeft);
  const clampedLow = ev({ integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: { status: 'changed', changedAt: NOW }, graceDays: -5 });
  assert.equal(clampedLow.graceDaysLeft, 0);
  assert.equal(clampedLow.canWrite, false);
  // تغيير في المستقبل: ما بيمدّدش المهلة
  const future = ev({ integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: { status: 'changed', changedAt: new Date(NOW.getTime() + 9e8) } });
  assert.equal(future.graceDaysLeft, 14);
  // changedAt غير مقروءة + سجل فيه بداية أقدم → المهلة بتكمل من السجل مش من جديد
  const old = new Date(NOW.getTime() - 20 * 24 * 60 * 60 * 1000).toISOString();
  const unreadable = ev({ integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: { status: 'changed', changedAt: 'مش تاريخ' }, record: { firstDifferedAt: old } });
  assert.equal(unreadable.graceDaysLeft, 0, 'المهلة اتعادت من جديد رغم إن السجل فيه بداية أقدم');
  assert.equal(unreadable.canWrite, false);
});

// ── فحص السلامة: فجوات 7..11 ────────────────────────────────────────────────
test('7) بيان فيه صفر صفوف = فشل، وملف مراقب ناقص من البيان = عدم تطابق', () => {
  const empty = makeShop('emptymanifest');
  fs.writeFileSync(empty.manifestPath, JSON.stringify({ _buildId: 'b1' }), 'utf8');
  const rEmpty = integrity.checkIntegrity(opts(empty));
  assert.equal(rEmpty.ok, false, 'بيان فاضي عدّى');
  assert.match(rEmpty.message, /فارغ|لا يعلن/);

  const partial = makeShop('partialmanifest');
  const full = integrity.generateManifest(opts(partial));
  const files = { ...full };
  delete files['preload.cjs'];
  fs.writeFileSync(partial.manifestPath, JSON.stringify(files), 'utf8');
  const rPartial = integrity.checkIntegrity(opts(partial));
  assert.equal(rPartial.ok, false, 'ملف مراقب ناقص من البيان عدّى');
  assert.ok(rPartial.mismatches.some((m) => /preload\.cjs/.test(m)), JSON.stringify(rPartial.mismatches));
});

test('8) المثبَّت بلا بيان = فشل (tampered)، والتطوير بلا بيان = تخطي', () => {
  const shop = makeShop('packaged');
  const packaged = integrity.checkIntegrity(opts(shop, { packaged: true }));
  // حكم المالك 19:41: المثبّت بيشحن البيان دايماً، فغيابه تعديل (فشل) مش حالة مسمّاة.
  assert.equal(packaged.ok, false, 'ملف مفقود عدّى');
  assert.equal(packaged.checked, true);
  assert.ok(packaged.mismatches.some((m) => /integrity-manifest\.json/.test(m)), JSON.stringify(packaged.mismatches));
  assert.ok(/مفقود/.test(packaged.message) && /أعد تثبيت/.test(packaged.message), packaged.message);
  const dev = integrity.checkIntegrity(opts(shop, { packaged: false }));
  assert.equal(dev.ok, true);
  assert.equal(dev.checked, false);
});

test('9) بيان غير مقروء 3 إقلاعات متتالية = حالة مسمّاة «مقفول»، مش فشل', () => {
  const shop = makeShop('unreadable3');
  integrity.generateManifest(opts(shop));
  const locked = path.join(shop.dir, 'locked-manifest.json');
  fs.writeFileSync(locked, '{ "license.cjs": "x" ', 'utf8'); // JSON تالف = غير مقروء
  const boot = opts(shop, { manifestPath: locked, boot: true });
  const save = opts(shop, { manifestPath: locked, boot: false });
  const first = integrity.checkIntegrity(boot);
  // نداءات الحفظ والتحميل مش إقلاعات: ما تزيدش العدّاد (كانت بتزيده فتفشل في نفس الجلسة)
  for (let k = 0; k < 5; k++) assert.equal(integrity.checkIntegrity(save).ok, true, 'نداء حفظ زوّد العدّاد');
  const second = integrity.checkIntegrity(boot);
  const third = integrity.checkIntegrity(boot);
  assert.equal(first.ok, true, 'أول إقلاع غير مقروء ما ينفعش يفشل');
  assert.equal(second.ok, true, 'تاني إقلاع غير مقروء ما ينفعش يفشل');
  // 3 إقلاعات غير مقروءة = حالة مسمّاة «ملف السلامة مقفول»، مش tampered، والنص مش «أعد التثبيت».
  assert.equal(third.kind, 'integrity_unreadable', 'تالت إقلاع غير مقروء ما اتسمّاش');
  assert.equal(third.escalated, true);
  assert.ok(/مقفول/.test(third.message), 'النص ما بيقولش مقفول');
  assert.equal(/أعد تثبيت/.test(third.message), false, 'النص لسه بيقول أعد التثبيت عن ملف مقفول');
});

test('10) نفس معرّف البناء ببصمة بيان مختلفة = بيان اتغيّر. وإعادة كتابة البيان ومعرّف البناء معاً تعدّي (حد التصميم، مش «تحديث حقيقي»)', () => {
  const shop = makeShop('buildid');
  const first = integrity.generateManifest(opts(shop));
  const green = integrity.checkIntegrity(opts(shop));
  assert.equal(green.ok, true);
  // نفس معرّف البناء، بصمات مختلفة (بيان أُعيد توليده للتلاعب)
  const tampered = { ...first, 'license.cjs': 'f'.repeat(64) };
  fs.writeFileSync(shop.manifestPath, JSON.stringify(tampered), 'utf8');
  const rTampered = integrity.checkIntegrity(opts(shop));
  assert.equal(rTampered.ok, false, 'البيان المتغيّر تحت نفس المعرّف عدّى');
  // حد التصميم: من يعيد كتابة البيان ومعرّف البناء مع بعض (وهو يملك الكتابة على المجلد) بيعدّي.
  // ده مش «تحديث رسمي»؛ الفحص ما بيفرّقش بينهم من غير مصدر خارج المجلد.
  fs.writeFileSync(path.join(shop.dir, 'license.cjs'), '// license.cjs rewritten by whoever can write here\n', 'utf8');
  const rewritten = integrity.generateManifest(opts(shop, { buildId: 'build-2027' }));
  fs.writeFileSync(shop.manifestPath, JSON.stringify(rewritten), 'utf8');
  const rPass = integrity.checkIntegrity(opts(shop));
  assert.equal(rPass.ok, true, 'حد التصميم: إعادة الكتابة معاً بتعدّي: ' + rPass.message);
  assert.equal(rPass.buildIdSource, 'none', 'ما فيش مصدر خارجي، والنتيجة لازم تسمّي ده');
});

test('11) ملفات السياسة نفسها مراقبة: licenseState.cjs و integrity.cjs في القائمة', () => {
  assert.ok(integrity.WATCHED_FILES.includes('licenseState.cjs'), 'licenseState.cjs مش في المراقبة');
  assert.ok(integrity.WATCHED_FILES.includes('integrity.cjs'), 'integrity.cjs مش في المراقبة');
});

test('14) قياس: زمن فحص السلامة لكل حفظ على الشجرة المرجعية', () => {
  const shop = makeShop('timing');
  const realDir = path.resolve(process.cwd(), 'electron');
  integrity.generateManifest({ dir: realDir, manifestPath: shop.manifestPath });
  const run = (n) => {
    const t0 = process.hrtime.bigint();
    for (let k = 0; k < n; k++) integrity.checkIntegrity({ dir: realDir, manifestPath: shop.manifestPath, watchedFiles: integrity.WATCHED_FILES, retryDelayMs: 1 });
    return Number(process.hrtime.bigint() - t0) / 1e6 / n;
  };
  run(3);
  const ms = run(20);
  const bytes = integrity.WATCHED_FILES.reduce((sum, f) => sum + fs.statSync(path.join(realDir, f)).size, 0);
  console.log(`      ${ms.toFixed(2)} ms لكل فحص (${bytes} بايت، ${integrity.WATCHED_FILES.length} ملف) — والفحص بيتنادى في كل حفظ وتحميل`);
  assert.ok(ms < 200, 'الفحص بطيء: ' + ms.toFixed(2) + ' ms');
});

// ── W3 وW4 (18:18) ─────────────────────────────────────────────────────────
test('W3) البصمة من الواجهة تتجاهل: بصمة مزوّرة ما تتحسبش', () => {
  const { resolveValidationMachineId } = require('../electron/licenseState.cjs');
  const real = 'A'.repeat(32);
  const forged = 'B'.repeat(32);
  const r1 = resolveValidationMachineId(forged, real);
  assert.equal(r1.machineId, real, 'البصمة الجاية من الواجهة اتحسبت');
  assert.equal(r1.ignoredProvided, true);
  const r2 = resolveValidationMachineId(undefined, real);
  assert.equal(r2.machineId, real);
  assert.equal(r2.ignoredProvided, false);
  const r3 = resolveValidationMachineId(real, real);
  assert.equal(r3.ignoredProvided, false);
});

test('W4) الحالة تتحدّث عند الطلب: تعديل ملف مراقب بعد «الإقلاع» بيتشاف', () => {
  const shop = makeShop('probe');
  integrity.generateManifest(opts(shop));
  const probe = integrity.createIntegrityProbe(opts(shop), 0);
  const first = probe.get();
  assert.equal(first.ok, true, 'الفحص الأول مش أخضر');
  fs.writeFileSync(path.join(shop.dir, 'license.cjs'), '// عبث بعد الإقلاع\n', 'utf8');
  const after = probe.get();
  assert.equal(after.ok, false, 'تعديل بعد الإقلاع ما اتشافش — الحالة لقطة أبدية');
  assert.ok(after.mismatches.some((m) => /license\.cjs/.test(m)), JSON.stringify(after.mismatches));
});

test('أول تشغيل: بصمة بلا سجل = خط أساس (same) مش unknown — عشان 27 ما يقفلش الحفظ في محل جديد', () => {
  const { fingerprintStatusFor } = require('../electron/licenseState.cjs');
  const first = fingerprintStatusFor({}, 'HASH');
  assert.equal(first.status, 'same', 'أول تشغيل رجّع ' + first.status);
  assert.equal(first.isFirstRun, true);
  const same = fingerprintStatusFor({ machineIdHash: 'HASH' }, 'HASH');
  assert.equal(same.status, 'same');
  const changed = fingerprintStatusFor({ machineIdHash: 'OLD', firstDifferedAt: '2026-12-01T00:00:00Z' }, 'NEW');
  assert.equal(changed.status, 'changed');
  assert.equal(changed.changedAt, '2026-12-01T00:00:00Z');
  // والأثر على الآلة: أول تشغيل + سلامة سليمة = valid وكتابة مسموحة
  const st = evaluateLicenseState({ now: NOW, integrity: { status: 'ok' }, expiry: { status: 'valid' }, fingerprint: first, record: {} });
  assert.equal(st.state, 'valid', 'أول تشغيل طلع ' + st.state);
  assert.equal(st.canWrite, true);
});

test('1) الانتهاء يُقرأ من صف الترخيص: تاريخ ماضٍ = expired، ومافيش صف = unknown مش valid', () => {
  const { expiryStatusFrom } = require('../electron/licenseState.cjs');
  assert.equal(expiryStatusFrom(null, NOW).status, 'unknown', 'بلا صف ترخيص رجّع valid');
  assert.equal(expiryStatusFrom({ activated: true, expiresAt: '2026-12-01T00:00:00Z' }, NOW).status, 'expired');
  assert.equal(expiryStatusFrom({ activated: true, expiresAt: '2027-12-01T00:00:00Z' }, NOW).status, 'valid');
  assert.equal(expiryStatusFrom({ activated: true, expiresAt: 'مش تاريخ' }, NOW).status, 'unknown');
  // والأثر: منتهي + سلامة سليمة = expired وcanWrite false (كان بيطلع valid من السجل)
  const st = evaluateLicenseState({ now: NOW, integrity: { status: 'ok' }, expiry: expiryStatusFrom({ activated: true, expiresAt: '2026-12-01T00:00:00Z' }, NOW), fingerprint: { status: 'same' }, record: { lastState: 'valid' } });
  assert.equal(st.state, 'expired', 'منتهي طلع ' + st.state);
  assert.equal(st.canWrite, false);
});

test('3) معرّف البناء مصدره خارج البيان: إعادة توليد البيان تحت نفس البناء بتتكشف', () => {
  const shop = makeShop('buildid-ext');
  fs.writeFileSync(path.join(shop.dir, 'build-id.json'), JSON.stringify({ buildId: 'b-ext-1' }), 'utf8');
  integrity.generateManifest(opts(shop)); // يقرأ المعرّف الخارجي
  assert.equal(integrity.checkIntegrity(opts(shop)).ok, true);
  // إعادة توليد البيان بعد العبث بملف: معرّف البناء الخارجي ما اتغيّرش → لازم يتكشف
  fs.writeFileSync(path.join(shop.dir, 'license.cjs'), '// عبث\n', 'utf8');
  integrity.generateManifest(opts(shop)); // بيان جديد يطابق الملف المعدَّل
  const after = integrity.checkIntegrity(opts(shop));
  // نفس معرّف البناء وبصمات مختلفة عن الحالة المخزَّنة = تلاعب
  assert.equal(after.ok, false, 'إعادة توليد البيان تحت نفس البناء عدّت');
});

test('G2 ربط: main.cjs بيمرّر boot:true في نداء الإقلاع الوحيد، ومفيش نداء بلا علم', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'electron', 'main.cjs'), 'utf8');
  // بند 2 (حكم 19:48): الإقلاع بيحسب الفحص مرة واحدة ويحفظه في كاش العملية، والتحميل بيقرا الكاش.
  const calls = src.match(/integrityMod\.checkIntegrityCached\([^)]*\)/g) || [];
  assert.equal(calls.length, 1, 'عدد نداءات الفحص في main.cjs = ' + calls.length + ' — ' + JSON.stringify(calls));
  assert.equal(/integrityMod\.checkIntegrity\(/.test(src), false, 'main.cjs لسه بينادي checkIntegrity مباشرةً (بلا كاش)');
  // ب(2): العلم هو gotSingleInstanceLock (النسخة الثانية ما تعدّش)، والمتغير لازم يتعرّف قبل النداء.
  assert.match(calls[0], /boot:\s*gotSingleInstanceLock/, 'نداء الإقلاع مش بيمرّر boot: gotSingleInstanceLock: ' + calls[0]);
  assert.ok(src.indexOf('const gotSingleInstanceLock') < src.indexOf(calls[0]), 'نداء الفحص قبل تعريف حارس النسخة الواحدة');
  // ولا نداء تاني في الملف بيبني نتيجة سلامة بلا العلم
  assert.equal(/checkIntegrity\(\)/.test(src), false, 'فيه نداء checkIntegrity() بلا علم في main.cjs');
});

// ── بند 11: العدّاد ما بيرجعش لورا، والمصادر كلها بتتسمّى (حكم 19:48) ─────────
test('بند 11) تصعيد وصل لـ3 ما بيلغيهوش ملف جديد بيقفل: العدّاد بيتاخد بالأشد والمصادر كلها بتتسمّى', () => {
  const shop = makeShop('norollback');
  integrity.generateManifest(opts(shop));
  // license.cjs مقفول (مجلد مكان الملف) من 3 إقلاعات
  fs.rmSync(path.join(shop.dir, 'license.cjs'));
  fs.mkdirSync(path.join(shop.dir, 'license.cjs'));
  let last = null;
  for (let boot = 1; boot <= 3; boot++) last = integrity.checkIntegrity(opts(shop, { boot: true }));
  assert.equal(last.escalated, true, 'التصعيد ما وصلش عند الإقلاع التالت');
  assert.equal(last.consecutiveUnreadable, 3);
  // الإقلاع الرابع: main.cjs كمان بيقفل. كان العدّاد يرجع لـ1 والتصعيد يتلغى.
  fs.rmSync(path.join(shop.dir, 'main.cjs'));
  fs.mkdirSync(path.join(shop.dir, 'main.cjs'));
  const fourth = integrity.checkIntegrity(opts(shop, { boot: true }));
  assert.equal(fourth.escalated, true, 'التصعيد اتلغى لما ظهر سبب جديد');
  assert.ok(fourth.consecutiveUnreadable >= 3, 'العدّاد رجع لورا: ' + fourth.consecutiveUnreadable);
  assert.ok(/license\.cjs/.test(fourth.message) && /main\.cjs/.test(fourth.message), 'الرسالة ما سمّتش المصدرين: ' + fourth.message);
  assert.ok(/license\.cjs مقفول من 4 إقلاعات/.test(fourth.message), 'عدّد license.cjs مش في الرسالة: ' + fourth.message);
  assert.ok(/إقلاع واحد/.test(fourth.message), 'عدّد main.cjs مش في الرسالة: ' + fourth.message);
});

// ── بند 6 (U1): الرسالة بتسمّي كل مصدر مقفول بعدّد إقلاعاته، وبلا رقم محاولات ──
test('بند 6) رسالة الإقلاع التالت: build-id مقفول من إقلاعين والسلامة من إقلاع واحد، وبلا «محاولات»', () => {
  const shop = makeShop('u1');
  integrity.generateManifest(opts(shop));
  // إقلاعين وbuild-id مقفول (مجلد مكان الملف)، والبيان مقروء
  fs.rmSync(path.join(shop.dir, 'build-id.json'), { force: true });
  fs.mkdirSync(path.join(shop.dir, 'build-id.json'));
  for (let k = 0; k < 2; k++) integrity.checkIntegrity(opts(shop, { boot: true }));
  // الإقلاع التالت: البيان كمان بيقفل
  fs.writeFileSync(shop.manifestPath, '{ تالف', 'utf8');
  const third = integrity.checkIntegrity(opts(shop, { boot: true }));
  assert.equal(third.escalated, undefined, 'التالت اتصعّد بدري');
  assert.ok(third.message.includes('ملف build-id مقفول من إقلاعين، وملف السلامة مقفول من إقلاع واحد'), third.message);
  assert.equal(/محاولات/.test(third.message), false, 'رقم المحاولات لسه في الجملة: ' + third.message);
  assert.ok(/لا حكم على سلامة الملفات، والحالة الموثوقة الأخيرة هي السارية/.test(third.message), third.message);
  // مصدر واحد بس: بيتسمّى برضه
  const solo = makeShop('u1solo');
  integrity.generateManifest(opts(solo));
  fs.writeFileSync(solo.manifestPath, '{ تالف', 'utf8');
  const one = integrity.checkIntegrity(opts(solo, { boot: true }));
  assert.ok(/^ملف السلامة مقفول من إقلاع واحد/.test(one.message), one.message);
});

test('بند 7/8) فحص بلا عدّاد محفوظ: النص ما يبدأش بفاصل، وحقل unreadable بيحمل كل مصدر مسمّى', () => {
  const shop = makeShop('nocounter');
  integrity.generateManifest(opts(shop));
  fs.writeFileSync(shop.manifestPath, '{ تالف', 'utf8');
  // مش إقلاع (زي مجس إدخال الكود) ومفيش ملف حالة → مفيش عدّاد محفوظ
  const probe = integrity.checkIntegrity(opts(shop, { boot: false }));
  assert.equal(probe.message.startsWith('؛'), false, 'النص بيبدأ بفاصل: ' + probe.message);
  assert.ok(probe.message.startsWith('لا حكم على سلامة الملفات'), probe.message);
  // فرع build-id: الحقل بيحمل كل المصادر اللي الرسالة بتسمّيها
  const shop2 = makeShop('allnames');
  integrity.generateManifest(opts(shop2));
  fs.rmSync(path.join(shop2.dir, 'build-id.json'), { force: true });
  fs.mkdirSync(path.join(shop2.dir, 'build-id.json'));
  integrity.checkIntegrity(opts(shop2, { boot: true }));
  const r2 = integrity.checkIntegrity(opts(shop2, { boot: true, maxConsecutiveUnreadable: 2 }));
  assert.equal(r2.kind, 'build_id_unreadable', JSON.stringify(r2.kind));
  const named = (r2.message.match(/ملف [^ ]+/g) || []).length;
  assert.ok(r2.unreadable.length >= 1, JSON.stringify(r2.unreadable));
  assert.ok(r2.unreadable.every((n) => r2.message.includes(n.replace('.json', ''))), JSON.stringify(r2.unreadable) + ' :: ' + r2.message);
  assert.ok(named >= r2.unreadable.length, r2.message);
});

test('بند 8ب) فرع البيان كمان: حقل unreadable بيحمل كل مصدر مسمّى في الرسالة', () => {
  const shop = makeShop('allnames-manifest');
  integrity.generateManifest(opts(shop));
  fs.rmSync(path.join(shop.dir, 'build-id.json'), { force: true });
  fs.mkdirSync(path.join(shop.dir, 'build-id.json'));
  for (let k = 0; k < 2; k++) integrity.checkIntegrity(opts(shop, { boot: true })); // build-id مقفول مرتين
  fs.writeFileSync(shop.manifestPath, '{ تالف', 'utf8');
  const r = integrity.checkIntegrity(opts(shop, { boot: true, maxConsecutiveUnreadable: 2 })); // البيان مقفول + build-id مرتين
  assert.equal(r.kind, 'integrity_unreadable', JSON.stringify(r.kind) + ' :: ' + String(r.message).slice(0, 200));
  assert.ok(r.unreadable.length >= 2, JSON.stringify(r.unreadable));
  assert.ok(r.unreadable.includes('build-id.json') && r.unreadable.includes('integrity-manifest.json'), JSON.stringify(r.unreadable));
  assert.ok(r.message.includes('ملف build-id') && r.message.includes('ملف السلامة'), r.message);
});

// ── بند 2: الفحص مخزَّن لكل عملية (حكم 19:48) ────────────────────────────────
test('بند 2) التحميل التاني ما بيعيدش الفحص: النتيجة من الكاش، وإبطال الكاش بيجبر فحص جديد', () => {
  const shop = makeShop('cache');
  integrity.generateManifest(opts(shop));
  fs.writeFileSync(shop.manifestPath, '{ ليس JSON', 'utf8');
  integrity.invalidateIntegrityCache();
  const t0 = Date.now();
  const first = integrity.checkIntegrityCached(opts(shop));
  const t1 = Date.now();
  const second = integrity.checkIntegrityCached(opts(shop));
  const t2 = Date.now();
  assert.equal(first.fromCache, undefined, 'الفحص الأول جاي من كاش');
  assert.equal(second.fromCache, true, 'الفحص التاني اتعاد تنفيذه');
  assert.equal(second.ok, first.ok);
  assert.ok((t2 - t1) <= Math.max(2, (t1 - t0)), 'التاني مش أسرع: ' + (t1 - t0) + 'ms ثم ' + (t2 - t1) + 'ms');
  integrity.invalidateIntegrityCache();
  assert.equal(integrity.checkIntegrityCached(opts(shop)).fromCache, undefined, 'الإبطال ما جبرش فحص جديد');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
