#!/usr/bin/env node
/**
 * تسجيل فحوص الحراس اللي ما بتعدّيش على `assert` في عدّاد البوابة.
 *
 * المشكلة (مقاسة في بوابة verify:guards): حراس كتير عندها دالة فحص خاصة
 * (`eq`/`check` بتزوّد `pass`/`fail`، أو شكل `if (غلط) fail.push(...)`) —
 * الفحوص بتتنفّذ فعلاً بس العدّاد ما بيشوفهاش، فالحارس يطلع «بلا تنفيذ»
 * أو بعدّاد ١ (من `assert.equal(fail, 0)` الأخير) مهما كان عدد فحوصه.
 *
 * التحويل (AST، مش regex على النص):
 *   ١) دالة `eq`/`check` بلا `assert` جواها: تسجيل واحد في أولها
 *      `globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1)` — بصافي صادق:
 *      النجاح والفشل الاتنين بيتسجّلوا، والفشل المبلوع يفضل أحمر.
 *   ٢) دالة فيها تسجيل قديم للنجاح بس (`__agriCheck?.(1)`): بيتنقل لأولها
 *      بالشكل الكامل، عشان الفشل يتسجّل كمان.
 *   ٣) شكل `fail.push`/`failures.push` برّه دالة فحص: الشرط بيتحسب مرة واحدة
 *      في متغير مؤقت، ويتسجّل (ناجح لو الشرط غلط، فاشل لو صح)، وبعدين نفس
 *      الـ`if` بنفس جسمه. النداء غير المشروط (في `catch` مثلاً) بيتسجّل فشل.
 *   ٤) `x ? pass++ : fail++` و`if (x) pass++; else fail++;` برّه دالة فحص.
 *
 * ما بيتلمسش: دالة فحص بتستعمل `assert` (العدّاد شايفها أصلاً — تسجيلها
 * تاني يبقى عدّ مزدوج)، ولا غلاف callback (`test(name, fn)`) لأن التأكيدات
 * جوّه الـcallback متعدّة، ولا ملفات `helpers`/`super`/`reviewer` ولا
 * ملفات القياس (`measure-`/`probe-`/`.measure.`) — دي مش حراس.
 *
 * برّه البوابة `__agriCheck` مش موجودة، فالتسجيل no-op والسلوك ما بيتغيّرش.
 * التشغيل: node scripts/register-guard-checks.mjs [--dry-run]
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry-run');

const notAGuard = (rel) =>
  /(^|\/)(helpers|super|reviewer)\//.test(rel) ||
  /^(measure-|probe-|dbg-|build\.)/.test(path.basename(rel)) ||
  /\.measure\./.test(path.basename(rel));

function testFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { testFiles(full, out); continue; }
    if (!/\.(mjs|cjs)$/.test(e.name)) continue;
    if (e.name.startsWith('_') || e.name.startsWith('.')) continue;
    const rel = path.relative(ROOT, full).split(path.sep).join('/');
    if (notAGuard(rel)) continue;
    out.push(full);
  }
  return out;
}

const REG = (cond) => `globalThis.__agriCheck?.(${cond} ? 1 : 0, ${cond} ? 0 : 1); `;

/** كل العقد في الشجرة مع الأب. */
function* walk(node, parent = null) {
  yield [node, parent];
  for (const child of node.getChildren()) yield* walk(child, node);
}
const isFn = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);
const fnName = (n, parent) => {
  if (ts.isFunctionDeclaration(n) && n.name) return n.name.text;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  return '';
};
const bodyText = (src, n) => src.slice(n.body ? n.body.getStart() : n.getStart(), n.end);

