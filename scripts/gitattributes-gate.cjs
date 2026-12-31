'use strict';
// عالٍ ١٢: .gitattributes جزء من الشحنة لا ملف اختياري. مصدر واحد للقواعد
// القانونية، وبوابة الحزم ترفض غيابه أو اختلافه بالاسم قبل أي زيب/مثبّت.
const fs = require('node:fs');
const path = require('node:path');
const CANONICAL_GITATTRIBUTES = '# 1.7.53 (CRLF class): source and guards are LF on every checkout — ubuntu gate\n# and windows build must see identical bytes, or exact-anchor guards fail en\n# masse and the build stamp diverges between gate-proven and shipped trees.\n* text=auto eol=lf\n*.cmd text eol=crlf\n*.bat text eol=crlf\n*.ps1 text eol=crlf\n*.png binary\n*.PNG binary\n*.ico binary\n*.ttf binary\n*.dll binary\n*.exe binary\n*.agpbackup binary\n';
function gitattributesProblem(rootDir) {
  const file = path.join(rootDir, '.gitattributes');
  if (!fs.existsSync(file)) return '.gitattributes غائب من الشجرة/الحزمة — ارفعه عند مسار .gitattributes نفسه (ملف مخفي)';
  const actual = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (actual !== CANONICAL_GITATTRIBUTES) return '.gitattributes مختلف عن قواعد LF القانونية';
  return '';
}
function assertGitattributes(rootDir) {
  const problem = gitattributesProblem(rootDir);
  if (problem) throw new Error(problem);
  return true;
}
module.exports = { CANONICAL_GITATTRIBUTES, gitattributesProblem, assertGitattributes };
