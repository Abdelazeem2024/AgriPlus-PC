#!/usr/bin/env node
/**
 * يربط المثبّت بالكوميت اللي عدّى البوابة.
 * بيقرا `electron/build-id.json` (اللي بيتولد وقت البناء ويُحقن في الباندل) ويتأكد إن الكوميت
 * اللي جواه = الكوميت اللي البوابة اشتغلت عليه. لولا كده ممكن بوابة خضرا على كوميت ومثبّت
 * متولّد من بايتات كوميت تاني.
 *
 * الاستخدام: node scripts/assert-build-commit.mjs [--commit <sha>] [--file <path>]
 *   --commit افتراضياً $GITHUB_SHA (على GitHub Actions) وإلا HEAD من git.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};
const file = arg('--file') || path.join(ROOT, 'electron', 'build-id.json');

let expected = arg('--commit') || process.env.GITHUB_SHA || '';
if (!expected) {
  try { expected = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { expected = ''; }
}
if (!expected) {
  console.error('✖ مفيش كوميت للمقارنة (لا --commit ولا GITHUB_SHA ولا git).');
  process.exit(2);
}
let id;
try { id = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
  console.error('✖ مش قادر أقرا ' + file + ': ' + e.message);
  process.exit(2);
}
const built = String(id.commit || '');
if (built !== expected) {
  console.error('✖ الختم اتبنى من كوميت مختلف عن اللي عدّى البوابة.');
  console.error('  الختم: ' + (built || '(فاضي)'));
  console.error('  المتوقع: ' + expected);
  process.exit(1);
}
console.log('✔ الختم مربوط بالكوميت: ' + built + ' · buildId: ' + (id.buildId || ''));
process.exit(0);
