# بوابة عدّاد التنفيذ — verify:guards (١٧ ديسمبر ٢٠٢٦)

إعادة تنفيذ بعد ضياع `/tmp`، في `~/workspace/.pc142-work/c` وبـ`TMPDIR` داخل
workspace **برّه شجرة البرنامج** (`~/workspace/.pc142-work/tmp-gate`): `TMPDIR`
جوّه الشجرة بيصنع حمراء كاذبة، لأن المنتج بيرفض كتابة نسخ احتياطية ومفاتيح
خاصة جوّه مجلد التثبيت (مقاس: ٩ ملفات حمراء زيادة اختفت لما خرج برّه).

## الأعداد

| | ملفات | يتشغّل | مستثنى معلن | أخضر | أحمر | بلا تنفيذ | تأكيدات منفَّذة |
|---|---|---|---|---|---|---|---|
| قبل (موثّق) | 746 | 746 | 0 | 594 | 152 | 88 | 11571 |
| الجولة السابقة (موثّق، ضاعت) | 746 | 731 | 15 | 697 | 34 (29 حقيقي + 5 بيئي) | 0 | 13348 |
| **النهاردة (تشغيل كامل)** | **746** | **731** | **15** | **696** | **35 (29 حقيقي + 6 بيئي/متذبذب)** | **0** | **13412** |

تشغيل كامل: تزامن ٦، مهلة ملف ٦٠٠ ثانية، ٨٣١ ثانية، محرّكات node ٧١٦ /
electron ١٥ (إعادة ABI بس). البوابة خرجت بـ1 — الحكم الصح طول ما فيه أحمر.
ختم البناء بعد الإصلاحات: `1.7.42-f70f73ad4221`، و`verify:manifest` أخضر.

تذبذب مقاس بين ثلاث تشغيلات كاملة النهاردة: 687/44 (`TMPDIR` جوّه الشجرة) ثم
695/36 ثم 696/35. ملفات بتقلب تحت التزامن وكلها خضرا منفردة:
`batch1-acceptance`، `tip31-returns-cost-card-rendered`، `guard-weak-batch2`،
`invoice-save-button-in-viewport`. الفرق عن الجولة السابقة (+١ أحمر) جوه
التذبذب ده.

## اللي اتصلح

- عدّاد __agriCheck(ok,failed) في tests/helpers/assert-counter.cjs (النداء القديم __agriCheck(n) لسه شغال)
- تسجيل فحوص 182 ملفًا بتحويل AST (scripts/register-guard-checks.mjs، idempotent): eq/check بلا assert + شكل fail.push بصافي صادق؛ 16 ملفًا تانيين مسجلين أصلًا عبر assert جوّه الدالة (المجموع 198)
- استثناء معلن notAGuard (tests/super + measure/probe/.measure. = 13) واحترام SKIP: (2) — الكلي 746 = 731 يتشغّل + 15 مستثنى، وكل مستثنى مطبوع بسببه
- بناء حزم القياس مرة واحدة قبل أول حارس، إعادة Electron عند خطأ ABI فقط، مهلة ملف 600ث، طباعة سبب كل ملف، --json للنتيجة
- AGRI_CHROME بيتحلّ مرة في البوابة ويتمرّر لكل طفل؛ حراس المتصفح كلها بتقراه أولاً و--no-sandbox موجود؛ بوابة أمان Electron بتعيد بـ--no-sandbox على رسالة root كمان
- mock pc084: removeListener/removeAllListeners على ipcMain/app/النافذة/webContents
- اختبارا dist (settings-dom + tip28d) بيبنوا بمجلد مؤقت بدل dist المشترك
- حراس قديمة دون إضعاف: agp217 (الالتزام بس لما git موجود + بصمة المصدر تطابق الوسم)، pc111 (12 عموداً بعمودي المستقبلية وقيمهما)، pc005 (سبب R-137 + سيناريو بصمة اتغيّرت على جهاز مُرسى)، desktop-updater (إصلاح controller تحت)
- إصلاح تطبيق: AppContext تحذير بيع فوق مخزون إبلاغ فقط في كل المسارات (قرار مالك تحذير+سماح، مفيش بوابة/رفض للنقص)
- إصلاح تطبيق: controller.cjs مرة-في-اليوم لكل مسار تلقائي بما فيه startup + dismiss بيحفظ النسخة المؤجلة وما بترجعش بانر
- كاش حزم super ومسارات مؤقتة صريحة في 5 حراس بقت على os.tmpdir() (TMPDIR) بدل /tmp مثبّت
- إعادة ختم بناء وبيان سلامة: build:app كامل، verify:manifest أخضر، buildId 1.7.42-f70f73ad4221

## المستثنى المعلن (١٥)

