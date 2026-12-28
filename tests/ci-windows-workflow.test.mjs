// حارس الوركفلو: المثبّت ما يتولدش إلا بعد بوابة حراس خضرا — فحص بنية على الـYAML نفسه.
// قرار القائد (١٣ ديسمبر): الحراس مفصولة عن البناء (لأنها لينكس: chrome، /tmp، sh)،
// والاعتماد بينهم `needs: gate`. أي محاولة ترجّع الحالة القديمة (وظيفة واحدة بتبني من غير
// بوابة، أو علم تخطّي) لازم تحمّر هنا.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const WF = path.join(ROOT, '.github', 'workflows', 'build-windows.yml');
assert.ok(fs.existsSync(WF), 'ملف الوركفلو مش موجود: ' + WF);

const wf = yaml.load(fs.readFileSync(WF, 'utf8'));
assert.ok(wf && typeof wf === 'object', 'الـYAML مفضي أو مش كائن');
assert.ok(wf.jobs && typeof wf.jobs === 'object', 'مفيش jobs في الوركفلو');

const jobs = wf.jobs;
const stepsOf = (job) => (Array.isArray(job.steps) ? job.steps : []);
const runsOf = (job) => stepsOf(job).map((s) => String(s.run || ''));
const needsOf = (job) => {
  const n = job.needs;
  if (!n) return [];
  return Array.isArray(n) ? n.map(String) : [String(n)];
};

// ١) وظيفة البوابة موجودة، على لينكس، وبتشغّل البوابة الكاملة
const gate = jobs.gate;
assert.ok(gate, 'مفيش وظيفة اسمها gate');
assert.equal(String(gate['runs-on']), 'ubuntu-24.04', 'وظيفة gate لازم تشتغل على ubuntu مثبتة الإصدار (الحراس مكتوبة لينكس)');
const gateRuns = runsOf(gate).join('\n');
assert.match(gateRuns, /npm run verify:guards/, 'وظيفة gate مش بتشغّل npm run verify:guards');

// ٢) البوابة مش معلّقة على شرط ولا مسموح لها تفشل
for (const s of stepsOf(gate)) {
  assert.notEqual(s['continue-on-error'], true, 'خطوة في gate فيها continue-on-error — ده تخطّي مقنّع');
  if (s.run && /verify:guards/.test(String(s.run))) {
    assert.ok(!s.if, 'خطوة البوابة عليها شرط if — البوابة لازم تشتغل دايماً');
  }
}

// ٣) وظيفة البناء على ويندوز وبتعتمد على البوابة
const build = jobs.build;
assert.ok(build, 'مفيش وظيفة اسمها build');
// windows-2022 مثبّتة قصداً: صورة windows-latest بقت VS18، وnode-gyp القديم اللي جاي
// مع better-sqlite3 مش بيتعرّف عليها فبيقع npm ci في وظيفة البناء. VS2022 متعرّف عليه.
assert.equal(String(build['runs-on']), 'windows-2022', 'وظيفة build لازم تشتغل على windows-2022 (VS2022 اللي node-gyp بيتعرّف عليه)');
assert.ok(needsOf(build).includes('gate'), 'وظيفة build من غير needs: gate — المثبّت هيتولد وبوابة حمرا');

// ٤) أي وظيفة بتنادي electron-builder لازم تكون معتمدة على البوابة (ما عدا gate نفسها)
for (const [name, job] of Object.entries(jobs)) {
  if (name === 'gate') continue;
  const runs = runsOf(job).join('\n');
  if (/electron-builder/.test(runs)) {
    assert.ok(needsOf(job).includes('gate'), `وظيفة ${name} بتنادي electron-builder من غير needs: gate`);
  }
}

// ٥) مفيش وظيفة تانية بتشغّل البوابة (الفصل مقصود) ومفيش علم تخطّي
for (const [name, job] of Object.entries(jobs)) {
  if (name === 'gate') continue;
  assert.ok(!/verify:guards/.test(runsOf(job).join('\n')), `وظيفة ${name} بتشغّل الحراس كمان — المفروض البوابة في وظيفة واحدة`);
  assert.ok(!/SKIP[_A-Z]*GATE|--skip-guards|AGRI_SKIP/i.test(JSON.stringify(job)), `وظيفة ${name} فيها علم تخطّي للحراس`);
}

