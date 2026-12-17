#!/usr/bin/env node
/**
 * تحقق مستقل من الدمج اليدوي — يشتغل على شجرة 1.7.37 الفعلية.
 *
 * الاستخدام:
 *   node verify-merge.mjs /path/to/extracted-1.7.37
 *
 * اللي بيعمله: لكل هَنك في باتش ١١ و١٢ و١٤ و١٦، بياخد **السطور المضافة** (^+) ويشوفها
 * موجودة حرفياً في الملف الهدف ولا لأ — يعني الشرط/الحاجز اللي أنا كتبته عايش ولا اتغيّر.
 * وبعدها بيطبع ملخص: هَنك موجود · هَنك ناقص (بأول سطر منه) · هَنك اتغيّر معناه.
 *
 * ما بيعدّلش أي ملف. قراءة فقط.
 */
import fs from 'node:fs';
import path from 'node:path';

const tree = process.argv[2];
if (!tree) { console.error('الاستخدام: node verify-merge.mjs /path/to/tree'); process.exit(2); }
const PATCHES = [
  'agri-plus-audit-patch-11.diff',
  'agri-plus-audit-patch-12.diff',
  'agri-plus-audit-patch-14-credit.diff',
  'agri-plus-audit-patch-16-paid-atomic.diff'
];
const dir = path.dirname(new URL(import.meta.url).pathname);

function hunksOf(diffText) {
  const out = [];
  let file = null, cur = null;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ b/')) { file = line.slice(6).trim(); continue; }
    if (line.startsWith('@@')) { cur = { file, header: line, added: [], removed: [] }; out.push(cur); continue; }
    if (!cur) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) cur.added.push(line.slice(1));
    else if (line.startsWith('-') && !line.startsWith('---')) cur.removed.push(line.slice(1));
  }
  return out;
}

const norm = (s) => s.replace(/\s+/g, ' ').trim();

// باتش ١٦ بيلغي سطور من باتش ١١ بالتصميم (التحصيل بقى في نفس الحفظة) — فمش «سطور ضايعة في الدمج».
const superseded = new Set();
{
  const p16 = path.join(dir, 'agri-plus-audit-patch-16-paid-atomic.diff');
  if (fs.existsSync(p16)) for (const h of hunksOf(fs.readFileSync(p16, 'utf8'))) for (const r of h.removed) if (norm(r)) superseded.add(norm(r));
}
let total = 0, present = 0;
const missing = [];

for (const name of PATCHES) {
  const p = path.join(dir, name);
  if (!fs.existsSync(p)) { console.log(`(مش لاقي ${name} جانب السكربت)`); continue; }
  const hunks = hunksOf(fs.readFileSync(p, 'utf8'));
  for (const h of hunks) {
    if (!h.file || h.added.length === 0) continue;
    const target = path.join(tree, h.file);
    if (!fs.existsSync(target)) { missing.push({ name, file: h.file, why: 'الملف نفسه مش موجود', first: norm(h.added[0]) }); total++; continue; }
    const body = norm(fs.readFileSync(target, 'utf8'));
    const absent = h.added.filter((l) => norm(l) && !superseded.has(norm(l)) && !body.includes(norm(l)));
    total++;
    if (absent.length === 0) present++;
    else missing.push({ name, file: h.file, header: h.header, first: norm(absent[0]).slice(0, 110), count: absent.length });
  }
}

console.log(`\nهَنكات مفحوصة: ${total} · موجودة بنصها: ${present} · فيها سطور ناقصة: ${missing.length}`);
for (const m of missing) {
  console.log(`\n✗ ${m.name} — ${m.file}${m.header ? ' ' + m.header : ''}`);
  console.log(`  السطر الغايب: ${m.first}${m.count ? `  (+${m.count - 1} سطر تاني)` : ''}${m.why ? '  — ' + m.why : ''}`);
}
if (missing.length === 0) console.log('\nكل سطور باتشات ١١/١٢/١٤/١٦ موجودة حرفياً في الشجرة — الشرط والحاجز زي ما كتبتهم.');
process.exit(missing.length === 0 ? 0 : 1);
