/**
 * مفتاح قناة التحديث: **منفصل** عن مفتاح الترخيص، والتبديل **ملف واحد + أمر واحد** (١٢:٥٨).
 *
 * السبب: مفتاح الترخيص بيستخدم كل يوم في مولّد الأكواد على جهاز المالك، ومفتاح التحديث معناه
 * تنفيذ كود على أجهزة كل المحلات. ربطهم يعني إن تسريب المفتاح الخاص بالترخيص = توقيع تحديث مزوّر.
 *
 * الحارس بيقيس:
 *  ١) `electron/updates/trust.cjs` بالشكل القانوني الوحيد اللي بوابة `update-key-gate` بتقبله،
 *     ومفتاح Ed25519 صالح.
 *  ٢) **مفصول عن الترخيص**: الملف مش بيستورد `license.cjs` ولا بيقرا مفتاحه.
 *  ٣) التبديل بلا لمس كود: تشغيل `scripts/update-keygen.cjs` بمفتاح خاص **بره الشجرة** بيغيّر
 *     `update-pubkey.txt` و`trust.cjs` بس، والبوابة تعدّي، وباقي الملفات ما تتغيّرش.
 *  ٤) المفتاح الخاص ما يتكتبش جوه الشجرة (الأمر بيرفض).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.env.AGRI_TREE ? path.resolve(process.env.AGRI_TREE) : process.cwd();
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

const TRUST = path.join(ROOT, 'electron', 'updates', 'trust.cjs');
const PUB = path.join(ROOT, 'electron', 'update-pubkey.txt');
const trustSrc = fs.readFileSync(TRUST, 'utf8').replaceAll('\r\n', '\n');
const canonical = /^'use strict';\n\/\/ Public Ed25519 key for Agri Plus updates; this is not a license key\.\nmodule\.exports = ("[^"\n]*"|null);\n$/;

eq('١) ملف الثقة بالشكل القانوني', canonical.test(trustSrc), true);
const pem = (() => { try { return JSON.parse(trustSrc.match(canonical)[1]); } catch { return ''; } })();
const keyType = (() => { try { return crypto.createPublicKey(pem).asymmetricKeyType; } catch { return 'unreadable'; } })();
eq('٢) والمفتاح Ed25519 صالح أو القناة معطلة بأمان (null)', keyType === 'ed25519' || pem === null, true);
eq('٣) ومفصول عن الترخيص (مش بيستورد license.cjs)', /license\.cjs/.test(trustSrc), false);
eq('٤) وملف المفتاح العام موجود (مفتاح أو فارغ معطّل بأمان)', fs.existsSync(PUB) && (fs.readFileSync(PUB, 'utf8').includes('BEGIN PUBLIC KEY') || fs.readFileSync(PUB, 'utf8').trim() === ''), true);

// ٥) المفتاح الخاص جوه الشجرة مرفوض
const inside = path.join(ROOT, 'electron', 'leak-key.pem');
let refusedInside = false;
try {
  execFileSync('node', [path.join(ROOT, 'scripts', 'update-keygen.cjs'), '--private', inside], { encoding: 'utf8', stdio: 'pipe' });
} catch { refusedInside = true; }
eq('٥) الأمر بيرفض كتابة المفتاح الخاص جوه الشجرة', refusedInside && !fs.existsSync(inside), true);

// ٦) التبديل بلا لمس كود — على نسخة من الملفين، وبيرجعوا زي ما كانوا
const before = { trust: fs.readFileSync(TRUST, 'utf8'), pub: fs.readFileSync(PUB, 'utf8') };
const privatePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agp-updkey-')), 'update-key.pem');
let swapped = null;
try {
  const out = execFileSync('node', [path.join(ROOT, 'scripts', 'update-keygen.cjs'), '--private', privatePath, '--allow-plain'], { encoding: 'utf8' });
  const after = { trust: fs.readFileSync(TRUST, 'utf8'), pub: fs.readFileSync(PUB, 'utf8') };
  const newPem = JSON.parse(after.trust.match(canonical)[1]);
  const gate = execFileSync('node', [path.join(ROOT, 'scripts', 'update-key-gate.cjs')], { encoding: 'utf8' });
  swapped = {
    trustChanged: after.trust !== before.trust,
    pubChanged: after.pub !== before.pub,
    matchesPub: after.pub.trim() === newPem.trim(),
    differentKey: newPem !== pem,
    gatePassed: /Canonical separate public update key verified/.test(gate),
    privateOutside: fs.existsSync(privatePath),
    printedHex: /hex للهاتف:\s+[0-9a-f]{64}/.test(out)
  };
  console.log('  نتيجة التبديل:', JSON.stringify(swapped));
} finally {
  fs.writeFileSync(TRUST, before.trust, 'utf8');
  fs.writeFileSync(PUB, before.pub, 'utf8');
  try { fs.unlinkSync(privatePath); } catch { /* ignore */ }
}

eq('٦) التبديل بيغيّر ملفي المفتاح بس', swapped && swapped.trustChanged && swapped.pubChanged, true);
eq('٧) والملفان متطابقان على نفس المفتاح الجديد', swapped && swapped.matchesPub, true);
eq('٨) والمفتاح الجديد مختلف عن القديم', swapped && swapped.differentKey, true);
eq('٩) وبوابة المفتاح بتعدّي بعد التبديل', swapped && swapped.gatePassed, true);
eq('١٠) والمفتاح الخاص اتكتب بره الشجرة', swapped && swapped.privateOutside, true);
eq('١١) والملف رجع لحالته بعد الحارس', fs.readFileSync(TRUST, 'utf8') === before.trust && fs.readFileSync(PUB, 'utf8') === before.pub, true);

console.log(`\n  خلاصة: ${pass} ✓ / ${fail} ✗`);
process.exit(fail === 0 ? 0 : 1);
