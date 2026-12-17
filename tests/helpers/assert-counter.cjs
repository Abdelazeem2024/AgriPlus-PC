/**
 * عدّاد تنفيذ: بيلفّ `assert` (و`assert/strict`) ويسجّل **اللي اتنفّذ فعلاً** — نجاح وفشل.
 *
 * ١١ ديسمبر (كسر القارئ A، ثلاث مرات): حراس ما بتنفّذش وبتعدّي أخضر —
 * `if (false) { assert… }` · `if (globalThis.__NEVER_SET__) { assert… }` · `function neverCalled() { assert… }`.
 * الحكم الوحيد اللي ما بيتلفّش حواليه هو **عدد التأكيدات اللي اتنفّذت**.
 *
 * قنوات التسجيل (بعد كسر القارئ A على 1.7.19):
 *   - العدّاد بيتكتب في **ملف** مساره في `AGRI_ASSERTS_FILE`، مش على stdout. الحارس نفسه
 *     ما بيملكش القناة، فما ينفعش يطبع `AGRI_ASSERTS=9` بإيده ويعدّي.
 *   - **الفشل بيتسجّل كمان**: التأكيد اللي بيرمي بيتحسب `failed`، فلو البرنامج خرج بـ0
 *     وفيه تأكيد رمى، البوابة بتعلّمه أحمر (فشل اتبلع في `try/catch`).
 *   - `globalThis.__agriCheck(ok = 1, failed = 0)` — طريق مسجّل لحارس شريف ما بيستعملش
 *     `assert` (عنده دالة فحص `eq`/`check` أو شكل `fail.push`). بيسجّل النجاح **والفشل**
 *     بصافي صادق: فحص فاشل اتبلع وخرج الملف بـ0 يفضل أحمر. ما بيعفيش من التنفيذ:
 *     لازم يتنادى فعلًا. النداء القديم `__agriCheck(n)` لسه شغال (n نجاح، صفر فشل).
 *
 * **الحد البنيوي (مكتوب مش مخفي):** العدّاد بيقيس إن فيه تأكيدًا اتنفّذ، **مش** إن التأكيد
 * بيثبت الادّعاء. `assert.ok(true)` سطر واحد بيشتري أخضر للأبد. البوابة تمنع «حارس ما بينفّذش»،
 * وما بتمنعش «حارس بينفّذ ولا يثبت» — ده شغل مراجعة الحارس نفسه.
 */
'use strict';
const fs = require('fs');

const state = { ok: 0, failed: 0 };
const outFile = process.env.AGRI_ASSERTS_FILE || '';

const wrap = (obj) => {
  for (const key of Object.keys(obj)) {
    if (key === 'strict') continue; // لفّ الكائن نفسه بيكسر الملف (assert.equal is not a function)
    const value = obj[key];
    if (typeof value !== 'function' || value.__agriCounted) continue;
    const wrapped = function counted(...args) {
      try {
        // Node20/Electron: assert.match الأصلية بتفشل لو اتنادت من غلاف — بنحكم بنفس المعنى هنا.
        if (key === 'match' || key === 'doesNotMatch') {
          const [str, re, msg] = args;
          const hit = re instanceof RegExp ? re.test(String(str)) : false;
          if ((key === 'match') !== hit) {
            const e = new Error(msg || ('assert.' + key + ' failed'));
            e.code = 'ERR_ASSERTION'; e.actual = str; e.expected = re; e.operator = key;
            throw e;
          }
          state.ok += 1;
          if (++sinceFlush >= 50) flush();
          return undefined;
        }
        const r = value.apply(obj, args);
        state.ok += 1;
        // ١٢ ديسمبر: الفلش كان على `exit` بس، فحارس بيعدّي مئات التأكيدات وبعدين يتقتل
        // (مهلة/ذاكرة) كان بيتقرا «ما نفّذش ولا تأكيد» — رسالة كاذبة في البوابة نفسها.
        // بقى بيكتب كل ٥٠ تأكيد، فالعدّ بيفضل موجود لو العملية ماتت فجأة.
        if (++sinceFlush >= 50) flush();
        return r;
      } catch (e) {
        state.failed += 1;
        flush();
        throw e;
      }
    };
    wrapped.__agriCounted = true;
    try { obj[key] = wrapped; } catch { /* خاصية مقفولة: نسيبها زي ما هي */ }
  }
};

for (const name of ['assert', 'assert/strict']) {
  try { wrap(require(name)); } catch { /* ignore */ }
}
try { wrap(require('assert').strict); } catch { /* ignore */ }

globalThis.__agriCheck = (ok = 1, failed = 0) => {
  const o = Number(ok) || 0;
  const f = Number(failed) || 0;
  if (o > 0) state.ok += o;
  if (f > 0) { state.failed += f; flush(); return; }
  if (o > 0 && ++sinceFlush >= 50) flush();
};

// ١٢ ديسمبر: الحارس اللي بيولّد عملية ابن (استعادة ثقيلة في عملية منفصلة) كان بيطلع
// «بلا تنفيذ» — الأب والأبن بيكتبوا نفس الملف، والأب بيخرج آخر واحد بصفر فيغطّي على عدّ الأبن.
// العدّاد بقى **تراكمي**: كل عملية تضيف عدّها على اللي مكتوب. الملف نفسه لسه لكل تشغيل
// (اسمه فيه pid عشوائي)، فمفيش تراكم بين حراس مختلفين.
// ١٢ ديسمبر (قارئ A): كان بيكتب `prev.ok + state.ok` وما بيصفّرش `state`، فكل كتابة كانت
// بتضيف العدّ كله من الأول ⇒ ملف فيه ١٠٠ تأكيد سجّل ٢٥٠. كل كتابة بقت **دلتا** بتتصفّر بعدها،
// والأب بيجمع السطور.
//
// والقناة بقت **وصف ملف مفتوح من الأب** (`AGRI_ASSERTS_FD`، stdio الرابع) بدل مسار في البيئة:
// الحارس ما بقاش شايف مسار ملف العدّاد، فما يقدرش يكتب فيه بنفسه (كان بيقدر: `AGRI_ASSERTS_FILE`).
const outFd = Number(process.env.AGRI_ASSERTS_FD);
let sinceFlush = 0;
const flush = () => {
  sinceFlush = 0;
  const delta = { ok: state.ok, failed: state.failed };
  if (delta.ok === 0 && delta.failed === 0) return;
  state.ok = 0;
  state.failed = 0;
  const line = JSON.stringify(delta) + '\n';
  if (Number.isInteger(outFd) && outFd > 2) {
    try { fs.writeSync(outFd, line); return; } catch { /* القناة اتقفلت: بنقع على الملف لو موجود */ }
  }
  if (!outFile) return;
  try { fs.appendFileSync(outFile, line, 'utf8'); } catch { /* ignore */ }
};
process.on('exit', flush);
