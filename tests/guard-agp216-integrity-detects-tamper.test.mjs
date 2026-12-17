/**
 * AGP-216 — البصمة تُفحص قبل التشغيل: ملف معدّل = فشل صريح
 * =====================================================
 * مقاس ١٧ ديسمبر على `electron/integrity.cjs`: البيان الحقيقي بيعدّي، وبيان ببصمة ملف مغيّرة
 * بيتمسك كـmismatch — يعني تعديل ملف مراقب ما بيمشيش بصمت.
 *
 * التشغيل: node tests/guard-agp216-integrity-detects-tamper.test.mjs
 */
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const integrity = require(path.join(ROOT, 'electron/integrity.cjs'));
let fails = 0;
const check = (label, cond, detail = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1);  if (cond) console.log('  ✓ ' + label); else { fails += 1; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); } };

const manifestPath = path.join(ROOT, 'electron/integrity-manifest.json');
console.log('\n١) البيان الحقيقي بيعدّي');
const ok = integrity.checkIntegrity({ manifestPath, packaged: false });
const okState = ok && (ok.ok === true || ok.status === 'ok' || (Array.isArray(ok.mismatches) && ok.mismatches.length === 0));
console.log('   ' + JSON.stringify(ok).slice(0, 180));
check('الملفات مطابقة للبيان', okState, JSON.stringify(ok).slice(0, 160));

console.log('\n٢) بيان ببصمة مغيّرة بيتمسك');
const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const entries = raw.files || raw.entries || raw;
const firstKey = Object.keys(entries)[0];
const tampered = JSON.parse(JSON.stringify(raw));
const tEntries = tampered.files || tampered.entries || tampered;
tEntries[firstKey] = '0'.repeat(64);
const tmp = path.join(os.tmpdir(), `manifest-tampered-${process.pid}.json`);
fs.writeFileSync(tmp, JSON.stringify(tampered));
const bad = integrity.checkIntegrity({ manifestPath: tmp, packaged: false });
const badDetected = bad && (bad.ok === false || bad.status === 'mismatch' || (Array.isArray(bad.mismatches) && bad.mismatches.length > 0));
console.log('   ' + JSON.stringify(bad).slice(0, 220));
check('التعديل اتكشف (مش عدّى صامت)', badDetected, JSON.stringify(bad).slice(0, 180));
check('والملف المعدّل مسمّى في النتيجة', JSON.stringify(bad).includes(String(firstKey).split('/').pop().slice(0, 8)), JSON.stringify(bad).slice(0, 200));
fs.unlinkSync(tmp);

console.log(`\nالنتيجة: ${fails === 0 ? 'كل الفحوص نجحت · ٠ فاشل' : 'فيه ' + fails + ' فاشل'}`);
process.exit(fails ? 1 : 0);
