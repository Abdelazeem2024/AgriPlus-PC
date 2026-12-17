/**
 * حارس الحراس — ممنوع حارس يعدّي بلا ما ينفّذ.
 *
 * السبب (المدقق، ١١ ديسمبر): `tip31-oversell-negative-stock.test.mjs` كان بيعمل `process.exit(0)`
 * لو `jsdom` مش مثبّت، و`jsdom` مش في الاعتماديات. يعني في تثبيت نضيف الحارس يقول «تخطّي»
 * ويعدّي أخضر، والبند يتقفل على حارس ما اشتغلش ولا مرة.
 *
 * اللي بيمسكه الملف ده — أنماط «النجاح بلا تنفيذ»:
 *   ١) `process.exit(0)` بعد رسالة تخطّي/غياب أداة.
 *   ٢) `catch { passed++ }` — الفشل بيتحوّل نجاح.
 *   ٣) `catch {}` فاضي حوالين الكود اللي بيقيس.
 *   ٤) ملف مفيش فيه أي تأكيد ولا عدّاد فشل.
 *
 * التشغيل: node tests/phase5-no-silent-pass.test.mjs
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TESTS = path.join(ROOT, 'tests');
const SELF = path.basename(new URL(import.meta.url).pathname);

function testFiles() {
  // ١١ ديسمبر (قرار المارك، ١٨:٢٤): الفحص بينزل المجلدات الفرعية.
  // كان بيقرا أعلى `tests/` بس، فـ٤٧ ملف تحت `tests/reviewer/` و`tests/helpers/` كانوا خارج
  // الحارس — وفيهم `p1-s1-restore-not-atomic-*.cjs` اللي كان بيخرج 0 في `.then` و`.catch`.
  // حارس بيفحص جزء من التيستات بيدي شهادة على الجزء اللي شافه بس.
  const out = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      // `tests/helpers/` مكتبات بتُستورد، مش حراس: مالهاش نتيجة تخرج. استثناؤها مقصود
      // ومكتوب، مش إسقاط — أي ملف بيخرج نتيجة بيتفحص.
      if (entry.isDirectory() && entry.name === 'helpers' && path.basename(dir) === 'tests') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(mjs|cjs)$/.test(entry.name)) continue;
      // `_x.mjs` عُرف المشروع للمكتبة المساعدة (`_harness`, `_ts_hooks`) — مش حارس،
      // ومالهاش نتيجة تخرج. الاستثناء بالاسم مكتوب هنا مش مخفي.
      if (entry.name.startsWith('_')) continue;
      if (path.basename(full) === SELF) continue;
      out.push(full);
    }
  })(TESTS);
  return out;
}

const SKIP_WORDS = /(تخطّ|تخطي|skip|SKIP|مش مثبّت|not installed|غير مثبّت)/;

/* ─────────────────────────── أدوات التحليل ───────────────────────────
 * كل كاشف هنا دالة نقية بتاخد نص الملف وبترجّع أرقام سطور. الفصل مقصود عشان
 * ينفع نختبر الكاشف نفسه (اختبار ٦) — كاشف مش متجرَّب حارس بيدّي شهادة على نفسه.
 */

/** يفضح الأقواس اللي جوه النصوص والتعليقات: بيستبدلها بمسافات بطولها، فالأسطر ما بتتحركش. */
function maskSource(s) {
  const a = s.split('');
  const n = s.length;
  const blank = (from, to) => { for (let k = from; k < to; k++) if (a[k] !== '\n') a[k] = ' '; };
  let i = 0;
  while (i < n) {
    const c = s[i], d = s[i + 1];
    if (c === '/' && d === '/') { let j = s.indexOf('\n', i); if (j < 0) j = n; blank(i, j); i = j; continue; }
    if (c === '/' && d === '*') { let j = s.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; blank(i, j); i = j; continue; }
    if (c === '`' || c === "'" || c === '"') {
      let j = i + 1;
      while (j < n) {
        if (s[j] === '\\') { j += 2; continue; }
        if (s[j] === c) { j++; break; }
        if (c !== '`' && s[j] === '\n') break;
        j++;
      }
      blank(i, j); i = j; continue;
    }
    i++;
  }
  return a.join('');
}

function matchBlocks(masked) {
  const st = [], bl = [];
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === '{') st.push(i);
    else if (masked[i] === '}') { const o = st.pop(); if (o !== undefined) bl.push([o, i]); }
  }
  return bl;
}

