# Agri Plus

**إدارة ذكية... ونمو مستمر.**

برنامج محاسبي احترافي لسطح المكتب — مخصص لمحلات وشركات المبيدات الزراعية.

الإصدار: **1.7.55**

---

## المميزات

- عملاء · فواتير بيع متسلسلة · تحصيلات · مرتجعات · كشف حساب عميل · رصيد افتتاحي
- مندوبون · فواتير شراء · مدفوعات · مرتجعات مندوب · كشف حساب مندوب
- أصناف · بضاعة أول المدة المعزولة · مخزون تلقائي FIFO · منع البيع تحت الصفر
- أرباح محمية بكلمة مرور مشفرة (`scrypt`) يتم إعدادها لأول مرة من صفحة الأرباح
- تقارير PDF/Excel عربية · نسخ احتياطي متكامل `.agpbackup` (AES-256-GCM + SHA-256) واستعادة ذرية + نسخ مجدول + توافق JSON
- ترخيص Offline موقّع رقمياً (**Ed25519**) مرتبط بالجهاز · فترة تجريبية **30 يوماً**
- واجهة RTL عربية · الوضع الليلي

---

## التشغيل المحلي (تطوير)

```bash
npm install
npm run electron:dev
```

## البناء على جهازك (Windows)

```bash
npm install
npm run electron:build:win
```

الملف يظهر في مجلد `release/` باسم مثل:

`Agri Plus Setup 1.7.x.exe`

> `better-sqlite3` وحدة أصلية — يُفضَّل البناء على Windows أو عبر GitHub Actions.

---

## الحصول على Setup.exe من GitHub (موصى به)

### 1) ارفع المشروع

1. أنشئ مستودعًا جديدًا على GitHub (مثلاً `agri-plus`)
2. فك ضغط هذا الأرشيف
3. داخل مجلد المشروع:

```bash
git init
git add .
git commit -m "Agri Plus v1.7.36"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/agri-plus.git
git push -u origin main
```

### 2) ابنِ المثبت تلقائيًا

من تبويب **Actions** → **Build Windows (installer)** → **Run workflow**.

الوركفلو ده بيعمل وظيفتين بالترتيب: `gate` (البوابة كاملة + البوابة الأمنية على Ubuntu) وبعدها
`build` (التغليف والمثبّت على Windows، بشرط `needs: gate`). لو البوابة حمرا، المثبّت ما بيتولدش.

بعد انتهاء البناء، حمّل من **Artifacts** في التشغيل نفسه:
- `AgriPlus-Windows-installer` — مثبّت NSIS
- `AgriPlus-Windows-unpacked` — نسخة مفكوكة

**مفيش نشر تلقائي:** مفيش وسم `v*` بيبني حاجة، ومفيش Release بيتنشر لوحده. المثبّت بيتنزّل من
الـartifact، والبصمة (SHA-256) بتتطبع في ملخص التشغيل (`GITHUB_STEP_SUMMARY`) وفي
`artifacts/SHA256SUMS.txt`.

---

## التفعيل للعملاء

1. العميل ينسخ **Machine ID** من الإعدادات
2. أنت (البائع) تولّد الكود بصيغة Ed25519 (`AGRI2...`):

```bash
# مولّد الأكواد أداة منفصلة على جهاز البائع — **مش جزء من الأرشيف ده**.
# الأرشيف بيحتوي البرنامج بس (مفيش `license-generator/` جواه).
node <مسار-المولد-على-جهازك>/generate.cjs <MACHINE_ID> PERM
# أو ترخيص سنوي:
node <مسار-المولد-على-جهازك>/generate.cjs <MACHINE_ID> YEAR 1
```

3. أرسل الكود للعميل → يفعّل من الإعدادات

كلمة مرور الأرباح: لا توجد كلمة مرور افتراضية — يقوم المستخدم بتعيين كلمة المرور لأول مرة مباشرة من شاشة **الأرباح** عند فتحها.

---

## التقنيات

Electron · React · TypeScript · Vite · better-sqlite3 · Drizzle · Tailwind CSS · jsPDF · SheetJS

---

## قراءة رقم التكلفة (`readRate`)

رقم واحد، وبنفس الحكم في كل باب (خانة الشاشة، اللصق، استيراد Excel/CSV، باب التسوية):
مفيش مدخل يطلع رقماً مختلفاً عن اللي المالك هيقراه.
«1,5» = 1.5 · «1,500» و«1.500» غامض بيتسأل عنه (1.5 أو 1500) · «1,500.00» و«1.500,00» = 1500 ·
«1٬500» = 1500 · «١٥٠» = 150 · «150٫٥» = 150.5 · «150 200» مرفوض (مسافة جوه الرقم = رقمين) ·
«150-200» مرفوض (رقم واحد مطلوب). الفاصلة ما بتتشالش في صمت، والمسافة ما بتتحوّلش لرقم واحد.

---

## الاختبارات

```bash
node tests/accounting-test.mjs
node tests/opening-inventory-test.mjs
node tests/backup-restore-test.mjs
node tests/ai-assistant-test.mjs
node tests/hardening-stages-test.mjs
```

الجولة الكاملة (كل ملف في `tests/`، وسطر نتيجة لكل ملف):

```bash
bash tests/run-all.sh /tmp/agri-suite.log
```

الرقم اللي بنقوله «448/448» جاي من السكربت ده: 448 ملفاً في `tests/`، كل واحد في عملية مستقلة،
والملفات اللي محتاجة `better-sqlite3` بتعاد بـ`ELECTRON_RUN_AS_NODE=1` (العمود `runner` في اللوج
بيقول مين شغّل كل ملف). و`npm test` بقى بيمشي على نفس القايمة من الشجرة (`scripts/run-all-tests.mjs`)
مش على سطر تسعة ملفات مكتوب بالإيد — عشان أي تست جديد ما يبقاش بوابة محدش بينادي عليها.
`tests/` مش داخل في الحزمة المشحونة: `build.files` في `package.json` فيه `public/` و`electron/` و`dist/` و`package.json` بس.