// ٦) خطوة البناء بتستخدم build:app (بلا حراس) مش build الكامل
assert.ok(runsOf(build).some((r) => /npm run build:app/.test(r)), 'وظيفة build مش بتشغّل npm run build:app');

// ٧) مفيش شرط if على وظيفة build (شرط = تخطّي مقنّع)
assert.equal(build.if, "github.event_name == 'workflow_dispatch'", 'شرط build لازم يكون dispatch فقط');
assert.ok(!gate.if, 'وظيفة gate عليها شرط if');
assert.ok(JSON.stringify(gate).includes('inject-update-pubkey'), 'gate بلا حقن مفتاح تحديث');

// ٨) خطوة الحراس بتنادي السكربت الكامل بلا --limit ولا --only ولا أي تقليم
const gateSteps = stepsOf(gate).filter((s) => /verify:guards/.test(String(s.run || '')));
assert.equal(gateSteps.length, 1, 'خطوات البوابة في gate لازم تكون واحدة بالظبط');
assert.equal(String(gateSteps[0].run).trim(), 'npm run verify:guards', 'خطوة البوابة فيها زيادة على npm run verify:guards: ' + gateSteps[0].run);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
assert.equal(pkg.scripts['verify:guards'], 'node scripts/exec-count-gate.mjs', 'verify:guards مش بينادي البوابة الكاملة: ' + pkg.scripts['verify:guards']);
assert.ok(!/--limit|--offset|--only|--slice/.test(pkg.scripts['verify:guards']), 'verify:guards فيه تقليم للحراس');

// ٩) كل سكربت ومسار مذكور في الـYAML موجود فعلاً (بنية، مش نص في كومنت)
const referenced = new Set();
for (const job of Object.values(jobs)) {
  for (const r of runsOf(job)) {
    for (const m of String(r).matchAll(/(scripts\/[A-Za-z0-9_.-]+\.(?:mjs|cjs|js))/g)) referenced.add(m[1]);
  }
}
for (const rel of referenced) {
  assert.ok(fs.existsSync(path.join(ROOT, rel)), 'الـYAML بيشاور على سكربت مش موجود: ' + rel);
}
// مجلد مخرج electron-builder لازم يطابق اللي الوركفلو بيجمع منه
const outDir = (pkg.build && pkg.build.directories && pkg.build.directories.output) || 'dist';
const collect = stepsOf(build).map((s) => String(s.run || '')).join('\n');
assert.ok(collect.includes(outDir + '/'), 'خطوة الجمع مش بتقرا من مجلد المخرج الحقيقي (' + outDir + ')');

// ١٠) خطوة ربط المثبّت بالكوميت موجودة وبعد البناء
assert.ok(runsOf(build).some((r) => /scripts\/assert-build-commit\.mjs/.test(r)), 'مفيش خطوة تربط المثبّت بالكوميت اللي عدّى البوابة');

// ١١) سلسلة التغليف بلا حراس وبلا بوابة أمنية (الفصل الكامل — قرار ١٣ ديسمبر)
const app = String(pkg.scripts['build:app'] || '');
assert.ok(!/verify:guards/.test(app), 'build:app فيه verify:guards — المفروض الحراس في gate بس');
assert.ok(!/verify:security-gate/.test(app), 'build:app فيه verify:security-gate — البوابة الأمنية مكانها gate (نافذة إلكترون + xvfb)');
for (const must of ['verify:assets', 'typecheck', 'build-stamp', 'vite build', 'build-integrity-manifest', 'verify:manifest']) {
  assert.ok(app.includes(must), 'build:app ناقص خطوة: ' + must);
}

// ١٢) البوابة الأمنية بتشتغل في gate على لينكس بـxvfb، ومش في build
const gateAll = runsOf(gate).join('\n');
assert.match(gateAll, /verify:security-gate/, 'وظيفة gate مش بتشغّل البوابة الأمنية');
assert.match(gateAll, /xvfb-run/, 'البوابة الأمنية في gate من غير xvfb');
assert.ok(!/verify:security-gate/.test(runsOf(build).join('\n')), 'وظيفة build بتشغّل البوابة الأمنية — مكانها gate');