/** دالة فحص eq/check: بترجع {node, condVar, kind} أو null لو مش قابلة/مش محتاجة. */
function checkHelper(src, node, parent) {
  const name = fnName(node, parent);
  if (name !== 'eq' && name !== 'check') return null;
  if (!node.body || !ts.isBlock(node.body)) return null;
  const text = bodyText(src, node);
  if (!/pass\+\+|fail\+\+|fails\s*\+=|passed\+\+|failed\+\+|failures\.push|fail\.push/.test(text)) return null;
  // العدّاد شايفها أصلاً (assert أو تسجيل كامل) — بترجع بلا تعديلات بس بتفضل
  // «دالة فحص» عشان مواقع fail.push جواها ما تتسجّلش تاني (عدّ مزدوج).
  if (/\bassert\s*\./.test(text)) return { node, edits: [] };
  const params = node.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : ''));
  // غلاف callback: الباراميتر التاني دالة بتتنادى — التأكيدات جواها متعدّة.
  if (params[1] && new RegExp(`\\b${params[1]}\\s*\\(`).test(text)) return { node, edits: [] };
  let condVar = null;
  let insertAt = null;
  const first = node.body.statements[0];
  // شكل eq: أول جملة `const ok = ...` — التسجيل بعدها على طول.
  if (first && ts.isVariableStatement(first)) {
    const decl = first.declarationList.declarations[0];
    if (decl && ts.isIdentifier(decl.name) && decl.initializer) {
      condVar = decl.name.text;
      insertAt = first.end;
    }
  }
  if (!condVar && ['cond', 'condition', 'ok'].includes(params[1])) {
    condVar = params[1];
    insertAt = node.body.getStart() + 1; // بعد `{`
  }
  if (!condVar) return { unhandled: name };
  const alreadyFull = text.includes('__agriCheck?.(' + condVar + ' ? 1 : 0');
  if (alreadyFull) return { node, edits: [] };
  const edits = [{ at: insertAt, insert: (insertAt === first?.end ? ' ' : ' ') + REG(condVar) }];
  // تسجيل قديم للنجاح بس جوّه الدالة: يتشال عشان ما يبقاش عدّ مزدوج للنجاح.
  const old = /globalThis\.__agriCheck\?\.\(1\);?\s*/g;
  let m;
  const bodyStart = node.body.getStart();
  while ((m = old.exec(text))) {
    edits.push({ at: bodyStart + m.index, remove: m[0].length, insert: '' });
  }
  return { node, edits };
}

