/** بناء الحزم مرة واحدة ومشاركتها بين كل السيناريوهات (كل سيناريو في عملية مستقلة). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
// قابل للنقل: esbuild من الشجرة اللي بنقيس عليها (AGRI_TREE)
// ١٥ ديسمبر: الافتراضي كان مسار جهاز الباني — أي شجرة تانية (زيب مستلم) كانت بتفشل
// MODULE_NOT_FOUND. الافتراضي بقى **الشجرة الحالية**؛ `AGRI_TREE` لسه بيغطي حالة القياس على شجرة تانية.
const requireFromTree = createRequire(path.join(process.env.AGRI_TREE || process.cwd(), 'package.json'));
const esbuild = requireFromTree('esbuild');

export const TREE = process.env.AGRI_TREE || process.cwd();
// حزمة لكل شجرة على حدة (مفتاح من مسار الشجرة) — اختبار إزالة في شجرة مايلوّثش قياس شجرة تانية.
// ١٦ ديسمبر (مقاس): المفتاح كان `process.env.AGRI_TREE || 'default'`، فأي تشغيل **بلا** AGRI_TREE
// — سواء من الشجرة أو من نسخة في /tmp — كان بيشارك حزمة واحدة. حارس AGP-274 طلع أحمر كدب مرة
// وأخضر في التانية على نفس الملف بالحرف، والسبب حزمة مبنية من شجرة تانية. المفتاح بقى من مسار
// الشجرة الفعلي دايماً.
const TREE_KEY = path.resolve(TREE).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+/, '').slice(-48) || 'default';
// الكاش تحت TMPDIR (مش /tmp مثبّت): بيئة بلا /tmp قابل للكتابة أو بمجلد مؤقت خاص ما بتكسرش القياس.
export const CACHE = path.join(os.tmpdir(), 'agri-super', TREE_KEY);
process.chdir(TREE);
const require = createRequire(import.meta.url);
const STUB = path.join(CACHE, 'react-stub.cjs');

const LIB_MODULES = [
  'db-storage', 'ai-queryExecutor',
  'accounting', 'returnCancel', 'collectionGate', 'invoiceCredit', 'discount', 'amounts', 'utils',
  'representativeStatement', 'profitCards', 'booksSheet', 'openingInventory', 'stockShortage',
  'lineCost', 'whyBalance', 'productAudit', 'representativeAudit', 'invoiceSaveGate', 'invoicePrint', 'returnCancel',
  // قرار ١٤ ديسمبر: قارئ تواريخ الاستيراد — الحراس بتقيسه من الحزمة زي باقي المكتبات
  'importDates',
  'licenseLock', 'licenseUi', 'activationFeedback', 'moneyMarks'
];

// ١٦ ديسمبر: البديل بيتكتب وقت الاستيراد — `libs()` (المتزامنة) و`harness` بيحتاجوه قبل `buildAll`.
function ensureStub() {
  fs.mkdirSync(CACHE, { recursive: true });
  if (!fs.existsSync(STUB)) {
    const src = fs.readFileSync(path.join(TREE, 'tests', 'helpers', 'react-stub.cjs'), 'utf8');
    fs.writeFileSync(STUB, src.replace(/function useEffect\(fn\) \{[\s\S]*?\n\}/, `function useEffect(fn, deps) {\n  const i = cursor++;\n  const prev = hooks[i];\n  if (!prev) { hooks[i] = { deps: Array.isArray(deps) ? deps.slice() : null }; pendingEffects.push(fn); return; }\n  const pd = prev.deps;\n  const changed = !Array.isArray(deps) || !Array.isArray(pd) || deps.length !== pd.length || deps.some((d, j) => !Object.is(d, pd[j]));\n  if (changed) { hooks[i] = { deps: Array.isArray(deps) ? deps.slice() : null }; pendingEffects.push(fn); }\n}`));
  }
}
ensureStub();

export async function buildAll() {
  ensureStub();
  const appctx = path.join(CACHE, 'appctx.cjs');
  const libs = path.join(CACHE, 'libs.cjs');
  // ١٥ ديسمبر: الكاش كان «لو الملف موجود ما تبنيش» — فأي تعديل في `src` بعد أول بناء **ما بيوصلش**
  // للقياس، والحارس بيقيس كود قديم ويطلع أخضر كدب. دلوقتي: بنبني تاني لو أي ملف في `src` أحدث من الحزمة.
  const newestSrc = (dir) => {
    let newest = 0;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) { walk(full); continue; }
        const t = fs.statSync(full).mtimeMs;
        if (t > newest) newest = t;
      }
    };
    try { walk(dir); } catch { /* مش موجود */ }
    return newest;
  };
  const srcStamp = newestSrc(path.join(TREE, 'src'));
  const stale = (f) => !fs.existsSync(f) || (srcStamp > fs.statSync(f).mtimeMs);
  if (stale(appctx) || stale(libs)) {
    await esbuild.build({
      entryPoints: [path.join(TREE, 'src', 'store', 'AppContext.tsx')],
      bundle: true, format: 'cjs', platform: 'node', outfile: appctx, jsx: 'transform', logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"test"' },
      loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
      plugins: [{
        name: 'react-stub', setup(build) {
          build.onResolve({ filter: /^react$/ }, () => ({ path: STUB, external: true }));
          build.onResolve({ filter: /^react-dom/ }, () => ({ path: STUB, external: true }));
        }
      }]
    });
  }
  if (stale(libs)) {
    const entry = libsEntry();
    await esbuild.build(libsOptions(entry, libs));
  }
  return { appctx, libs };
}

function libsEntry() {
  const entry = path.join(CACHE, 'libs-entry.mjs');
  fs.writeFileSync(entry, LIB_MODULES.map(m => m === 'db-storage' ? `export * from ${JSON.stringify(path.join(TREE, 'src', 'db', 'storage.ts'))};` : m === 'ai-queryExecutor' ? `export * from ${JSON.stringify(path.join(TREE, 'src', 'lib', 'ai', 'queryExecutor.ts'))};` : `export * from ${JSON.stringify(path.join(TREE, 'src', 'lib', m + '.ts'))};`).join('\n'));
  return entry;
}

function libsOptions(entry, libs) {
  return {
    entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: libs, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    loader: { '.ttf': 'empty', '.otf': 'empty', '.woff': 'empty', '.woff2': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'text' },
    // ١٦ ديسمبر: الواجهة البرمجية المتزامنة (buildSync) ما بتقبلش plugins، فالتوجيه لبديل React
    // بقى `alias` — شغال في الاتنين (المتزامن وغير المتزامن).
    alias: { react: STUB }
  };
}

// ١٦ ديسمبر: `common.mjs` بينادي `libs()` وقت الاستيراد — قبل ما `buildAll` تشتغل. في كاش جديد
// (أول تشغيل على شجرة) الملف مش موجود، فكل السيناريوهات كانت بتفشل بـMODULE_NOT_FOUND. دلوقتي
// `libs()` بتبني بشكل متزامن لو الملف مش موجود، والقياس بيمشي من أول تشغيل.
export function libs() {
  fs.mkdirSync(CACHE, { recursive: true });
  const target = path.join(CACHE, 'libs.cjs');
  if (!fs.existsSync(target)) esbuild.buildSync(libsOptions(libsEntry(), target));
  return require(target);
}
export function appctxBundle() { return path.join(CACHE, 'appctx.cjs'); }