// ١٣) ترتيب خطوات gate: بناء الباندل قبل الحراس (حراس الباندل بتقيس dist)
const gateRunSteps = stepsOf(gate).map((s) => String(s.run || ''));
const idxBuildApp = gateRunSteps.findIndex((r) => /npm run build:app/.test(r));
const idxGuards = gateRunSteps.findIndex((r) => /npm run verify:guards/.test(r));
assert.ok(idxBuildApp >= 0, 'وظيفة gate مش بتبني التطبيق قبل الحراس — حراس dist هتحمرّ على شيك أوت نضيف');
assert.ok(idxBuildApp < idxGuards, 'بناء الباندل لازم يكون قبل الحراس في gate');

// ١٤) مفيش حارس بينادي سلسلة البناء الكاملة (بتنادي الحراس ⇒ حراس جوّه حراس)
const offenders = [];
for (const f of fs.readdirSync(path.join(ROOT, 'tests')).filter((n) => n.endsWith('.mjs'))) {
  const src = fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8');
  if (/(['"]run['"]\s*,\s*['"]build['"]|npm run build['"])/.test(src)) offenders.push(f);
}
assert.deepEqual(offenders, [], 'حراس بينادوا سلسلة build الكاملة (بتنادي الحراس): ' + offenders.join(', '));

// ١٥) تأكيدات التغليف اللي كانت في الحارس القديم (مرجّعة)
const allRuns = Object.values(jobs).flatMap((j) => [...runsOf(j), ...stepsOf(j).map((st) => String(st.uses || ''))]).join('\n');
assert.match(allRuns, /npm ci\b/, 'مفيش npm ci (تثبيت بالإصدارات المقفولة)');
assert.match(allRuns, /install-app-deps/, 'مفيش إعادة بناء الموديولات الأصلية لويندوز');
assert.match(allRuns, /upload-artifact/, 'مفيش رفع artifacts');
assert.match(allRuns, /electron-builder --win/, 'مفيش تغليف NSIS');
assert.ok(fs.existsSync(path.join(ROOT, 'package-lock.json')), 'مفيش package-lock.json');
const buildCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build || {};
assert.ok(JSON.stringify(buildCfg.win || {}).includes('nsis'), 'هدف التغليف مش NSIS');
assert.ok(fs.existsSync(path.join(ROOT, buildCfg.win?.icon || 'build/icon.ico')), 'أيقونة المثبّت مش موجودة');
const nsisInclude = buildCfg.nsis && buildCfg.nsis.include;
assert.ok(nsisInclude && fs.existsSync(path.join(ROOT, nsisInclude)), 'ملف installer.nsh المذكور مش موجود: ' + nsisInclude);
const secretsUsed = [...JSON.stringify(wf).matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
// NSIS is a workflow artifact only. Manual Releases need no publish token passed to the build.
assert.deepEqual([...new Set(secretsUsed)].sort(), [], 'لا أسرار للنشر في مسار البناء: ' + secretsUsed.join(', '));
assert.match(allRuns, /electron-builder --win --publish never/, 'النشر من خطوة البناء لازم يفضل مقفول');
assert.match(allRuns, /update-key-gate\.cjs/, 'بوابة المفتاح العام وفحص المفاتيح الخاصة ناقصة');

// ١٦) على مستوى الوظيفة نفسها: مفيش continue-on-error ولا if (GitHub بيعتبر الوظيفة ناجحة
//     لقيمة needs، فالبناء كان هيشتغل ومثبّت يتولد وبوابة حمرا).
for (const [name, job] of Object.entries(jobs)) {
  assert.notEqual(job['continue-on-error'], true, 'وظيفة ' + name + ' عليها continue-on-error — تخطّي مقنّع للبوابة');
  assert.ok(!job.if || (name === 'build' && job.if === "github.event_name == 'workflow_dispatch'"), 'وظيفة ' + name + ' عليها شرط if — تخطّي مقنّع');
}

// ١٧) أي وركفلو في الريبو بيبني أو ينشر لازم يعتمد على بوابة `gate`
const WF_DIR = path.join(ROOT, '.github', 'workflows');
for (const f of fs.readdirSync(WF_DIR).filter((n) => /\.ya?ml$/.test(n))) {
  const doc = yaml.load(fs.readFileSync(path.join(WF_DIR, f), 'utf8')) || {};
  const j = doc.jobs || {};
  for (const [name, job] of Object.entries(j)) {
    const runs = stepsOf(job).map((st) => String(st.run || '') + ' ' + String(st.uses || '')).join('\n');
    const builds = /electron-builder|action-gh-release|electron:build/.test(runs);
    if (!builds) continue;
    const needs = Array.isArray(job.needs) ? job.needs.map(String) : job.needs ? [String(job.needs)] : [];
    assert.ok(needs.includes('gate'), `الوركفلو ${f} · الوظيفة ${name} بتبني/بتنشر من غير needs: gate`);
  }
}

// ١٨) أدوات النظام (xvfb + poppler) لازم تتنصّب قبل الحراس — الحراس بتستدعي pdftotext/pdfinfo/pdffonts
const idxTools = gateRunSteps.findIndex((r) => /apt-get install/.test(r) && /poppler-utils/.test(r));
assert.ok(idxTools >= 0, 'مفيش خطوة تنصيب poppler-utils في gate');
assert.ok(idxTools < idxGuards, 'تنصيب poppler/xvfb لازم يكون قبل الحراس');
assert.match(gateRunSteps[idxTools], /xvfb/, 'خطوة الأدوات مش بتنصّب xvfb');

// ١٩) Python 3.11 قبل npm ci في build: gyp القديم بيستورد distutils المتشالة من 3.12
const buildSteps = stepsOf(build);
const idxPy = buildSteps.findIndex((s) => /actions\/setup-python@[0-9a-f]{40}/.test(String(s.uses || '')));
assert.ok(idxPy >= 0, 'مفيش خطوة setup-python مثبّتة SHA كامل في build');
assert.equal(String(buildSteps[idxPy].with?.['python-version']), '3.11', 'إصدار Python في build لازم يكون 3.11 (distutils)');
const idxCi = buildSteps.findIndex((s) => /npm ci/.test(String(s.run || '')));
assert.ok(idxCi >= 0 && idxPy < idxCi, 'setup-python لازم يكون قبل npm ci في build');

// ٢٠) 1.7.53 (قرار مالك): غياب AGRI_UPDATE_PUBKEY_HEX ما يوقفش البناء على أي
//     تريجر (يدوي كمان) — تحذير مسمّى في الوظيفتين، وحقن متماثل حرفيًا
//     (parity: بايتات البوابة = بايتات الشحنة). أي رجوع لـREQUIRE/--require يحمّر.
{
  const wfText = fs.readFileSync(WF, 'utf8');
  assert.ok(!/AGRI_REQUIRE_UPDATE_KEY/.test(wfText), 'الوركفلو رجّع AGRI_REQUIRE_UPDATE_KEY — غياب المفتاح هيوقف البناء');
  assert.ok(!/update-key-gate\.cjs\s+--require/.test(wfText), 'الوركفلو رجّع --require لبوابة المفتاح');
  for (const [name, job] of [['gate', gate], ['build', build]]) {
    const inject = stepsOf(job).filter((s) => /inject-update-pubkey\.cjs/.test(String(s.run || '')));
    assert.equal(inject.length, 1, `وظيفة ${name}: خطوة حقن المفتاح لازم تكون واحدة بالظبط`);
    assert.match(String(inject[0].run), /::warning title=Update key not configured/, `وظيفة ${name}: غياب المفتاح بلا تحذير مسمّى`);
    assert.match(String(inject[0].run), /update-key-gate\.cjs/, `وظيفة ${name}: بوابة المفتاح غايبة من خطوة الحقن`);
    assert.deepEqual(Object.keys(inject[0].env || {}), ['AGRI_UPDATE_PUBKEY_HEX'],
      `وظيفة ${name}: بيئة الحقن مش متماثلة (parity) — مفاتيح زيادة: ${Object.keys(inject[0].env || {})}`);
  }
}

console.log('\nالنتيجة: نجح (20 فحص)');
process.exit(0);