const CHECK = /\bassert\b|finalAssert\(|failures\.push|process\.exitCode/;

/**
 * النمط ١ — `process.exit(0)` بعد رسالة تخطّي.
 *
 * ١١ ديسمبر (كسر القارئ A): النافذة كانت **٦ سطور** ثابتة. بلوك تخطّي من ٣٠ سطر
 * (رسالة فوق، تنضيف، خروج تحت) كان بيعدّي. دلوقتي بنمشي لفوق ٤٠ سطر ونقف عند أول
 * حدود: قوس قافل على نفس المسافة أو أرفع، أو خروج تاني، أو فراغ أوسع من سطرين.
 * الحد الأقصى مكتوب، ومفيش نافذة عشوائية.
 */
export function findSkipExit(s) {
  const lines = s.split('\n'), hits = [];
  lines.forEach((ln, i) => {
    if (!/process\.exit\(\s*0\s*\)/.test(ln)) return;
    const ind = (ln.match(/^\s*/) || [''])[0].length;
    const got = [ln];
    let gaps = 0;
    for (let j = i - 1; j >= 0 && i - j <= 40; j--) {
      const L = lines[j], t = L.trim();
      if (t === '') { if (++gaps > 2) break; continue; }
      const li = (L.match(/^\s*/) || [''])[0].length;
      if (t === '}' && li <= ind) break;
      if (/process\.exit\(/.test(t)) break;
      got.push(L);
    }
    if (SKIP_WORDS.test(got.join('\n'))) hits.push(i + 1);
  });
  return hits;
}

/** النمط ٢ — `catch` بيحوّل الفشل لنجاح. */
export function findCatchPass(s) {
  const m = maskSource(s), blocks = matchBlocks(m), hits = [];
  const re = /catch\s*(?:\([^)]*\))?\s*\{/g;
  let x;
  while ((x = re.exec(m))) {
    const open = m.indexOf('{', x.index);
    const blk = blocks.find((b) => b[0] === open);
    if (!blk) continue;
    const body = s.slice(open + 1, blk[1]);
    if (/passed\s*\+\+|\+\+\s*passed|failures\s*=\s*\[\]/.test(body)) hits.push(s.slice(0, x.index).split('\n').length);
  }
  return hits;
}

/**
 * النمط ٣ — `catch {}` فاضي حوالين الكود اللي بيقيس.
 *
 * ١١ ديسمبر (كسر القارئ A): النمط ده كان **مكتوب في التعليق بس** ومش منفّذ. العدّاد
 * الساذج («catch فاضي» = أحمر) بيدي ٢٨٠ حالة، أغلبها تنضيف شرعي (`fs.rmSync`) — حارس
 * بيكسر الدنيا كلها ما بيتقراش. فالقاعدة محددة: **الـ`try` جواه تأكيد** والـ`catch` فاضي
 * = فشل بيتبلّع. وبنطابق الأقواس على نص متقنّع (النصوص والتعليقات متشالة) عشان
 * `try { … } finally { try { … } catch {} }` ما تتخلطش.
 */
export function findEmptyCatchAroundCheck(s) {
  const m = maskSource(s), blocks = matchBlocks(m), hits = [];
  const re = /catch\s*(?:\([^)]*\))?\s*\{/g;
  let x;
  while ((x = re.exec(m))) {
    const open = m.indexOf('{', x.index);
    const blk = blocks.find((b) => b[0] === open);
    if (!blk) continue;
    if (m.slice(open + 1, blk[1]).trim() !== '') continue;
    const ti = m.slice(0, open).lastIndexOf('try');
    if (ti < 0) continue;
    const tOpen = m.indexOf('{', ti);
    const tBlk = blocks.find((b) => b[0] === tOpen);
    if (!tBlk) continue;
    // الـ`try` بتاعنا فعلاً: بين قفله وبين الـcatch مفيش حاجة غير `catch`/`finally`
    if (!/^\s*(?:\}\s*)?(?:catch|finally)/.test(m.slice(tBlk[1] + 1, open))) continue;
    if (CHECK.test(s.slice(tOpen + 1, tBlk[1]))) hits.push(s.slice(0, x.index).split('\n').length);
  }
  return hits;
}

/**
 * النمط ٥ — تأكيد جوه فرع ميت.
 *
 * ١١ ديسمبر (كسر القارئ A): زرع حارس فيه `console.log('تخطّي…')` و`assert` جوه `if (false)`،
 * والحراس عدّوه. السبب إن النمط ٤ بيسأل «فيه تأكيد؟» — والتأكيد موجود، بس مستحيل يتنفّذ.
 * القاعدة: شرط حرفي كاذب (`false` · `0` · `''` · `null` · `undefined` · `!true`) جواه تأكيد = أحمر.
 */
export function findDeadBranchCheck(s) {
  const m = maskSource(s), bl = matchBlocks(m), hits = [];
  const re = /(?:if|while)\s*\(\s*(?:false|0|''|""|null|undefined|!true|!\s*1)\s*\)\s*\{/g;
  let x;
  while ((x = re.exec(m))) {
    const open = m.indexOf('{', x.index);
    const b = bl.find((z) => z[0] === open);
    if (!b) continue;
    if (CHECK.test(s.slice(open + 1, b[1]))) hits.push(s.slice(0, x.index).split('\n').length);
  }
  return hits;
}

/**
 * النمط ٦ — رسالة تخطّي في فرع، والفرع ما بيوقفش الشغل (مفيش خروج ولا فشل).
 *
 * ١١ ديسمبر (كسر القارئ A): «رسالة تخطّي بلا process.exit». الحارس اللي بيطبع «تخطّي» ويكمّل
 * بيقول للمستخدم إن حالةً ما اتقاستش، وبعدها بيعلن نجاح — فالمخرَج بيقرا كأنه أخضر. الرسالة
 * لازم تكون في فرع بيسجّل فشل أو بيخرج؛ رسالة سايبة في نص المسار = ادّعاء قياس بلا قياس.
 */
export function findSkipWithoutExit(s) {
  const lines = s.split('\n'), hits = [];
  lines.forEach((ln, i) => {
    if (!/console\.(log|error|warn)\(/.test(ln)) return;
    if (!SKIP_WORDS.test(ln)) return;
    const win = lines.slice(i, i + 9).join('\n');
    if (/process\.exit|throw |assert\.fail|failures\+\+|failed\+\+|process\.exitCode/.test(win)) return;
    const back = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
    if (!/\bif\s*\(|\belse\b/.test(back)) return;
    hits.push(i + 1);
  });
  return hits;
}

/** النمط ٤ — ملف حارس بلا أي تأكيد ولا عدّاد فشل. */
export function findNoCheck(s) {
  // `finalAssert(` حزمة الريبورتات بتخرج ١ لما تفشل (`process.exitCode = ok ? 0 : 1`) —
  // فبقى زي `assert` بالظبط. كانت برّه القاعدة فكانت هتتحسب «بلا تأكيد» غلط.
  const has = /assert|finalAssert\(|failures\.push|failed\s*\+\+|process\.exit\(\s*\w+\s*\?\s*0\s*:\s*1\s*\)|process\.exit\(\s*\w+\s*\?\s*1\s*:\s*0\s*\)|\w+\s*\+=\s*1\b|process\.exit\(\s*\w+\s*>\s*0\s*\?\s*\d+\s*:\s*0\s*\)|process\.exit\(\s*\w+\s*===\s*0\s*\?\s*0\s*:\s*1\s*\)|process\.exit\(1\)|process\.exitCode\s*=/.test(s);
  return has ? [] : ['(الملف كله)'];
}

test('١) مفيش حارس بيخرج بنجاح بعد رسالة تخطّي', () => {
  const bad = [];
  for (const f of testFiles()) for (const ln of findSkipExit(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(ROOT, f)}:${ln}`);
  assert.deepEqual(bad, [], 'حراس بتعدّي بعد تخطّي: ' + bad.join(' · '));
});

test('٢) مفيش حارس بيحوّل الفشل لنجاح في catch', () => {
  const bad = [];
  for (const f of testFiles()) for (const ln of findCatchPass(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(ROOT, f)}:${ln}`);
  assert.deepEqual(bad, [], 'catch بيعدّي نجاح: ' + bad.join(' · '));
});

test('٣) مفيش `catch {}` فاضي حوالين تأكيد', () => {
  const bad = [];
  for (const f of testFiles()) for (const ln of findEmptyCatchAroundCheck(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(ROOT, f)}:${ln}`);
  assert.deepEqual(bad, [], 'تأكيد جوه try وcatch فاضي بيبلّعه: ' + bad.join(' · '));
});

test('٤) مفيش ملف حارس بلا أي تأكيد ولا عدّاد فشل', () => {
  const bad = [];
  // الملفات اللي مش حراس (قياس/مسبار/أدوات) ما بتدخلش الحكم: مالهاش نتيجة تنجح أو تفشل.
  const notAGuard = (rel) => /(^|\/)(helpers|super|reviewer)\//.test(rel) || /^(measure-|probe-|dbg-|build\.)/.test(path.basename(rel)) || /\.measure\./.test(path.basename(rel));
  for (const f of testFiles()) {
    const rel = path.relative(ROOT, f);
    if (notAGuard(rel)) continue;
    if (findNoCheck(fs.readFileSync(f, 'utf8')).length) bad.push(rel);
  }
  assert.deepEqual(bad, [], 'حراس بلا أي تأكيد: ' + bad.join(' · '));
});


/**
 * ١١ ديسمبر (كسر المدقق على `item18`): القاعدة القديمة كانت بتدور على الغلاف بالاسم `test`
 * وحدها. `item18` نادى `test('…', async () => …)` فطلع «١٥ ناجح · ٠ فاشل» وهو مش شايف حاجة —
 * الفحص كان بيمسك شكل واحد بس من الغلاف.
 *
 * القاعدة الجديدة: **أي دالة في الملف بتاخد (اسم، callback) وبتنادي الـcallback بلا `await`**
 * هي غلاف متزامن، واسمها مش لازم يبقى `test`. وأي نداء ليها بـ`async` = تأكيد بيضيع.
 */
function syncWrappers(s) {
  const names = [];
  // شكلين: `function name(a, fn) { … }` و`const name = (a, fn) => { … }` — التاني كان برّه الفحص.
  const re = /(?:function\s+(\w+)\s*\(\s*\w+\s*,\s*(\w+)\s*\)|(?:const|let|var)\s+(\w+)\s*=\s*\(?\s*\w+\s*,\s*(\w+)\s*\)?\s*=>)\s*\{([\s\S]{0,600}?)\n\}/g;
  let m;
  while ((m = re.exec(s))) {
    const name = m[1] || m[3];
    const arg = m[2] || m[4];
    const body = m[5];
    const callsArg = new RegExp('(?<!await\\s)' + arg + '\\(\\s*\\)').test(body) || new RegExp('(?<!await\\s)' + arg + '\\(\\)').test(body);
    const awaits = new RegExp('await\\s+' + arg + '\\(').test(body);
    if (callsArg && !awaits) names.push(name);
  }
  return names;
}

test('٥) مفيش ملف بيمرّر callback async لغلاف متزامن (أي غلاف، مش `test` بس)', () => {
  const bad = [];
  for (const f of testFiles()) {
    const s = fs.readFileSync(f, 'utf8');
    for (const name of syncWrappers(s)) {
      const re = new RegExp('\\b' + name + '\\(\\s*[\'"`][^\'"`]*[\'"`]\\s*,\\s*(async\\b|\\(\\)\\s*=>\\s*new\\s+Promise)');
      if (re.test(s)) bad.push(path.relative(ROOT, f) + ' (' + name + ')');
    }
  }
  assert.deepEqual(bad, [], 'غلاف متزامن + callback async = الفشل بيضيع: ' + bad.join(' · '));
});

/**
 * ٦) اختبار الكواشف نفسها (١١ ديسمبر، كسر القارئ A: «متغطي وهم مش شايفين»).
 *
 * كل كاشف لازم **يولّع على العيّنة الوحشة** و**يسيب العيّنة الكويسة**. والعيّنة الوحشة
 * للنمط ١ مقصود إنها ٣٣ سطر عشان تثبت إن النافذة الـ٦ سطور القديمة كانت هتفوّتها.
 */
test('٦) الكواشف نفسها: بتولّع على العيب وبتسيب السليم', () => {
  const bad1 = "try { ({ JSDOM } = await import('jsdom')); } catch (e) {\n  console.error('✗ jsdom مش مثبّتة');\n  process.exit(0);\n}";
  const bad1long = "if (!ready) {\n  console.error('SKIP: tool not installed');\n" + '  cleanup();\n'.repeat(30) + '  process.exit(0);\n}';
  const good1 = "assert.ok(x);\nconsole.log('النتيجة: نجح (4 فحوص)');\nprocess.exit(0);";
  const good1b = "assert.equal(a, b);\nconsole.log('النتيجة: نجح');";
  assert.deepEqual(findSkipExit(bad1), [3], 'الكاشف ما شافش تخطّي قصير');
  assert.deepEqual(findSkipExit(bad1long), [33], 'الكاشف ما شافش تخطّي بعيد (النافذة القديمة ٦ سطور)');
  assert.deepEqual(findSkipExit(good1), [], 'الكاشف ولّع على خروج نجاح عادي');
  assert.deepEqual(findSkipExit(good1b), [], 'الكاشف ولّع على ملف بلا خروج');

  const bad2 = "try { go(); } catch (e) { passed++; }";
  const good2 = "try { go(); } catch (e) { failures.push(e.message); }";
  assert.deepEqual(findCatchPass(bad2), [1], 'الكاشف ما شافش catch بيعدّي نجاح');
  assert.deepEqual(findCatchPass(good2), [], 'الكاشف ولّع على catch بيسجّل فشل');

  const bad3 = 'try {\n  assert.equal(a, b);\n} catch {}';
  const bad3b = "try {\n  assert.equal(a, b);\n} catch { /* ignore */ }";
  const good3 = 'try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }';
  const good3b = 'try {\n  assert.equal(a, b);\n} finally { try { reader.close(); } catch { /* ignore */ } }';
  assert.deepEqual(findEmptyCatchAroundCheck(bad3), [3], 'الكاشف ما شافش catch فاضي حوالين تأكيد');
  assert.deepEqual(findEmptyCatchAroundCheck(bad3b), [3], 'الكاشف ما شافش catch فاضي بتعليق');
  assert.deepEqual(findEmptyCatchAroundCheck(good3), [], 'الكاشف ولّع على تنضيف شرعي');
  assert.deepEqual(findEmptyCatchAroundCheck(good3b), [], 'الكاشف خلط try وcatch بتاع بلوك تاني');

  assert.deepEqual(findNoCheck("console.log('تم');\nprocess.exit(0);"), ['(الملف كله)'], 'الكاشف ما شافش ملف بلا تأكيد');
  assert.deepEqual(findNoCheck('assert.ok(1);'), [], 'الكاشف ولّع على ملف فيه تأكيد');
  assert.deepEqual(findNoCheck("finalAssert('x', 'y', true);"), [], 'الكاشف ما شافش finalAssert');

  // الشكل اللي القارئ A زرعه: رسالة تخطّي + تأكيد في فرع ميت — الحارس كان بيعدّيه
  const planted = "if (!tool) {\n  console.log('تخطّي: الأداة مش مثبتة');\n}\nif (false) {\n  assert.equal(1, 2);\n}";
  assert.deepEqual(findDeadBranchCheck(planted), [4], 'الكاشف ما شافش تأكيد في فرع ميت');
  assert.deepEqual(findSkipWithoutExit(planted), [2], 'الكاشف ما شافش تخطّي بلا خروج');
  const legit = "if (!tool) {\n  console.log('تخطّي: الأداة مش مثبتة');\n  process.exit(1);\n}\nassert.ok(1);";
  assert.deepEqual(findSkipWithoutExit(legit), [], 'الكاشف ولّع على تخطّي بيخرج بفشل');
  assert.deepEqual(findDeadBranchCheck('if (ready) {\n  assert.ok(1);\n}'), [], 'الكاشف ولّع على فرع حقيقي');
});

test('٨) مفيش تأكيد جوه فرع ميت', () => {
  const bad = [];
  for (const f of testFiles()) for (const ln of findDeadBranchCheck(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(ROOT, f)}:${ln}`);
  assert.deepEqual(bad, [], 'تأكيد مستحيل يتنفّذ: ' + bad.join(' · '));
});

test('٩) مفيش رسالة تخطّي في فرع ما بيوقفش الشغل', () => {
  const bad = [];
  for (const f of testFiles()) for (const ln of findSkipWithoutExit(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(ROOT, f)}:${ln}`);
  assert.deepEqual(bad, [], 'تخطّي بلا فشل ولا خروج: ' + bad.join(' · '));
});

test('٧) ضابط: الحارس بيشوف الملفات فعلاً', () => {
  assert.ok(testFiles().length > 100, 'الحارس مش شايف ملفات التيست');
});

console.log(`ملفات اتعرضت للفحص: ${testFiles().length} (بما فيها المجلدات الفرعية)`);
