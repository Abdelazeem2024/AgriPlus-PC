/**
 * فحص سلامة الملفات (Integrity Check)
 * =====================================
 * يحمي من سيناريو لا يمنعه أي نظام توقيع رقمي بمفرده: أن يقوم شخص بتعديل
 * ملف `license.cjs` نفسه ليجعل دالة التحقق تُعيد "صحيح" دائماً بغض النظر عن
 * الكود المُدخَل، متجاوزاً كل آلية التوقيع تماماً بدون الحاجة لمعرفة أي مفتاح.
 *
 * الطريقة: عند بناء النسخة النهائية للبيع (قبل التغليف)، نحسب بصمة SHA-256
 * للملفات الحساسة ونحفظها في integrity-manifest.json. عند تشغيل البرنامج،
 * نعيد حساب نفس البصمات ونقارنها. أي اختلاف يعني أن أحد الملفات تغيّر منذ
 * البناء الرسمي.
 *
 * حدود هذا الفحص (بصراحة): شخص متمرّس جداً يمكنه نظرياً تعديل هذا الملف نفسه
 * ليتجاوز فحصه، أو إعادة توليد ملف manifest ليطابق نسخته المعدَّلة. لا يوجد
 * حل برمجي بحت من طرف العميل يمنع هذا 100% بدون خادم/عتاد خاص (TPM). الهدف
 * هنا هو رفع كلفة وصعوبة التلاعب، وليس ضماناً مطلقاً — طبقة حماية إضافية
 * فوق التوقيع الرقمي، وليست بديلاً عنه.
 *
 * حد التصميم المعلن (بند 36): معرّف البناء مصدره ملف `build-id.json` بجانب البيان، وكلاهما
 * بيتوّلدا مع بعض وقت البناء. من يملك الكتابة على المجلد ويعيد كتابة البيان و`build-id.json`
 * مع بعض (وبصمات ملفاته المعدّلة) بيعدّي الفحص. اللي بيرفضه الفحص: ملف مراقب اتغيّر والبيان
 * زي ما هو، أو بيان من بناء تاني، أو بيان ناقص معرّف البناء، أو (في الحزمة المثبّتة) غياب
 * `build-id.json`. «التلاعب مرفوض» ما تتقالش من غير الشرط ده.
 *
 * غياب مقابل قفل (حكم المالك 19:32): المثبّت بيشحن `integrity-manifest.json` و`build-id.json` دايماً،
 * فغياب أي منهما فشل صريح (ok:false). الملف الموجود وغير المقروء (قفل مضاد فيروسات) مش دليل تعديل:
 * 3 محاولات بـsleepSync وعدّاد إقلاعات، وبعد 3 إقلاعات حالة مسمّاة بلا tampered.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MANIFEST_PATH = path.join(__dirname, 'integrity-manifest.json');

// الملفات الحساسة التي نراقب سلامتها (منطق التفعيل ونقاط الدخول الرئيسية)
// licenseTypes.json: تعريف «دائم» الواحد اللي المحرّك والواجهة بيقروه — لو ما اتراقبش، تعديله يعدّي بلا كشف.
// حكم 16:24: أي ملف بيحكم الترخيص أو التجربة لازم يبقى مراقب. `trialClock.cjs` كان بيحكم
// بداية التجربة (ومكانها المشترك على الجهاز) وبره القايمة — يعني تعديله يفتح تجربة جديدة
// من غير ما الفحص يشوفه. ونفس القاعدة على ملفات الترخيص الجديدة من 09/10/12.
const WATCHED_FILES = [
  'license.cjs', 'licenseState.cjs', 'licenseTypes.json', 'integrity.cjs', 'main.cjs', 'db.cjs',
  'preload.cjs', 'backupArchive.cjs',
  // ١٥ ديسمبر (PC-004): هوية الجهاز العشوائية — الملف اللي بيحدد بصمة الجهاز كلها. تعديله
  // بيمنح هوية تانية (يعني كود جهاز تاني) ⇒ مراقب زي license.cjs بالظبط.
  'deviceIdentity.cjs',
  // ١٧ ديسمبر (حارس m38): `hardwareId.cjs` بيحدّد بصمة العتاد اللي الترخيص بيتحقق بيها — كان
  // بره البيان وبره الاستثناء المسمّى، فتعديله كان بيمنح بصمة جهاز تانية بلا ما حد يشوف.
  'hardwareId.cjs',
  'trialClock.cjs', 'oldFingerprint.cjs', 'licenseRowRestore.cjs', 'deviceAnchor.cjs',
  // ١٧ (١١/١٢): ملف انتهاء التفعيل بيحكم صلاحية الرخصة ⇒ مراقب. الإضافة سطر، والقايمة ما اتستبدلتش.
  'activationExpiry.cjs',
  // ١١/١٢: تحويل مقاس الورق لمحرك الطباعة — غلطة فيه بتطلع صفحة مش قابلة للطباعة.
  'printPageSize.cjs',
  // ١١/١٢ (بلاغ المالك): قاعدة منع إعادة استعمال الكود بتحكم هل عميل دافع يدخل كوده ولا لأ
  // ⇒ مراقبة زي باقي ملفات الترخيص.
  'licenseReuse.cjs',
  // ١٢ ديسمبر (M-38): خمس ملفات في `electron/` كانت بره البيان. الأربعة دول حساسين فعلاً:
  //   licenseRecord.cjs — سجل الترخيص (بصمة الجهاز، بداية الاختلاف، قبول البصمة القديمة): تعديله
  //     بيمسح آثار تغيير الجهاز ⇒ نفس وزن licenseState.
  //   zipUtil.cjs — فك الأرشيف: تعديله يفتح مسارات traversal وكتابة برّه مجلد النسخ.
  //   backup.cjs — نسخ الأمان قبل الترقية: تعديله يخلي النسخة فاضية والترقية تمشي.
  //   closeGuard.cjs — فلاش الإغلاق: تعديله يخلّي الحفظ عند الإغلاق يتخطى بصمت = ضياع بيانات.
  // الخامس `aiVoice.cjs` (ميزة صوتية، مش ترخيص ولا سلامة بيانات) سايبه بره بالاسم، ومذكور في
  // حارس التغطية `tests/m38-manifest-coverage.test.mjs` — أي ملف جديد بره البيان بيحمرّ الحارس.
  'licenseRecord.cjs', 'zipUtil.cjs', 'backup.cjs', 'closeGuard.cjs',
  // ١٢ ديسمبر (1.7.29): sharedStateDir.cjs — مكان الحالة المشترك (سجل الترخيص + ساعة التجربة)،
  // وتعديله بيوجّه الكود لمجلد تاني. firstSeen.cjs — سقف بداية التجربة، وتعديله بيمدّد التجربة.
  'sharedStateDir.cjs', 'firstSeen.cjs',
  // ١٢ ديسمبر: حارسين جداد بيحكموا ضياع بيانات — closeProbe.cjs (هل نسأل قبل الإغلاق) و
  // backupPathGuard.cjs (مسار النسخ الاحتياطي). تعديلهم لازم يتكشف زي الباقي.
  'closeProbe.cjs', 'backupPathGuard.cjs',
  'updates/controller.cjs', 'updates/desktop.cjs', 'updates/feed.cjs',
  'updates/install-locked.ps1', 'updates/manifest.cjs', 'updates/trust.cjs', 'updates/updater.cjs',
  // ١٦ ديسمبر (AGP-080 الجزء التاني): trustRing.cjs — قايمة المفاتيح (حالي + قديم بتاريخ انتهاء).
  // تعديله بيقبل توقيع مفتاح انتهى أو بيضيف مفتاح للأبد، فلازم يكون تحت المراقبة.
  'updates/trustRing.cjs',
  // ١٥ ديسمبر (قرار المشرف): ملفات `electron/sync/` كانت **كلها** بره البيان — الحارس القديم
  // كان بيفحص جذر `electron/` و`updates/` بس، فمجلد فرعي جديد بيدخل بصامت. الملفات دي بتتحكم في
  // نقل البيانات بين الأجهزة (syncServer بيستقبل طلبات، qr بيعمل الاقتران، syncQueue/syncStore
  // بيطبقوا الطلبات) — تعديلها بيمرّر بيانات أو بيرفض طلبات من غير ما حد يعرف.
  'sync/netInfo.cjs', 'sync/qr.cjs', 'sync/syncManager.cjs', 'sync/syncQueue.cjs',
  'sync/syncServer.cjs', 'sync/syncStore.cjs', 'sync/transferCrypto.cjs',
  // ١٥ ديسمبر: safetyKey.cjs — مفتاح/تحقق السلامة اللي بيحرس كل حفظ. كان بره البيان.
  'safetyKey.cjs',
  // ١٦ ديسمبر (AGP-174): sealSignature.cjs — توقيع ختم قاعدة البيانات. كان اتضاف مع الإصلاح وفضل
  // بره البيان، وحارس التغطية m38 لقطه. تعديله بيمسح الختم أو بيقبل ختم مش موقّع.
  'sealSignature.cjs',
  // ١٥ ديسمبر (مقاس m38 على 74549096d320): الملفين دول اتضافوا مع AGP-049 وفضلوا **بره البيان** —
  // شحنة فيها ملفات مش متحقق منها. dialogOptions.cjs بيحكم خيارات حوارات الملفات،
  // externalLinkPolicy.cjs بيحكم أي رابط خارجي يتفتح: تعديلهم بيفتح باب أوسع بلا ما يتكشف.
  'dialogOptions.cjs', 'externalLinkPolicy.cjs',
  // 1.7.48: صفحتا التحميل والاسترداد ووحدة تواريخ الاستيراد تحت المراقبة —
  // تعديل صفحة الاسترداد يوجّه المحل لاستعادة غلط، وتعديل التواريخ يعدّي
  // مستندات مستقبلية/فاسدة بلا قرار.
  'loading.html', 'recovery.html', 'importDates.cjs',
  // 1.7.54 (Band A): محلل JSON المتدفق وحساب FIFO للاستيراد — تعديلهما
  // يغيّر ما يُقرأ من ملف الاستيراد وتكلفة البيع المستعادة، فهما مراقبان.
  'jsonStream.cjs', 'fifo.cjs',
  // 1.7.58: ترميم طبقات متضررة — تعديله يغيّر ما يُنسب لصنف عند الاستيراد/الفتح.
  'layerRepair.cjs',
  'reportFileVerify.cjs',
  // قفل النسخة الواحدة على مجلد القاعدة: تعديله يفتح نسختين على نفس
  // القاعدة تحفظان فوق بعضهما بلا إشعار — مراقب كملفات سلامة البيانات.
  'instanceLease.cjs'
];

// ملفات السلامة نفسها مراقبة: تعديل سياسة الفحص أو آلة الحالة يُكتشف كتعديل ملف.
const STATE_META_PREFIX = '_';

/**
 * M-40: ثنائيات whisper (2.5MB) بتتشحن في الحزمة وبتتنفّذ (تحويل صوت المساعد)، وكانت بره البيان.
 * مكانها مش جوه `electron/`:
 *   - في التطوير: `<root>/build/whisper-bin/...`
 *   - في الحزمة: `<resources>/whisper-bin/...` (extraResources في package.json)
 * الحل: أسماء منطقية بادئتها `res:`, والمسار بيتحل وقت الفحص. **وأي ملف مش موجود بيتخطّى
 * بهدوء** — عشان فرق تخطيط بين التطوير والحزمة ما يحوّلش كل إقلاع لـ`tampered` (قراءة فقط
 * لكل عميل). اللي بيتحل فعلاً بيتقارن ببصمته، وتعديله بيتكشف.
 */