function transformFile(file) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true,
    file.endsWith('.cjs') ? ts.ScriptKind.JS : ts.ScriptKind.JS);
  const edits = [];
  const helperNodes = new Set();
  const unhandled = [];

  for (const [node, parent] of walk(sf)) {
    if (!isFn(node)) continue;
    const h = checkHelper(src, node, parent);
    if (!h) continue;
    if (h.unhandled) { unhandled.push(h.unhandled); continue; }
    helperNodes.add(h.node);
    edits.push(...h.edits);
  }
  const insideHelper = (node) => {
    let p = node;
    while (p) { if (helperNodes.has(p)) return true; p = p.parent; }
    return false;
  };
  // الأباء مش متسجلين في عقد TS من غير setParentNodes — بنبني خريطة.
  const parents = new Map();
  for (const [node, parent] of walk(sf)) if (parent) parents.set(node, parent);
  const insideHelper2 = (node) => {
    let p = node;
    while (p) { if (helperNodes.has(p)) return true; p = parents.get(p); }
    return false;
  };
  void insideHelper;

  const isFailPush = (node) =>
    ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'push' && ts.isIdentifier(node.expression.expression) &&
    ['fail', 'failures', 'fails'].includes(node.expression.expression.text);

  // ٣) مواقع fail.push برّه دالة فحص.
  const handledIfs = new Set();
  for (const [node] of walk(sf)) {
    if (!isFailPush(node) || insideHelper2(node)) continue;
    // أقرب if حاكم: الـpush في فرع then بتاعه (مباشرة أو في بلوك).
    let cur = node;
    let govIf = null;
    let inElse = false;
    while (parents.get(cur)) {
      const p = parents.get(cur);
      if (ts.isIfStatement(p)) {
        if (p.thenStatement === cur || (ts.isBlock(p.thenStatement) && p.thenStatement.statements.includes(cur))) { govIf = p; inElse = false; break; }
        if (p.elseStatement === cur || (ts.isBlock(p.elseStatement) && p.elseStatement.statements.includes(cur))) { govIf = p; inElse = true; break; }
        break; // push أعمق من فرع مباشر — ما نلمسوش
      }
      if (ts.isBlock(p) || ts.isExpressionStatement(p)) { cur = p; continue; }
      break;
    }
    if (govIf && ts.isIdentifier(govIf.expression) && govIf.expression.text === '__agriCond') continue; // متسجّل قبل كده
    if (govIf && !handledIfs.has(govIf)) {
      handledIfs.add(govIf);
      const condText = src.slice(govIf.expression.getStart(), govIf.expression.end);
      const condVar = '__agriCond';
      const reg = inElse
        ? `globalThis.__agriCheck?.(${condVar} ? 1 : 0, ${condVar} ? 0 : 1);`
        : `globalThis.__agriCheck?.(${condVar} ? 0 : 1, ${condVar} ? 1 : 0);`;
      // ثلاث تعديلات صغيرة (فتح بلوك + استبدال الشرط + قفل) بدل استبدال الـif كله —
      // عشان if متداخلة جواها fail.push تانية تتسجّل هي كمان من غير تداخل تعديلات.
      edits.push({ at: govIf.getStart(), insert: `{ const ${condVar} = (${condText}); ${reg} ` });
      edits.push({ at: govIf.expression.getStart(), remove: govIf.expression.end - govIf.expression.getStart(), insert: condVar });
      edits.push({ at: govIf.end, insert: ' }' });
    } else if (!govIf) {
      // نداء غير مشروط (catch/رفض صريح): فشل متسجّل قبل الجملة.
      let stmt = node;
      while (parents.get(stmt) && !ts.isExpressionStatement(stmt)) stmt = parents.get(stmt);
      if (ts.isExpressionStatement(stmt)) {
        const before = src.slice(Math.max(0, stmt.getStart() - 60), stmt.getStart());
        if (!before.includes('__agriCheck?.(0, 1)')) {
          edits.push({ at: stmt.getStart(), insert: 'globalThis.__agriCheck?.(0, 1); ' });
        }
      }
    }
  }

  // ٤) x ? pass++ : fail++  /  if (x) pass++; else fail++;  برّه دالة فحص.
  for (const [node] of walk(sf)) {
    if (insideHelper2(node)) continue;
    if (ts.isExpressionStatement(node) && ts.isConditionalExpression(node.expression)) {
      const c = node.expression;
      const t = src.slice(c.getStart(), c.end);
      if (/^\w+\s*\?\s*pass\+\+\s*:\s*fail\+\+$/.test(t.trim())) {
        const cond = src.slice(c.condition.getStart(), c.condition.end);
        const before = src.slice(Math.max(0, node.getStart() - 80), node.getStart());
        if (!before.includes('__agriCheck')) edits.push({ at: node.getStart(), insert: REG(cond) });
      }
    }
    if (ts.isIfStatement(node) && node.elseStatement) {
      const thenT = src.slice(node.thenStatement.getStart(), node.thenStatement.end).trim();
      const elseT = src.slice(node.elseStatement.getStart(), node.elseStatement.end).trim();
      if (/^pass\+\+;?$/.test(thenT) && /^fail\+\+;?$/.test(elseT) && ts.isIdentifier(node.expression)) {
        const before = src.slice(Math.max(0, node.getStart() - 80), node.getStart());
        if (!before.includes('__agriCheck')) edits.push({ at: node.getStart(), insert: REG(node.expression.text) });
      }
    }
  }

  if (!edits.length) return { changed: false, unhandled };
  // تطبيق من الآخر للأول عشان الإزاحات ما تتحركش؛ تداخل = خطأ صريح.
  edits.sort((a, b) => (b.at - a.at) || ((b.remove || 0) - (a.remove || 0)));
  let out = src;
  let lastStart = Infinity;
  for (const e of edits) {
    const end = e.at + (e.remove || 0);
    if (end > lastStart) throw new Error('تداخل تعديلات في ' + file);
    out = out.slice(0, e.at) + (e.insert || '') + out.slice(end);
    lastStart = e.at;
  }
  // التحقق إن الناتج بيتحلّل قبل ما يتكتب.
  const check = ts.createSourceFile(file, out, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (check.parseDiagnostics && check.parseDiagnostics.length) {
    throw new Error('الناتج مش بيتحلّل: ' + file + ' ' + check.parseDiagnostics[0].messageText.messageText);
  }
  if (!DRY) fs.writeFileSync(file, out, 'utf8');
  return { changed: true, edits: edits.length, unhandled };
}

let changed = 0, totalEdits = 0;
const unhandledAll = [];
for (const file of testFiles(path.join(ROOT, 'tests')).sort()) {
  const r = transformFile(file);
  if (r.changed) { changed++; totalEdits += r.edits; console.log((DRY ? '[dry] ' : '') + path.relative(ROOT, file) + ' — ' + r.edits + ' تعديل'); }
  for (const u of r.unhandled || []) unhandledAll.push(path.relative(ROOT, file) + ':' + u);
}
console.log(`\nملفات اتغيّرت: ${changed} · تعديلات: ${totalEdits}${unhandledAll.length ? ' · دوال فحص مش معالجة: ' + unhandledAll.join(', ') : ''}`);
