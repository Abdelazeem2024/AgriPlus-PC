/**
 * بند 36 — دفعة الإغلاق (أ، ب، ج، د، هـ، و). كل اختبار بيقيس سيناريو بعينه قبل/بعد.
 * يشتغل بـbetter-sqlite3 الحقيقي (مش المحوّل) حيث يلزم صف قاعدة حقيقي.
 * ما بيقيسش: Electron حقيقي ولا Windows ولا الشاشة؛ سطور main.cjs بتتقاس كمصدر مش كتشغيل.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const integrity = require('../electron/integrity.cjs');
const { evaluateLicenseState, expiryStatusFrom } = require('../electron/licenseState.cjs');
const NOW = Date.parse('2026-12-10T12:00:00Z');
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '\n     ', e && e.message ? e.message : e); failed++; } }

const WATCHED = integrity.WATCHED_FILES;
function shop(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `agri-i36-${tag}-`));
  for (const f of WATCHED) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), `// ${f}\n`, 'utf8');
  }
  return { dir, manifestPath: path.join(dir, 'integrity-manifest.json'), statePath: path.join(dir, 'userData', 'integrity-state.json') };
}
const o = (s, extra = {}) => ({ dir: s.dir, manifestPath: s.manifestPath, statePath: s.statePath, watchedFiles: WATCHED, retryDelayMs: 1, ...extra });
const stateOf = (r, extra = {}) => evaluateLicenseState({
  now: NOW,
  integrity: { status: r.escalated ? 'unverified' : (r.checked && !r.ok ? 'mismatch' : (r.degraded ? 'error' : 'ok')), kind: r.kind, message: r.message, files: r.mismatches },
  fingerprint: { status: 'same' }, expiry: { status: 'valid' }, record: {}, ...extra
});

console.log('\nأ) الانتهاء من الصف');
test('أ1) صف الاستعادة عبر جهاز تاني (SQL بتاع backupArchive) = غير valid، unknown بسبب مسمّى', () => {
  const src = fs.readFileSync('electron/backupArchive.cjs', 'utf8');
  assert.ok(src.includes("UPDATE license SET activated = 0, type = ?, machine_id = ?, expires_at = NULL, activated_at = NULL, license_code='' WHERE id = 1"), 'سطر الاستعادة اتغيّر: أعد قياس أ1');
  const restoredRow = { activated: false, type: 'trial', machineId: 'new-machine', expiresAt: null, activatedAt: null, licenseCode: '' };
  const e = expiryStatusFrom(restoredRow, NOW);
  assert.equal(e.status, 'unknown'); assert.equal(e.reason, 'not_activated');
  const st = evaluateLicenseState({ now: NOW, integrity: { status: 'ok' }, fingerprint: { status: 'same' }, expiry: e, record: {} });
  assert.equal(st.state, 'unknown'); assert.ok(st.reasons.includes('not_activated'));
  assert.ok(/غير مفعَّل/.test(st.message), 'الرسالة ما سمّتش السبب: ' + st.message);
});
test('أ2) مفعَّل ونوعه مش permanent وexpires_at NULL = unknown (no_expiry_date)؛ permanent بلا تاريخ = valid', () => {
  for (const type of ['yearly', 'temporary', 'trial']) {
    const e = expiryStatusFrom({ activated: true, type, expiresAt: null }, NOW);
    assert.equal(e.status, 'unknown', type); assert.equal(e.reason, 'no_expiry_date', type);
  }
  assert.equal(expiryStatusFrom({ activated: true, type: 'permanent', expiresAt: null }, NOW).status, 'valid');
  assert.equal(expiryStatusFrom({ activated: true, type: 'yearly', expiresAt: '2027-12-01T00:00:00Z' }, NOW).status, 'valid');
  assert.equal(expiryStatusFrom(null, NOW).reason, 'no_license_row');
});

console.log('\nب) العدّاد');
test('ب1) مجلد البيانات مش قابل للكتابة: العدّاد بيتعدّ في الذاكرة ويتسمّى (counterPersisted:false)', () => {
  const s = shop('b1'); integrity.generateManifest(o(s));
  const bad = path.join(s.dir, 'locked.json'); fs.writeFileSync(bad, '{ تالف', 'utf8');
  const notDir = path.join(s.dir, 'file-not-dir'); fs.writeFileSync(notDir, 'x');
  const r = integrity.checkIntegrity(o(s, { manifestPath: bad, boot: true, statePath: path.join(notDir, 'sub', 'state.json') }));
  assert.equal(r.consecutiveUnreadable, 1); assert.equal(r.counterPersisted, false);
  assert.ok(/تعذّر حفظ عدّاد/.test(r.message), 'ما اتسمّاش: ' + r.message);
  const ok = integrity.checkIntegrity(o(s, { manifestPath: bad, boot: true }));
  assert.equal(ok.counterPersisted, true);
});
test('ب2) النسخة التانية (بعد حارس النسخة الواحدة) ما تعدّش: main.cjs بيمرّر boot:gotSingleInstanceLock', () => {
  const src = fs.readFileSync('electron/main.cjs', 'utf8');
  // بند 2 (حكم 19:48): نداء واحد عند الإقلاع، بيمرّر العلم، وبيكتب النتيجة في كاش العملية.
  assert.match(src, /checkIntegrityCached\(\{ boot: gotSingleInstanceLock && gotInstanceLease \}\)/); // 1.7.68: الإقلاع للنسخة صاحبة قفل المثيل + قفل مجلد القاعدة معاً
  assert.ok(src.indexOf('const gotSingleInstanceLock') < src.indexOf('checkIntegrityCached({ boot: gotSingleInstanceLock && gotInstanceLease })'));
  const s = shop('b2'); integrity.generateManifest(o(s));
  const bad = path.join(s.dir, 'locked.json'); fs.writeFileSync(bad, '{ تالف', 'utf8');
  for (let k = 0; k < 4; k++) integrity.checkIntegrity(o(s, { manifestPath: bad, boot: false }));
  assert.equal(integrity.checkIntegrity(o(s, { manifestPath: bad, boot: false })).consecutiveUnreadable, 0, 'boot:false زوّد العدّاد');
});
test('ب3) 3 إقلاعات غير مقروءة = حالة مسمّاة unknown (مش tampered)، النص «مقفول» مش «أعد التثبيت»، والكتابة مسموحة (R3)', () => {
  const s = shop('b3'); integrity.generateManifest(o(s));
  const bad = path.join(s.dir, 'locked.json'); fs.writeFileSync(bad, '{ تالف', 'utf8');
  let r; for (let k = 0; k < 3; k++) r = integrity.checkIntegrity(o(s, { manifestPath: bad, boot: true }));
  assert.equal(r.kind, 'integrity_unreadable'); assert.equal(r.ok, true);
  const st = stateOf(r);
  assert.equal(st.state, 'unknown'); assert.notEqual(st.state, 'tampered');
  assert.ok(st.reasons.includes('integrity_unreadable'));
  assert.ok(/مقفول/.test(st.message) && !/أعد تثبيت/.test(st.message), st.message);
  assert.equal(st.canWrite, true);
});
test('ب3) بيان مفقود في المثبَّت = فشل (tampered)، وفحص الملفات المراقبة بيتجمّع معاه (D6j)', () => {
  const s = shop('b3m');
  fs.rmSync(path.join(s.dir, 'license.cjs'));
  const r = integrity.checkIntegrity(o(s, { packaged: true }));
  assert.equal(r.ok, false, 'بيان مفقود عدّى');
  assert.ok(r.mismatches.some((m) => /integrity-manifest\.json/.test(m)), JSON.stringify(r.mismatches));
  assert.ok(r.mismatches.some((m) => /license\.cjs/.test(m)), 'الملف المفقود ما اتسجلش مع البيان: ' + JSON.stringify(r.mismatches));
  const st = stateOf(r);
  assert.equal(st.state, 'tampered');
});

test('ب7) build-id.json: مفقود في المثبَّت = فشل (D6i)، وموجود غير مقروء = حالة مسمّاة بعد 3 إقلاعات', () => {
  const s = shop('b7'); integrity.generateManifest(o(s));
  const noBid = integrity.checkIntegrity(o(s, { packaged: true }));
  assert.equal(noBid.ok, false, 'build-id مفقود عدّى');
  assert.ok(noBid.mismatches.some((m) => /build-id\.json/.test(m)), JSON.stringify(noBid.mismatches));
  assert.equal(stateOf(noBid).state, 'tampered');
  fs.writeFileSync(path.join(s.dir, 'build-id.json'), '{ "buildId": ', 'utf8'); // موجود ومقطوع = غير مقروء
  const r1 = integrity.checkIntegrity(o(s, { packaged: true, boot: true }));
  const r2 = integrity.checkIntegrity(o(s, { packaged: true, boot: true }));
  const r3 = integrity.checkIntegrity(o(s, { packaged: true, boot: true }));
  assert.equal(r1.ok, true); assert.equal(r1.degraded, true);
  assert.equal(r2.escalated, undefined, 'تاني إقلاع صعّد بدري');
  assert.equal(r3.kind, 'build_id_unreadable', 'ما اتسمّاش: ' + JSON.stringify(r3));
  assert.equal(r3.ok, true, 'المقفول اتحسب تعديلاً');
  assert.equal(/أعد تثبيت/.test(r3.message), false, r3.message);
  assert.deepEqual(r3.unreadable, ['build-id.json']);
  const st = stateOf(r3);
  assert.equal(st.state, 'unknown'); assert.notEqual(st.state, 'tampered');
});

test('ب5) النوع الدائم يتقدّم على التاريخ، والتعريف permanent/perm فقط (حكم 19:41)', () => {
  assert.equal(expiryStatusFrom({ activated: true, type: 'permanent', expiresAt: '2024-01-01T00:00:00.000Z' }, NOW).status, 'valid');
  assert.equal(expiryStatusFrom({ activated: true, type: 'perm', expiresAt: '2024-01-01T00:00:00.000Z' }, NOW).status, 'valid');
  assert.equal(expiryStatusFrom({ activated: true, type: 'yearly', expiresAt: '2024-01-01T00:00:00.000Z' }, NOW).status, 'expired');
  for (const type of ['full', 'monthly', 'odd']) {
    const r = expiryStatusFrom({ activated: true, type, expiresAt: null }, NOW);
    assert.equal(r.status, 'unknown', type + ' اتحسب دائم: ' + JSON.stringify(r));
    assert.equal(r.reason, 'no_expiry_date');
  }
});

test('ب6) بوابة كتابة صف الترخيص = الكود المتحقق وبس: مفيش دالة سلامة بتحكم الكتابة', () => {
  // حكم 19:41: السلامة ما بتمنعش تسجيل الدفع. الدالة القديمة integrityAllowsLicenseWrite اتشالت
  // (كانت ميتة بعد الحكم)، والقياس السلوكي في tests/item36-license-row-real.test.mjs (و-1 وو-2).
  const ls = require('../electron/licenseState.cjs');
  assert.equal('integrityAllowsLicenseWrite' in ls, false, 'دالة السلامة القديمة رجعت');
  const src = fs.readFileSync('electron/db.cjs', 'utf8');
  const start = src.indexOf('const verified = lic.licenseCode');
  assert.ok(start > 0, 'بلوك الترخيص مش موجود');
  const block = src.slice(start, src.indexOf('if (data.trialStart)', start));
  assert.equal(/integrity/i.test(block), false, 'بلوك حفظ الترخيص لسه بيقرا حالة السلامة: ' + block.slice(0, 200));
  assert.ok(/COALESCE\(activated_at, @activatedAt\)/.test(block), 'activated_at بيتكتب فوق المخزَّن');
});
test('ب4) ملف مراقب غير مقروء: بيصعّد بنفس السياسة بعد 3 إقلاعات (كان ok:true degraded للأبد)', () => {
  const s = shop('b4'); integrity.generateManifest(o(s));
  // db.cjs يتحول لمجلد: القراءة بتفشل بـEISDIR (مش ENOENT)، يعني «غير مقروء» مش «مفقود»
  fs.rmSync(path.join(s.dir, 'db.cjs')); fs.mkdirSync(path.join(s.dir, 'db.cjs'));
  const r1 = integrity.checkIntegrity(o(s, { boot: true }));
  const r2 = integrity.checkIntegrity(o(s, { boot: true }));
  assert.equal(r1.degraded, true); assert.equal(r1.ok, true); assert.equal(r2.ok, true); assert.equal(r2.escalated, undefined);
  const r3 = integrity.checkIntegrity(o(s, { boot: true }));
  assert.equal(r3.kind, 'integrity_unreadable', 'ملف مراقب غير مقروء ما صعّدش');
  assert.ok(r3.message.includes('db.cjs'));
});
test('ب4) ملف مراقب رجع يتقرأ = العدّاد يتصفّر', () => {
  const s = shop('b4r'); integrity.generateManifest(o(s));
  const f = path.join(s.dir, 'db.cjs'); const saved = fs.readFileSync(f); fs.rmSync(f); fs.mkdirSync(f);
  integrity.checkIntegrity(o(s, { boot: true })); integrity.checkIntegrity(o(s, { boot: true }));
  fs.rmdirSync(f); fs.writeFileSync(f, saved);
  const ok = integrity.checkIntegrity(o(s, { boot: true }));
  assert.equal(ok.ok, true); assert.equal(ok.degraded, false);
  assert.equal(JSON.parse(fs.readFileSync(s.statePath, 'utf8')).consecutiveUnreadable, 0);
});

console.log('\nج) معرّف البناء');
test('ج1) بيان بلا _buildId = فشل', () => {
  const s = shop('c1'); const m = integrity.generateManifest(o(s)); delete m._buildId;
  fs.writeFileSync(s.manifestPath, JSON.stringify(m), 'utf8');
  const r = integrity.checkIntegrity(o(s));
  assert.equal(r.ok, false); assert.ok(r.mismatches[0].includes('_buildId'));
});
test('ج2) build-id.json ناقص في الحزمة المثبَّتة = فشل؛ في التطوير = تعدّي وتتسمّى (buildIdSource:none)', () => {
  const s = shop('c2'); integrity.generateManifest(o(s));
  const pk = integrity.checkIntegrity(o(s, { packaged: true }));
  assert.equal(pk.ok, false); assert.ok(pk.mismatches[0].includes('build-id.json'));
  const dev = integrity.checkIntegrity(o(s, { packaged: false }));
  assert.equal(dev.ok, true); assert.equal(dev.buildIdSource, 'none');
});
test('ج3) build-id.json موجود ومختلف عن البيان = فشل باسم عدم التطابق (مش هاش ملف)', () => {
  const s = shop('c3'); fs.writeFileSync(path.join(s.dir, 'build-id.json'), JSON.stringify({ buildId: 'B-1' }));
  integrity.generateManifest(o(s));
  assert.equal(integrity.checkIntegrity(o(s, { packaged: true })).ok, true);
  fs.writeFileSync(path.join(s.dir, 'build-id.json'), JSON.stringify({ buildId: 'B-2' }));
  const r = integrity.checkIntegrity(o(s, { packaged: true }));
  assert.equal(r.ok, false); assert.ok(/ليس|مش من نفس بناء/.test(r.message) && r.mismatches[0].includes('من بناء مختلف'), r.message);
});
test('ج4) حد التصميم مكتوب في الملف: «التلاعب مرفوض» مش بتتقال من غير شرط', () => {
  const src = fs.readFileSync('electron/integrity.cjs', 'utf8');
  assert.ok(src.includes('حد التصميم المعلن') && src.includes('مع بعض'));
  assert.equal(/التلاعب مرفوض/.test(src.replace(/«التلاعب مرفوض» ما تتقالش من غير الشرط ده/, '')), false);
});

console.log('\nهـ) lastState');
test('هـ1) كود مرفوض واحد ما يختمش lastState=unknown؛ بعده خطأ عابر بيرجع لآخر حالة موثوقة (valid)', () => {
  let record = { lastState: 'valid', firstVerifiedAt: '2026-11-01T00:00:00Z' };
  const rejected = evaluateLicenseState({ now: NOW, integrity: { status: 'ok' }, fingerprint: { status: 'same' }, expiry: { status: 'unknown', reason: 'code_rejected' }, record });
  assert.equal(rejected.state, 'unknown');
  assert.notEqual(rejected.recordPatch.lastState, 'unknown', 'الرفض ختم lastState=unknown');
  record = { ...record, ...rejected.recordPatch };
  assert.equal(record.lastState, 'valid');
  const transient = evaluateLicenseState({ now: NOW, integrity: { status: 'error', reason: 'x' }, fingerprint: { status: 'same' }, expiry: { status: 'valid' }, record });
  assert.equal(transient.state, 'valid', 'الخطأ العابر بعد رفض كود طلع ' + transient.state);
});
const ev = (reason, nowOff, rec) => evaluateLicenseState({ now: NOW + nowOff * 86400000, integrity: { status: 'ok' }, fingerprint: { status: 'same' }, expiry: { status: 'unknown', reason }, record: rec || {} });
test('هـ2) unknown بسبب تاني (no_expiry_date): يختم بدايته، يكتب لحد اليوم 6، ويبقى قراءة فقط من اليوم 7', () => {
  const u = ev('no_expiry_date', 0);
  assert.equal(typeof u.recordPatch.firstUnknownByReason.no_expiry_date, 'string'); assert.equal(u.unknownDays, 0); assert.equal(u.canWrite, true);
  const rec = { firstUnknownByReason: u.recordPatch.firstUnknownByReason };
  const d6 = ev('no_expiry_date', 6, rec); assert.equal(d6.canWrite, true, 'اليوم 6 لازم يكتب'); assert.equal(d6.unknownDays, 6);
  const d7 = ev('no_expiry_date', 7, rec);
  assert.equal(d7.canWrite, false, 'اليوم 7 لازم قراءة فقط'); assert.equal(d7.canRead, true); assert.equal(d7.canBackupExport, true);
  assert.ok(/7 أيام/.test(d7.message) && /تاريخ انتهائه ناقص/.test(d7.message), d7.message);
  // كل سبب بختمه: ختم سبب تاني ما بيورّثش ساعة لسبب جديد (حكم 19:41)
  for (const reason of ['no_license_row', 'bad_expiry_date']) {
    assert.equal(ev(reason, 9, rec).canWrite, true, reason + ' ورث ساعة سبب تاني');
    const own = ev(reason, 9, { firstUnknownByReason: { [reason]: new Date(NOW).toISOString() } });
    assert.equal(own.canWrite, false, reason);
  }
});
test('هـ2) صف التجربة (not_activated) مستثنى: يكتب في اليوم 30 ولا يختم بداية، ورفض كود ما يصعّدش', () => {
  const t = ev('not_activated', 0);
  assert.equal(t.recordPatch.firstUnknownByReason, undefined, 'ختم بداية لصف تجربة');
  const d30 = ev('not_activated', 30, { firstUnknownByReason: { no_expiry_date: new Date(NOW).toISOString() } });
  assert.equal(d30.canWrite, true, 'صف تجربة بقى قراءة فقط');
  assert.equal(d30.unknownDays, undefined);
  assert.equal(d30.recordPatch.firstUnknownByReason, null, 'ختم سبب تاني ما اتمسحش');
  assert.equal(ev('code_rejected', 30, { firstUnknownByReason: { no_expiry_date: new Date(NOW).toISOString() } }).canWrite, true);
});
test('هـ2) الحالة لما تتعرف تمسح البداية', () => {
  const known = evaluateLicenseState({ now: NOW, integrity: { status: 'ok' }, fingerprint: { status: 'same' }, expiry: { status: 'valid' }, record: { firstUnknownByReason: { no_expiry_date: new Date(NOW - 3 * 86400000).toISOString() } } });
  assert.equal(known.recordPatch.firstUnknownByReason, null);
});
test('هـ2) ملف سلامة مقفول متواصل 7 أيام يصعّد أيضاً (سبب غير مستثنى)', () => {
  const r = evaluateLicenseState({ now: NOW + 8 * 86400000, integrity: { status: 'unverified', kind: 'integrity_unreadable', message: 'x' }, fingerprint: { status: 'same' }, expiry: { status: 'valid' }, record: { firstUnknownByReason: { integrity_unreadable: new Date(NOW).toISOString() } } });
  assert.equal(r.state, 'unknown'); assert.equal(r.canWrite, false);
});

test('هـ3) العدّ لكل سبب: تغيير السبب يصفّر، والمستثنى ما بيورّثش ساعة ولا بيدخلها', () => {
  const rec = { firstUnknownByReason: { no_expiry_date: new Date(NOW).toISOString() } };
  const same = ev('no_expiry_date', 6, rec);
  assert.equal(same.canWrite, true); assert.equal(same.unknownDays, 6);
  const changed = ev('bad_expiry_date', 6, rec);
  assert.equal(changed.unknownDays, 0, 'السبب الجديد ورث ساعة قديمة: ' + changed.unknownDays);
  assert.equal(changed.canWrite, true);
  assert.equal(changed.recordPatch.firstUnknownByReason.bad_expiry_date, new Date(NOW + 6 * 86400000).toISOString());
  const fromExempt = ev('no_expiry_date', 10, { firstUnknownByReason: {} });
  assert.equal(fromExempt.unknownDays, 0, 'الخروج من استثناء ورث ساعة');
  const intoExempt = ev('not_activated', 3, rec);
  assert.equal(intoExempt.recordPatch.firstUnknownByReason, null);
  // سببان حقيقيان مع بعض: العدّ من أحدث سبب، مش من أقدمه
  const two = evaluateLicenseState({ now: NOW + 3 * 86400000, integrity: { status: 'unverified', kind: 'integrity_unreadable' }, fingerprint: { status: 'same' }, expiry: { status: 'unknown', reason: 'no_expiry_date' }, record: rec });
  assert.equal(two.unknownDays, 0, 'السبب المضاف ما صفّرش العدّ: ' + two.unknownDays);
  assert.equal(two.recordPatch.firstUnknownByReason.integrity_unreadable, new Date(NOW + 3 * 86400000).toISOString());
  assert.equal(two.recordPatch.firstUnknownByReason.no_expiry_date, rec.firstUnknownByReason.no_expiry_date);
});

console.log('\nو) نصوص الاستعادة: كل نص بيقول اللي بيحصل بس');
test('و1) العبارات الغير صادقة اتشالت من backupArchive.cjs', () => {
  const src = fs.readFileSync('electron/backupArchive.cjs', 'utf8');
  for (const bad of ['جميع البيانات والإعدادات بالكامل', 'ستستمر حالة الترخيص/الفترة التجريبية بصورة طبيعية', 'وترخيص الجهاز محفوظ كما كان', "'تمت الاستعادة بنجاح كامل'", 'الترخيص سيبقى مرتبطاً بمعرّف هذا الجهاز وفق قواعد الأمان']) {
    assert.equal(src.includes(bad), false, 'لسه موجودة: ' + bad);
  }
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed ? 1 : 0);