const WATCHED_RESOURCES = [
  'res:whisper-bin/whisper-cli.exe',
  'res:whisper-bin/whisper.dll',
  'res:whisper-bin/ggml.dll',
  'res:whisper-bin/ggml-base.dll'
];

function isResourceEntry(name) {
  return typeof name === 'string' && name.startsWith('res:');
}

function resolveResourcePath(dir, name) {
  const rel = String(name).slice('res:'.length);
  const candidates = [
    path.join(dir, '..', 'build', rel), // تطوير: build/whisper-bin
    path.join(dir, '..', rel),          // حزمة: resources/whisper-bin
    path.join(dir, '..', '..', rel)     // حزمة بترتيب تاني
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch { /* ignore */ }
  }
  return null;
}

function watchedPathFor(dir, name) {
  return isResourceEntry(name) ? resolveResourcePath(dir, name) : path.join(dir, name);
}

// سياسة الفشل المتدرجة (البند 36):
// - خطأ قراءة عابر (ملف مقفول، قرص مشغول، كتابة نصفية) مش «عدم تطابق». نعيد المحاولة،
//   ولو فشلت كلها نرجع لآخر حالة موثوقة ونخلّي الترخيص زي ما هو. الخطأ العابر ما يُسقطش
//   محل دافع إلى التجربة.
// - الفشل يُعلن فقط عند عدم تطابق فعلي بين بصمة محسوبة وبصمة في البيان، أو عند اختفاء
//   ملف كان في البيان. عندها الرسالة بتسمّي الملفات.
const DEFAULT_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 120;

