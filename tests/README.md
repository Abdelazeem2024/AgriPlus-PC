# الحراس والاختبارات — Agri Plus PC

## التجهيز (مرة واحدة لكل شجرة)
```
npm ci --ignore-scripts
npm rebuild better-sqlite3
node scripts/build-integrity-manifest.cjs      # البيان بيتولّد في البناء فقط (PC-118)
node tests/super/prebuild.mjs                  # يبني حزمة الحراس لشجرة بعينها في /tmp/agri-super/<مفتاح الشجرة>/
```
Node المطلوب: نفس نسخة `package.json` (٢٢). من غير `prebuild` الحراس بتقع بـ`MODULE_NOT_FOUND` على `libs.cjs`.

## تشغيل حارس واحد
```
AGRI_TREE=$(pwd) AGRI_SRC=$(pwd) node tests/guard-<name>.test.mjs
```
- `AGRI_TREE` بتحمّل المتجر الحقيقي (`src/store/AppContext.tsx`) والقاعدة الحقيقية (`electron/db.cjs`).
- `AGRI_SRC` بتشغلها الحراس عشان تلاقي `electron/` و`src/`.
- **PASS = خروج 0** وطبع `PASS: …` · **FAIL = خروج 1** وطبع `FAIL: …`.

## تشغيل كل الحراس
```
for t in tests/guard-*.test.mjs; do AGRI_TREE=$(pwd) AGRI_SRC=$(pwd) node "$t" || echo "FAIL $t"; done
```

## ملاحظات مهمة
- **بعد أي تعديل في `src/` أو `electron/`**: `node scripts/build-integrity-manifest.cjs` ثم `node tests/super/prebuild.mjs`. لو الحارس بيقيس سلوك قديم، امسح `/tmp/agri-super` وأعد `prebuild` — الحزمة المخزَّنة بتخلي القياس يقرا كود قديم بصمت.
- `node scripts/assert-integrity-manifest.cjs` بيتحقق من البيان **من غير ما يعيد كتابته**. `AGRI_MANIFEST_ONLY=1` بيتخطى فحص الحزمة (`dist/assets`) ويسيب فحص مطابقة البصمات — ده اللي مشغّل الاختبارات بيستخدمه (PC-118).
- **هوك وضع القراءة فقط (PC-002):** الطريق المسنود هو `require('./electron/licenseState.cjs').setLicenseReadOnly(true)` — بيحوّل حالة الترخيص لـ`canWrite:false` (state `forced-readonly`) فالبوابة الحقيقية بترفض حفظ بيانات المحل. وللراحة من الشِل: `AGRI_FORCE_READONLY=1` بيعمل نفس الحاجة. الاتنين مش بيتفعّلوا في التشغيل العادي.
- **هوك المزامنة (PC-003):** `applySyncOp(op)` على الستور بيطبّق عملية مزامنة واحدة بنفس دالة الطابور، فتجاهل نفس `opId` بيتقاس بدون `storageReady`/`syncPendingOps`.

## اختبارات غير الحراس
`tests/audit-*.test.mjs` اختبارات سلوك كاملة (تفتح الستور/الصفحة). تشغيلها زي الحراس:
`AGRI_SRC=$(pwd) node tests/audit-<name>.test.mjs`.

## خطاف جهاز المزامنة للاختبار (قرار ١٤ ديسمبر)

المدقق بيبني قاعدة مزامنة مصطنعة، والجهاز المزيّف بيتقبل **في وضع الاختبار بس**:

```js
process.env.AGRI_SYNC_TEST_DEVICE = '1';            // مطلوب
const store = require('<tree>/electron/sync/syncStore.cjs');
const q = require('<tree>/electron/sync/syncQueue.cjs');
const db = new SqliteCompat(file);
store.ensureSyncSchema(db);
const { deviceId, token } = store.createTestDevice(db, { deviceId: 'd1', token: 'test-token', label: 'موبايل', ip: '10.0.0.5' });
const auth = store.authenticate(db, token, '192.168.1.9');   // بيتخطى مطابقة IP في وضع الاختبار
// بعد كده: q.enqueueOps(db, { id: deviceId, label: 'موبايل', lastSeq: 0 }, [op1, op2, op3], new Date());
```

- في وضع التشغيل العادي `AGRI_SYNC_TEST_DEVICE` مش موجود ⇒ `createTestDevice` بترفض، ومطابقة IP شغالة.
- `electron/sync/syncServer.cjs` بيمر على `authenticate` نفسه، فالتوكن من الخطاف بيعدّي على `POST /v1/ops` كمان.
- مثال حي وكامل للسيناريو التلاتي (سليمة · مرفوضة · سليمة) في `tests/audit-pc079b-ack-endpoint.test.mjs`،
  وبيقيس المسارين: الرد المباشر و`GET /v1/ack` (اللي بيقرأ المرفوضات من القاعدة).

## هوية النسخة

- `scripts/build-audit-zip.cjs` بيبني الزيب باسم `AgriPlus-PC-<version>-audit-<12 حرف من بصمة المحتوى>.zip`
  من نفس `electron/build-id.json`، وبيتحقق قبل ما يخلص إن الاسم = اللي جوه.
- `tests/audit-build-id-matches-zip-name.test.mjs` — على الشجرة، وعلى زيب مسلَّم:
  `AGRI_ZIP=/downloads/<zip> node tests/audit-build-id-matches-zip-name.test.mjs`.

## خطاف تطبيق طابور المزامنة (قرار ١٤ ديسمبر)

حلقة تطبيق الطابور في المتجر مربوطة بـ`window.electronAPI.syncPendingOps`، فالهيكل ما بيوصلهاش
والعمليات بتفضل في الطابور (تحصيلات = ٠). الخطاف بيمر على **نفس** `syncApplyRef` اللي البرنامج
بيستعمله (نفس الوسم `syncOpId` ونفس فلتر التكرار)، ومتاح في وضع الاختبار بس:

```js
const ctx = m.ctx();
const results = await ctx.applyQueuedSyncOps([
  { opId: 'op-1', kind: 'collection.create', at: '2026-12-14T10:00:00.000Z',
    payload: { customerId: 'c1', customerName: 'مزارع أ', amount: 200, date: '2026-12-14' } }
]);
// results = [{ opId: 'op-1', ok: true }]
await m.settle(400);
```

- في وضع الإنتاج القيمة دي `undefined` (مش باباً في نسخة البيع).
- نفس الـ`opId` مرتين ⇒ مستند واحد. المثال الكامل (تحصيل + فاتورة + مخزون) في
  `tests/audit-pc003-sync-apply-loop.test.mjs`.