- `tests/audit-a01-collection-invoice-link.measure.test.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/audit-cash-kept-all-surfaces.test.mjs` — SKIP: يختبر «إلغاء المرتجع» (cancelReturn) — الميزة اتشالت بقرار المالك ١٤ ديسمبر (بديلها «تعديل المرتجع»)، والسكربت بيقيس واجهة مش موجودة. يحتاج إعادة كتابة على مسار التعديل قبل ما يرجع للبوابة.
- `tests/audit-layer-identity-all-paths.test.mjs` — SKIP: بيقيس مسار «إلغاء المرتجع» عبر `cancelReturn` — الواجهة دي اتشالت من الستور بقرار المالك ١٤ ديسمبر (بديلها «تعديل المرتجع»). باقي المسارات مقاسة في حراس تانية؛ يحتاج إعادة كتابة على مسار التعديل قبل ما يرجع للبوابة.
- `tests/measure-agp146-damaged-cells.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/measure-agp146-damaged-groups-cell.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/measure-legacy-cancelled-return.test.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/measure-restore-after-activity.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/measure-restore-wipes-password.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/probe-d13-orphans.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/super/build.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/super/common.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/super/harness.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/super/oracle.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/super/page.mjs` — notAGuard: حزمة قياس/أداة، مش حارس
- `tests/super/prebuild.mjs` — notAGuard: حزمة قياس/أداة، مش حارس

## الأحمر الباقي (٣٥) — للدمج لاحقًا، ما اتصلحش كود محاسبي كبير هنا

| الملف | نجاح | فشل | exit | النوع | ملاحظة |
|---|---|---|---|---|---|
| tests/audit-agp055-invoice-paper-account-block.test.mjs | 11 | 3 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/audit-pc017-pc026-text-markers-and-wipe.test.mjs | 24 | 3 | 3 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/audit-pc020-forward-receipt-settles.test.mjs | 15 | 1 | 3 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/audit-pc071-future-date-warning-all-paths.test.mjs | 5 | 2 | 3 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/boot-writes-last-seen.test.mjs | 0 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/cluster-money-M81-rep-return-layers.test.mjs | 2 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/comprehensive-verification-test.mjs | 2104 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/guard-agp268-cancel-return-restores-stock.test.mjs | 4 | 2 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/guard-orphan-customer-id-named.test.mjs | 17 | 1 | 3 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/guard-oversell-warning-from-store.test.mjs | 9 | 4 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/guard-pc029-raw-marks-line.test.mjs | 5 | 2 | 3 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/guard-repreturn-unknown-cost-flagged.test.mjs | 0 | 8 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/guard-weak-batch2.test.mjs | 5 | 5 | 3 | بيئي/متذبذب | متذبذب تحت التزامن: أخضر منفردًا (10/10)، NOT-RUN جوه البوابة |
| tests/guard-weak-batch3.test.mjs | 8 | 3 | 3 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/import-keeps-stored-return-total-on-discounted-invoice.test.mjs | 1 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/invoice-save-button-in-viewport.test.mjs | 4 | 2 | 1 | بيئي/متذبذب | متذبذب تحت التزامن: أخضر منفردًا (4/4)، أحمر جوه البوابة |
| tests/item36-closing-test.mjs | 112 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/item36-old-fingerprint-mock.test.mjs | 30 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/item36-restore-license-merge.test.mjs | 75 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/m-cap-own-archive-size-field.test.mjs | 0 | 0 | 124 | بيئي/متذبذب | بيئي/تعليق: الفحوص عدّت وبعدين العملية ما خرجتش — مهلة 600ث (اتأكد منفردًا: نفس التعليق بعد 150ث) |
| tests/packaged-window-no-devtools.test.mjs | 3 | 2 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/phase1-item-s2-archive-disk-cap.test.mjs | 4 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/phase1-item-s2-restore-encrypted-stream.test.mjs | 10 | 1 | 1 | بيئي/متذبذب | بيئي/نموذج ذاكرة: ذروة RSS 453م.ب فوق نموذج 347 في الحاوية |
| tests/phase1-item-s2-restore-memory-precheck.test.mjs | 3 | 1 | 1 | بيئي/متذبذب | بيئي/ذاكرة: فحص الذاكرة قبل الاستعادة ما رفضش على 96م.ب في الحاوية |
| tests/phase1-item-s2-restore-streamed-rss.test.mjs | 4 | 1 | 1 | بيئي/متذبذب | بيئي/نموذج ذاكرة: ذروة RSS 507م.ب فوق نموذج 421 في الحاوية |
| tests/phase2-06-deleted-receipt-price.test.mjs | 0 | 2 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/phase2-D3c-rate-not-rounded.test.mjs | 8 | 2 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/phase2-E-text-price-paths.test.mjs | 11 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/phase3-silent-money-writers.test.mjs | 27 | 2 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/phase4-field-raw-coverage.test.mjs | 0 | 0 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/phase5-import-return-total-from-lines.test.mjs | 0 | 3 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/tip25-opening-summary-and-valuation-one-reader.test.mjs | 16 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/tip25-rep-return-value-one-definition.test.mjs | 12 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/tip25-write-rule-one-reader.test.mjs | 46 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |
| tests/tip30-paper-prints-period-only.test.mjs | 4 | 1 | 1 | حقيقي | عيب/حارس حقيقي — للدمج لاحقًا، ما اتصلحش هنا |

النتيجة الخام لكل ملف في `~/workspace/.pc142-work/items/gate-result.json`
(والبوابة نفسها بتكتب JSON بـ`--json <path>`).

## التشغيل

```
TMPDIR=<مجلد داخل workspace برّه الشجرة> npm run verify:guards
```

الحد البنيوي زي ما هو مكتوب في البوابة: العدّاد بيقيس إن فيه تأكيدًا اتنفّذ،
مش إن التأكيد بيثبت الادّعاء.