function sleepSync(ms) {
  if (!(ms > 0)) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch { /* لا مانع — المحاولات تكفي */ }
}

// إعدادات افتراضية تُضبط مرة واحدة من العملية الرئيسية (main.cjs) — كل نداء من db.cjs
// بعد كده بيرثها: البرنامج المثبَّت بلا بيان فشل، ومسار الحالة في userData.
let DEFAULTS = {};

function configure(defaults) {
  DEFAULTS = { ...DEFAULTS, ...(defaults || {}) };
  return DEFAULTS;
}

function resolveOptions(opts) {
  const o = { ...DEFAULTS, ...(opts || {}) };
  const dir = o.dir || __dirname;
  return {
    dir,
    manifestPath: o.manifestPath || path.join(dir, 'integrity-manifest.json'),
    statePath: o.statePath || null,
    watchedFiles: Array.isArray(o.watchedFiles) && o.watchedFiles.length ? o.watchedFiles : WATCHED_FILES,
    attempts: Number.isInteger(o.attempts) && o.attempts > 0 ? o.attempts : DEFAULT_ATTEMPTS,
    retryDelayMs: Number.isFinite(o.retryDelayMs) && o.retryDelayMs >= 0 ? o.retryDelayMs : DEFAULT_RETRY_DELAY_MS,
    // 8) البرنامج المثبَّت بلا بيان = فشل. بيئة التطوير بلا بيان = تخطي.
    packaged: o.packaged === true,
    // العدّاد بيعدّ إقلاعات حقيقية: main.cjs بينادي بـboot:true مرة واحدة، ونداءات الحفظ
    // والتحميل بتقرأ الحالة من غير ما تزيد العدّاد.
    boot: o.boot === true,
    buildId: o.buildId || null,
    maxConsecutiveUnreadable: Number.isInteger(o.maxConsecutiveUnreadable) && o.maxConsecutiveUnreadable > 0 ? o.maxConsecutiveUnreadable : 3
  };
}

function readManifestWithRetries(cfg) {
  let lastError = null;
  for (let attempt = 1; attempt <= cfg.attempts; attempt++) {
    try {
      const raw = fs.readFileSync(cfg.manifestPath, 'utf8');
      return { ok: true, manifest: JSON.parse(raw), attempts: attempt, error: null };
    } catch (e) {
      lastError = e;
      if (attempt < cfg.attempts) sleepSync(cfg.retryDelayMs);
    }
  }
  return { ok: false, manifest: null, attempts: cfg.attempts, error: lastError };
}

