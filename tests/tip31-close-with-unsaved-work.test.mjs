// الإغلاق بشغل غير محفوظ: القرار نفسه (بلا Electron) — سؤال، وافتراضي «رجوع»، ومفيش إغلاق
// من غير قرار صريح. + علم الشاشة اللي الـmain بيقراه.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { unsavedCloseDialogOptions, closeDecision } = require('../electron/closeGuard.cjs');

const dlg = unsavedCloseDialogOptions();
assert.equal(dlg.type, 'warning', 'مفيش تحذير');
assert.equal(dlg.buttons.length, 2, 'لازم زرارين');
assert.equal(dlg.buttons[0], 'رجوع للبرنامج', 'الافتراضي لازم يكون الرجوع');
assert.equal(dlg.defaultId, 0, 'defaultId مش الرجوع');
assert.equal(dlg.cancelId, 0, 'Esc مش بيرجع للبرنامج');
assert.match(dlg.message, /شغل مش محفوظ/, 'العنوان مش بيقول إن فيه شغل مش محفوظ');
assert.match(dlg.detail, /بيروح|مش محفوظ/, 'التفصيل مش بيقول اللي بيحصل');

assert.equal(closeDecision(true, 0), 'stay', '«رجوع» قفل البرنامج');
assert.equal(closeDecision(true, 1), 'close', '«اقفل» ما قفلش');
assert.equal(closeDecision(false, 0), 'close', 'من غير شغل مش محفوظ، الإغلاق اتمنع');

// علم الشاشة: setUnsavedWork(true) هو اللي الـmain بيقراه من الصفحة.
const g = {};
globalThis.window = g;
const mod = await import('../src/lib/unsavedWork.ts').catch(async () => {
  const esbuild = (await import('esbuild')).default;
  const fs = await import('node:fs'); const path = await import('node:path'); const os = await import('node:os');
  const out = path.join(os.tmpdir(), `uw-${process.pid}.mjs`);
  esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.resolve('src/lib/unsavedWork.ts'))};`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  const m = await import(out); try { fs.unlinkSync(out); } catch { /* ignore */ }
  return m;
});
mod.setUnsavedWork(true);
assert.equal(g.__AGRI_UNSAVED_WORK__, true, 'الشاشة مش بتعلّم الشغل غير المحفوظ');
mod.setUnsavedWork(false);
assert.equal(g.__AGRI_UNSAVED_WORK__, false, 'العلم مش بيتشال بعد الحفظ');

console.log('\nالنتيجة: نجح (10 فحوص)');