function hashWatchedWithRetries(file, cfg) {
  const p = watchedPathFor(cfg.dir, file);
  let lastError = null;
  for (let attempt = 1; attempt <= cfg.attempts; attempt++) {
    try {
      return { ok: true, hash: hashFile(p), missing: false, error: null };
    } catch (e) {
      // اختفاء الملف مش خطأ عابر — نبلغ عنه فوراً
      if (e && e.code === 'ENOENT') return { ok: false, hash: null, missing: true, error: e };
      lastError = e;
      if (attempt < cfg.attempts) sleepSync(cfg.retryDelayMs);
    }
  }
  return { ok: false, hash: null, missing: false, error: lastError };
}

function manifestDigest(manifest) {
  return crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}

function readTrustedState(statePath) {
  try {
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    // الحالة تُقرأ كما هي — عدّاد الإقلاعات غير المقروءة لازم يفضل عبر الإقلاعات
    // حتى لو آخر فحص ما كانش ناجحاً (ok=false).
    return state && typeof state === 'object' ? state : null;
  } catch {
    return null;
  }
}

function writeTrustedState(statePath, state) {
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * عدّاد الإقلاعات غير المقروءة (بند 36، ب). بيزيد عند الإقلاع الحقيقي فقط. نتيجة الكتابة بتتقرأ:
 * لو مجلد البيانات مش قابل للكتابة العدّاد بيتعدّ في الذاكرة لهذه الجلسة ويتسمّى في النتيجة
 * (persisted:false)، مش بيتعدّ بصمت ثم يضيع.
 */
function unreadableCounters(state) {
  const map = state && state.unreadableBySource;
  return map && typeof map === 'object' ? { ...map } : {};
}

function bumpUnreadable(cfg, state, sources, clearedSources) {
  // عدّاد لكل ملف/سبب (حكم المالك 10 ديسمبر 20:05): العدّاد الواحد المشترك كان بيخلط البيان
  // وbuild-id والملفات المراقبة، فرسالة build-id بتقول «منذ 3 إقلاعات» وهو كان مقفول في 2.
  // العدّ بيزيد للإقلاع الحقيقي فقط، والرسالة بتقول عدّد الملف ده.
  const keys = (Array.isArray(sources) ? sources : [sources]).filter(Boolean).map(String).sort();
  const counters = unreadableCounters(state);
  // تصفير الملفات اللي اتقرت فعلاً في نفس الإقلاع: عدّاد ملف بقى مقروء ما يفضلش محسوب على إنه مقفول.
  for (const k of (Array.isArray(clearedSources) ? clearedSources : [clearedSources]).filter(Boolean).map(String)) {
    counters[k] = 0;
  }
  for (const k of keys) {
    const prev = Number(counters[k]) || 0;
    counters[k] = cfg.boot ? prev + 1 : prev;
  }
  // التصعيد ما بيرجعش لورا (حكم المالك 19:48، بند 11): كان Math.min على المجموعة الحالية،
  // فملف جديد بيقفل (عدّاده 1) بيلغي تصعيداً وصل لـ3. الأشد هو الحكم، والمصادر كلها بتتسمّى.
  const counts = Object.keys(counters).map((k) => Number(counters[k]) || 0).filter((n) => n > 0);
  const count = counts.length ? Math.max(...counts) : 0;
  let persisted = true;
  if (cfg.boot && cfg.statePath) {
    persisted = writeTrustedState(cfg.statePath, { ...(state || {}), ok: !!(state && state.ok), unreadableBySource: counters, consecutiveUnreadable: count });
  }
  return { count, persisted, counters };
}

/**
 * سرد المصادر المقفولة كلها بعدّد كل واحد (بند 6). الحالة المسمّاة واحدة (الأشد)، لكن النص
 * ما يخفاش مصدراً: كان الرسالة بتتكلم عن «ملف» واحد وبتقول «بعد 3 محاولات» وn:1.
 */
const LOCKED_SOURCE_LABEL = {
  'integrity-manifest.json': 'ملف السلامة',
  'build-id.json': 'ملف build-id'
};

function lockedSourceLabel(name) {
  return LOCKED_SOURCE_LABEL[name] || ('ملف ' + name);
}

/** أسماء المصادر اللي عدّادها فوق الصفر — نفس اللي الرسالة بتسمّيه. */
function lockedSourceNames(counters) {
  const names = Object.keys(counters || {}).filter((k) => (Number(counters[k]) || 0) > 0);
  return names.length ? names : [];
}

function bootCountWord(n) {
  return n === 1 ? 'إقلاع واحد' : n === 2 ? 'إقلاعين' : n + ' إقلاعات';
}

/**
 * سرد المصادر المقفولة: كل مصدر باسمه وبعدّد إقلاعاته هو — «ملف build-id مقفول من إقلاعين،
 * وملف السلامة مقفول من إقلاع واحد». ممنوع رقم المحاولات جوه الإقلاع الواحد في نفس الجملة:
 * «3 محاولات» كان بيتقرا «3 إقلاعات» عند صاحب المحل. لو مصدر واحد بس مقفول، بيتسمّى برضه.
 */
function lockedSourcesText(counters) {
  const rows = Object.keys(counters || {})
    .map((k) => ({ k, n: Number(counters[k]) || 0 }))
    .filter((r) => r.n > 0)
    .sort((a, b) => (b.n - a.n) || a.k.localeCompare(b.k));
  if (!rows.length) return '';
  return rows.map((r) => lockedSourceLabel(r.k) + ' مقفول من ' + bootCountWord(r.n)).join('، و');
}

const NOT_PERSISTED_NOTE = ' تعذّر حفظ عدّاد الإقلاعات في مجلد بيانات البرنامج (غير قابل للكتابة)، فالعدّ لهذه الجلسة فقط.';

/** حالة مسمّاة لا تُعدّ دليل تلاعب: لا نقول «أعد التثبيت» عن ملف مقفول. ok:true لأن ما فيش دليل تعديل. */
function unverifiedResult(kind, fields) {
  return Object.assign({
    ok: true, mismatches: [], checked: true, degraded: true, escalated: true, kind,
    source: 'unreadable', attempts: 0, unreadable: [], trustedAt: null, message: ''
  }, fields);
}

function hashFile(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** يُستدعى مرة واحدة أثناء البناء (قبل التغليف النهائي) لإنشاء/تحديث الـ manifest */
function generateManifest(opts) {
  const cfg = resolveOptions(opts);
  const manifest = {};
  for (const file of cfg.watchedFiles) {
    const p = watchedPathFor(cfg.dir, file);
    if (p && fs.existsSync(p)) manifest[file] = hashFile(p);
  }
  for (const res of WATCHED_RESOURCES) {
    const p = resolveResourcePath(cfg.dir, res);
    if (p) manifest[res] = hashFile(p);
  }
  // معرّف بناء: تحديث حقيقي للبرنامج بيدخل بمعرّف جديد. تغيير البصمات تحت نفس المعرّف = تلاعب.
  // معرّف البناء مصدره خارج البيان (نسخة الحزمة + ختم البناء) — لو اتحسب من البيان نفسه،
  // إعادة توليد البيان بتطلع معرّف جديد والفحص بيعدّي، والادعاء بيبقى بلا سند.
  manifest[STATE_META_PREFIX + 'buildId'] = cfg.buildId || readExternalBuildId(cfg) || buildIdFrom(manifest);
  fs.writeFileSync(cfg.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

function externalBuildIdPath(cfg) {
  return path.join(cfg.dir, 'build-id.json');
}

/**
 * معرّف البناء الخارجي مع تفريق الغياب عن القفل (حكم المالك 19:32): مفقود ≠ موجود ومش مقروء.
 * المحاولات هنا زي البيان: 3 محاولات بـsleepSync قبل الحكم.
 */
function readExternalBuildIdDetailed(cfg) {
  const p = externalBuildIdPath(cfg);
  if (!fs.existsSync(p)) return { ok: false, missing: true, value: null, attempts: 0, error: null };
  let lastError = null;
  for (let attempt = 1; attempt <= cfg.attempts; attempt++) {
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      const value = raw && typeof raw.buildId === 'string' && raw.buildId ? raw.buildId : null;
      return { ok: true, missing: false, value, attempts: attempt, error: null };
    } catch (e) {
      lastError = e;
      if (attempt < cfg.attempts) sleepSync(cfg.retryDelayMs);
    }
  }
  return { ok: false, missing: false, value: null, attempts: cfg.attempts, error: lastError };
}

function readExternalBuildId(cfg) {
  try {
    const raw = JSON.parse(fs.readFileSync(externalBuildIdPath(cfg), 'utf8'));
    return raw && typeof raw.buildId === 'string' && raw.buildId ? raw.buildId : null;
  } catch {
    return null;
  }
}

function buildIdFrom(manifest) {
  const files = Object.keys(manifest).filter((k) => !k.startsWith(STATE_META_PREFIX)).sort();
  return crypto.createHash('sha256').update(files.map((f) => f + ':' + manifest[f]).join('|')).digest('hex').slice(0, 16);
}

function manifestFiles(manifest) {
  const out = {};
  for (const [k, v] of Object.entries(manifest || {})) {
    if (!k.startsWith(STATE_META_PREFIX)) out[k] = v;
  }
  return out;
}

/**
 * يُستدعى عند إقلاع البرنامج للتحقق من عدم تعديل الملفات منذ البناء الرسمي.
 * @returns {{ ok: boolean, mismatches: string[], checked: boolean }}
 *          checked=false يعني عدم وجود manifest أصلاً (بيئة تطوير غالباً) — لا نُفشل الفحص حينها
 */
function checkIntegrity(opts) {
  const cfg = resolveOptions(opts);
  const state = cfg.statePath ? readTrustedState(cfg.statePath) : null;

  // 8) بلا بيان: البرنامج المثبَّت ده فشل صريح، وبيئة التطوير تخطي كما هو.
  if (!fs.existsSync(cfg.manifestPath)) {
    if (cfg.packaged) {
      // حكم المالك 19:41 (D6j): المثبّت بيشحن البيان دايماً، فغيابه فشل صريح (مش حالة مسمّاة).
      // وفحص الملفات المراقبة بيتنفّذ ويتجمّع مستقل عن وجود البيان: البيان المفقود بيتسجل mismatch لوحده
      // مع أي ملف مراقب مفقود/غير مقروء، مش بيغطي تعديل license.cjs ولا بيخفيه.
      const fileIssues = [];
      const fileUnreadable = [];
      for (const file of cfg.watchedFiles) {
        const h = hashWatchedWithRetries(file, cfg);
        if (h.ok) continue;
        if (h.missing) fileIssues.push(file + ' (مفقود)');
        else { fileIssues.push(file + ' (غير مقروء)'); fileUnreadable.push(file); }
      }
      const mismatches = ['integrity-manifest.json (مفقود)'].concat(fileIssues);
      return {
        ok: false, mismatches, checked: true, degraded: false,
        source: 'none', attempts: 0, unreadable: fileUnreadable, causeFile: 'integrity-manifest.json',
        trustedAt: state ? state.at || null : null,
        message: 'ملف السلامة (integrity-manifest.json) مفقود من البرنامج المثبَّت، فلا يمكن التحقق من سلامة الملفات' +
          (fileIssues.length ? '، وكمان: ' + fileIssues.join(', ') : '') +
          '. البرنامج يعمل للقراءة فقط، ويمكنك تصدير بياناتك. أعد تثبيت البرنامج من المصدر الرسمي.'
      };
    }
    return {
      ok: true, mismatches: [], checked: false, degraded: false,
      source: 'none', attempts: 0, unreadable: [], trustedAt: null, message: ''
    };
  }

  const read = readManifestWithRetries(cfg);
  if (!read.ok) {
    // 9) البيان تالف/مقفول: خطأ قراءة مش دليل تعديل. ثلاث إقلاعات متتالية غير مقروءة = حالة مسمّاة
    //    (مش tampered، ومش «أعد التثبيت»): الملف مقفول أو غير مقروء.
    const bump = bumpUnreadable(cfg, state, ['integrity-manifest.json']);
    const consecutiveUnreadable = bump.count;
    const code = (read.error && (read.error.code || read.error.name)) || 'خطأ';
    const note = bump.persisted ? '' : NOT_PERSISTED_NOTE;
    if (consecutiveUnreadable >= cfg.maxConsecutiveUnreadable) {
      return unverifiedResult('integrity_unreadable', {
        // نفس القاعدة في كل الفروع: الحقل بيحمل كل المصادر اللي الرسالة بتسمّيها.
        source: 'unreadable', attempts: read.attempts, unreadable: lockedSourceNames(bump.counters), causeFile: 'integrity-manifest.json',
        trustedAt: state ? state.at || null : null,
        consecutiveUnreadable, counterPersisted: bump.persisted,
        message: (lockedSourcesText(bump.counters) || 'ملف مقفول أو غير مقروء') + '. لا حكم على سلامة الملفات، والحالة الموثوقة الأخيرة هي السارية. ده مش دليل تعديل. أغلق أي برنامج حماية يمسك الملف أو أعد تشغيل الجهاز.' + note
      });
    }
    return {
      ok: true, mismatches: [], checked: true, degraded: true,
      source: state && state.ok ? 'last-trusted' : 'unreadable',
      attempts: read.attempts, unreadable: lockedSourceNames(bump.counters), trustedAt: state ? state.at || null : null,
      consecutiveUnreadable, counterPersisted: bump.persisted,
      message: (lockedSourcesText(bump.counters) ? lockedSourcesText(bump.counters) + '؛ ' : '') + 'لا حكم على سلامة الملفات، والحالة الموثوقة الأخيرة هي السارية.' + note
    };
  }

  const manifest = read.manifest && typeof read.manifest === 'object' ? read.manifest : {};
  const files = manifestFiles(manifest);
  const mismatches = [];
  const unreadable = [];

  // 7) بيان فيه صفر صفوف = فشل، مش أخضر. وملف مراقب ناقص من البيان = عدم تطابق.
  const declared = Object.keys(files);
  if (declared.length === 0) {
    return {
      ok: false, mismatches: ['integrity-manifest.json (فارغ)'], checked: true, degraded: false, causeFile: 'integrity-manifest.json',
      source: 'manifest', attempts: read.attempts, unreadable: [], trustedAt: null,
      message: 'ملف السلامة لا يعلن أي ملف مراقب — لا يمكن التحقق من شيء. أعد تثبيت البرنامج من المصدر الرسمي.'
    };
  }
  for (const file of cfg.watchedFiles) {
    if (!files[file]) { mismatches.push(file + ' (غير معلن في البيان)'); continue; }
    const h = hashWatchedWithRetries(file, cfg);
    if (!h.ok) {
      if (h.missing) mismatches.push(file + ' (مفقود)');
      else unreadable.push(file);
      continue;
    }
    if (h.hash !== files[file]) mismatches.push(file);
  }

  // M-40: ثنائيات whisper بتتقارن **لو** مسارها اتحل في التخطيط الحالي. مش موجودة = تخطّي
  // بهدوء (فرق تخطيط تطوير/حزمة)، مش عدم تطابق — ما نوديش كل عميل لقراءة فقط بسبب مسار.
  for (const res of WATCHED_RESOURCES) {
    const declaredHash = files[res];
    if (!declaredHash) continue;
    const p = resolveResourcePath(cfg.dir, res);
    if (!p) continue;
    try {
      if (hashFile(p) !== declaredHash) mismatches.push(res);
    } catch { /* غير مقروء: مش دليل تعديل */ }
  }

  if (mismatches.length > 0) {
    return {
      ok: false, mismatches, checked: true, degraded: false, causeFile: mismatches.join(', '),
      source: 'manifest', attempts: read.attempts, unreadable, trustedAt: null,
      message: 'فشل فحص سلامة الملفات: الملفات المتأثرة: ' + mismatches.join(', ') + '. أعد تثبيت البرنامج من المصدر الرسمي.'
    };
  }

  // 10) معرّف البناء. المصدر الخارجي: build-id.json بيتولد مع البيان وقت البناء.
  //     - _buildId ناقص من البيان = فشل (بيان بلا هوية بناء ما ينفعش يتقارن بحاجة).
  //     - build-id.json ناقص في الحزمة المثبَّتة = فشل. في التطوير غير المثبَّت: يتسمّى (buildIdSource:'none') ويعدّي.
  //     - نفس معرّف البناء ببصمة بيان مختلفة عن آخر حالة موثوقة = بيان اتغيّر.
  //     حد التصميم في رأس الملف: إعادة كتابة البيان وbuild-id.json مع بعض بتعدّي.
  const digest = manifestDigest(files);
  const buildId = String(manifest[STATE_META_PREFIX + 'buildId'] || '');
  const extRead = readExternalBuildIdDetailed(cfg);
  const externalBuildId = extRead.value;
  const buildIdSource = externalBuildId ? 'external' : 'none';
  const bad = (what, msg, causeFile) => ({
    ok: false, mismatches: [what], checked: true, degraded: false, causeFile: causeFile || what,
    source: 'manifest', attempts: read.attempts, unreadable: [], trustedAt: state ? state.at || null : null, buildIdSource,
    message: msg + ' أعد تثبيت البرنامج من المصدر الرسمي.'
  });
  if (!buildId) {
    return bad('integrity-manifest.json (معرّف البناء _buildId ناقص)', 'ملف السلامة بلا معرّف بناء، فلا يمكن ربطه ببناء البرنامج.');
  }
  // 1) build-id.json: مفقود في المثبّت = فشل (المثبّت بيشحنه دايماً، والمسح مش قفل). موجود ومقفول =
  //    نفس سياسة البيان المقفول: 3 محاولات + عدّاد إقلاعات، وحالة مسمّاة بعدها بلا tampered.
  if (extRead.missing && cfg.packaged) {
    return bad('build-id.json (مفقود)', 'ملف معرّف البناء (build-id.json) مفقود من البرنامج المثبَّت.', 'build-id.json');
  }
  if (!extRead.ok && !extRead.missing) {
    const bumpB = bumpUnreadable(cfg, state, ['build-id.json'], ['integrity-manifest.json']);
    const codeB = (extRead.error && (extRead.error.code || extRead.error.name)) || 'خطأ';
    const noteB = bumpB.persisted ? '' : NOT_PERSISTED_NOTE;
    if (bumpB.count >= cfg.maxConsecutiveUnreadable) {
      return unverifiedResult('build_id_unreadable', {
        // الحقل بيحمل كل المصادر اللي الرسالة بتسمّيها، مش واحد: الرسالة أدق من الحقل قبل كده.
        source: 'unreadable', attempts: extRead.attempts, unreadable: lockedSourceNames(bumpB.counters), causeFile: 'build-id.json',
        buildIdSource, trustedAt: state ? state.at || null : null,
        consecutiveUnreadable: bumpB.count, counterPersisted: bumpB.persisted,
        message: (lockedSourcesText(bumpB.counters) || 'ملف مقفول أو غير مقروء') + '. لا حكم على سلامة الملفات، والحالة الموثوقة الأخيرة هي السارية. ده مش دليل تعديل. أغلق أي برنامج حماية يمسك الملف أو أعد تشغيل الجهاز.' + noteB
      });
    }
    return {
      ok: true, mismatches: [], checked: true, degraded: true, unreadable: lockedSourceNames(bumpB.counters), causeFile: 'build-id.json',
      source: state && state.ok ? 'last-trusted' : 'unreadable',
      attempts: extRead.attempts, trustedAt: state ? state.at || null : null,
      consecutiveUnreadable: bumpB.count, counterPersisted: bumpB.persisted, buildIdSource,
      message: (lockedSourcesText(bumpB.counters) ? lockedSourcesText(bumpB.counters) + '؛ ' : '') + 'لا حكم على سلامة الملفات، والحالة الموثوقة الأخيرة هي السارية.' + noteB
    };
  }
  if (!externalBuildId && cfg.packaged) {
    return bad('build-id.json (موجود بلا معرّف بناء)', 'ملف معرّف البناء (build-id.json) موجود لكنه بلا معرّف بناء صالح.', 'build-id.json');
  }
  if (externalBuildId && externalBuildId !== buildId) {
    return bad('integrity-manifest.json (من بناء مختلف: ' + buildId + ' ≠ ' + externalBuildId + ')',
      'ملف السلامة مش من نفس بناء البرنامج (معرّف البيان ' + buildId + '، ومعرّف البناء ' + externalBuildId + ').');
  }
  const sameBuild = !!(state && state.buildId && buildId && state.buildId === buildId);
  if (sameBuild && state.manifestDigest && state.manifestDigest !== digest) {
    return bad('integrity-manifest.json (بصمته اتغيّرت تحت نفس معرّف البناء ' + buildId + ')',
      'ملف السلامة اتغيّر تحت نفس معرّف البناء.');
  }

  if (unreadable.length > 0) {
    // 4) ملف مراقب غير مقروء بيصعّد بنفس سياسة البيان غير المقروء: ثلاث إقلاعات متتالية = حالة مسمّاة.
    const bump = bumpUnreadable(cfg, state, unreadable, ['integrity-manifest.json', 'build-id.json']);
    const note = bump.persisted ? '' : NOT_PERSISTED_NOTE;
    if (bump.count >= cfg.maxConsecutiveUnreadable) {
      return unverifiedResult('integrity_unreadable', {
        source: 'unreadable', attempts: read.attempts, unreadable, causeFile: unreadable.join(', '), trustedAt: state ? state.at || null : null,
        consecutiveUnreadable: bump.count, counterPersisted: bump.persisted, buildIdSource,
        message: (lockedSourcesText(bump.counters) || 'ملف مقفول أو غير مقروء') + '. لا حكم على سلامة الملفات، والحالة الموثوقة الأخيرة هي السارية. ده مش دليل تعديل. أغلق أي برنامج حماية يمسك الملف أو أعد تشغيل الجهاز.' + note
      });
    }
    return {
      ok: true, mismatches: [], checked: true, degraded: true,
      source: state && state.ok ? 'last-trusted' : 'unreadable',
      attempts: read.attempts, unreadable, trustedAt: state ? state.at || null : null,
      consecutiveUnreadable: bump.count, counterPersisted: bump.persisted, buildIdSource,
      message: (lockedSourcesText(bump.counters) ? lockedSourcesText(bump.counters) + '؛ ' : '') + 'لا حكم على سلامة الملفات، والحالة الموثوقة الأخيرة هي السارية.' + note
    };
  }

  let stateWritten = true;
  if (cfg.statePath) {
    stateWritten = writeTrustedState(cfg.statePath, {
      ok: true,
      at: new Date().toISOString(),
      buildId,
      manifestDigest: digest,
      consecutiveUnreadable: 0,
      unreadableBySource: {}, // فحص سليم كامل = كل العدّادات بتتصفّر
      checkedFiles: cfg.watchedFiles.filter((f) => !!files[f])
    });
  }
  return {
    ok: true, mismatches: [], checked: true, degraded: false,
    source: 'manifest', attempts: read.attempts, unreadable: [], trustedAt: null, buildIdSource,
    stateWritten,
    message: stateWritten ? '' : 'تعذّر حفظ آخر حالة سلامة موثوقة في مجلد بيانات البرنامج (غير قابل للكتابة).'
  };
}

/**
 * W4: نتيجة الفحص كانت بتتحسب مرة واحدة عند الإقلاع وعمرها ما بتتحدّث، فملف اتعبث بيه
 * بعد الإقلاع ما بيوصلش للحالة أبداً. المسبار ده بيفحص عند الطلب بذاكرة قصيرة (مش لقطة أبدية).
 */
function createIntegrityProbe(opts, cacheMs) {
  const ttl = Number.isFinite(cacheMs) ? cacheMs : 1500;
  let cached = null;
  let at = 0;
  return {
    get() {
      const now = Date.now();
      if (cached && now - at < ttl) return cached;
      cached = checkIntegrity(opts);
      at = now;
      return cached;
    },
    invalidate() { cached = null; at = 0; }
  };
}

/**
 * كاش نتيجة الفحص لكل عملية (بند 2، حكم المالك 19:48): checkIntegrity بيكلّف 241ms لما المانيفست
 * مقفول (3 محاولات + sleepSync)، وكان بيتنادى على كل loadAllData. النتيجة بتتحسب مرة عند الإقلاع
 * وبتتقرا من هنا؛ مسار تحميل ما بيعيدش دورة المحاولات/النوم.
 * التحديث: انتهاء الصلاحية (دقيقة) أو invalidateIntegrityCache() صريحة (استعادة/تغيير ملفات).
 */
let cachedIntegrity = null;
const INTEGRITY_CACHE_MS = 60 * 1000;

function integrityCacheKey(cfg) {
  return [cfg.dir, cfg.manifestPath, cfg.statePath, cfg.packaged ? 1 : 0, cfg.buildId || ''].join('|');
}

function checkIntegrityCached(opts) {
  const cfg = resolveOptions(opts);
  const key = integrityCacheKey(cfg);
  const ttl = opts && Number.isFinite(opts.cacheMs) ? opts.cacheMs : INTEGRITY_CACHE_MS;
  if (cachedIntegrity && cachedIntegrity.key === key && (Date.now() - cachedIntegrity.at) < ttl) {
    return { ...cachedIntegrity.result, fromCache: true };
  }
  const result = checkIntegrity(opts);
  cachedIntegrity = { key, at: Date.now(), result };
  return result;
}

function invalidateIntegrityCache() {
  cachedIntegrity = null;
}

module.exports = { generateManifest, checkIntegrity, checkIntegrityCached, invalidateIntegrityCache, configure, createIntegrityProbe, WATCHED_FILES, isResourceEntry, resolveResourcePath };
