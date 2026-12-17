/**
 * زرار «حط المفتاح العام في نسخة الهاتف» — قياس الجزء القابل للقياس على لينكس.
 *
 * المقاس: أمر `pubkey-hex` اللي الزرار بينادي عليه فعلياً (نفس الملف ونفس الوسائط):
 *   • بيكتب public/update-pubkey.txt بـ٦٤ حرف hex صغير + سطر واحد، ومطابق للمفتاح العام الحقيقي.
 *   • بيرفض مجلد مفيهوش public، ومجلد مفيهوش package.json، ومفتاح مختلف موجود بالفعل.
 *   • ما بيلمسش أي ملف تاني في الشجرة، والمفتاح الخاص ما بيتغيّرش ولا بيتكتب في أي مكان جديد.
 *
 * غير مقيس هنا (بيتقال في التقرير): الضغط على الزرار نفسه في واجهة PowerShell على ويندوز —
 * مفيش powershell.exe في بيئة لينكس دي.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const CLI = path.join(ROOT, 'scripts', 'update-release.cjs');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-pubkey-'));
const keyDir = path.join(work, 'keys');
fs.mkdirSync(keyDir, { recursive: true });
const privatePem = path.join(keyDir, 'update-private.pem');
const publicPem = path.join(keyDir, 'update-public.pem');

let passed = 0, failed = 0;
const check = (name, cond, detail) => { try { assert.ok(cond, detail || name); console.log('  ✓', name); passed++; } catch (e) { console.log('  ✗', name, '—', e.message); failed++; } };

const run = (args) => {
  try {
    // قرار المالك (١٥ ديسمبر): تصدير المفتاح الخاص ممنوع بلا تشفير، فالأداة بترفض من غير
    // `AGRI_UPDATE_KEY_PASSPHRASE` (١٢ حرف على الأقل). الحارس بيمرّر عبارة اختبار عشان يقيس
    // بقية السلوك — مش عشان يتخطى الشرط.
    const out = execFileSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, AGRI_UPDATE_KEY_PASSPHRASE: 'test-passphrase-123456' }
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status || 1, out: String(e.stdout || '') + String(e.stderr || '') };
  }
};

// مفتاح حقيقي (نفس مسار الأداة: keygen بيكتب الاتنين، والخاص بره مجلد المشروع)
const keygen = run(['keygen', privatePem, publicPem]);
check('توليد المفتاح نجح (المفتاح الخاص بره المشروع)', keygen.code === 0 && fs.existsSync(publicPem), keygen.out.trim());
const privateBefore = fs.readFileSync(privatePem);
const privateMtimeBefore = fs.statSync(privatePem).mtimeMs;

// شجرة هاتف وهمية: package.json + public + ملفات تانية لازم تفضل زي ما هي
const tree = path.join(work, 'phone-tree');
fs.mkdirSync(path.join(tree, 'public'), { recursive: true });
fs.writeFileSync(path.join(tree, 'package.json'), JSON.stringify({ name: 'agri-phone', version: '1.0.0' }));
fs.writeFileSync(path.join(tree, 'public', 'index.html'), '<html></html>');
fs.writeFileSync(path.join(tree, 'src.js'), 'console.log(1);\n');
const snapshot = () => {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else out[path.relative(tree, full)] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  };
  walk(tree);
  return out;
};
const before = snapshot();

const res = run(['pubkey-hex', publicPem, tree]);
check('الزرار (أمر pubkey-hex) نجح', res.code === 0, res.out.trim().slice(0, 200));
const target = path.join(tree, 'public', 'update-pubkey.txt');
check('الملف اتكتب في public/update-pubkey.txt', fs.existsSync(target));
const content = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
check('الصيغة: ٦٤ حرف hex صغير + سطر واحد', /^[0-9a-f]{64}\n$/.test(content), JSON.stringify(content));

// تحقّق مستقل: نفس المفتاح العام من PEM، آخر ٣٢ بايت من SPKI DER
const expected = Buffer.from(crypto.createPublicKey(fs.readFileSync(publicPem)).export({ type: 'spki', format: 'der' })).subarray(-32).toString('hex');
check('المكتوب هو نفس المفتاح العام (تحقّق مستقل من PEM)', content.trim() === expected, `${content.trim().slice(0, 16)}… vs ${expected.slice(0, 16)}…`);
check('مفيش ترويسة PEM ولا مسافات', !/BEGIN|-----|\s/.test(content.trim()), JSON.stringify(content.trim().slice(0, 20)));

const after = snapshot();
const changed = Object.keys(after).filter((k) => before[k] !== after[k]);
check('ملف واحد بس اتغيّر في الشجرة (update-pubkey.txt)', changed.length === 1 && changed[0] === path.join('public', 'update-pubkey.txt'), JSON.stringify(changed));

const privateAfter = fs.readFileSync(privatePem);
check('المفتاح الخاص ما اتغيّرش ولا اتنقل', privateAfter.equals(privateBefore) && fs.statSync(privatePem).mtimeMs === privateMtimeBefore);
check('المفتاح الخاص مش مكتوب جوه شجرة الهاتف',
  !Object.values(after).includes(crypto.createHash('sha256').update(privateBefore).digest('hex')));

// نفس المفتاح تاني: مسموح، ونفس المحتوى
const again = run(['pubkey-hex', publicPem, tree]);
check('إعادة نفس المفتاح مسموحة ونفس المحتوى', again.code === 0 && fs.readFileSync(target, 'utf8') === content, again.out.trim().slice(0, 120));

// مجلد مفيهوش public
const noPublic = path.join(work, 'no-public');
fs.mkdirSync(noPublic, { recursive: true });
fs.writeFileSync(path.join(noPublic, 'package.json'), '{}');
const r1 = run(['pubkey-hex', publicPem, noPublic]);
check('مجلد مفيهوش public: مرفوض برسالة مفهومة', r1.code !== 0 && /public/.test(r1.out) && !fs.existsSync(path.join(noPublic, 'update-pubkey.txt')), r1.out.trim().slice(0, 160));

// مجلد مفيهوش package.json
const noPkg = path.join(work, 'no-pkg');
fs.mkdirSync(path.join(noPkg, 'public'), { recursive: true });
const r2 = run(['pubkey-hex', publicPem, noPkg]);
check('مجلد مفيهوش package.json: مرفوض برسالة مفهومة', r2.code !== 0 && /package\.json/.test(r2.out) && !fs.existsSync(path.join(noPkg, 'public', 'update-pubkey.txt')), r2.out.trim().slice(0, 160));

// مفتاح مختلف موجود بالفعل: مرفوض، والملف القديم ما بيتغيّرش
fs.writeFileSync(target, 'f'.repeat(64) + '\n');
const r3 = run(['pubkey-hex', publicPem, tree]);
check('مفتاح مختلف موجود: مرفوض وما اتكتبش فوقه', r3.code !== 0 && fs.readFileSync(target, 'utf8') === 'f'.repeat(64) + '\n', r3.out.trim().slice(0, 160));

// ── مجلد الأداة المنقول: نفس الملفات بس، بره شجرة البرنامج ──
const portable = path.join(work, 'portable', 'AgriPlus-Update-Tool');
const copy = [
  ['AgriPlus-Update-Tool.cmd', 'AgriPlus-Update-Tool.cmd'],
  ['scripts/update-release.cjs', 'scripts/update-release.cjs'],
  ['scripts/windows/update-tool.ps1', 'scripts/windows/update-tool.ps1'],
  ['electron/updates/manifest.cjs', 'electron/updates/manifest.cjs'],
  ['electron/updates/trust.cjs', 'electron/updates/trust.cjs']
];
for (const [from, to] of copy) {
  const dest = path.join(portable, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(ROOT, from), dest);
}
const runPortable = (args) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [path.join(portable, 'scripts', 'update-release.cjs'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) { return { code: e.status || 1, out: String(e.stdout || '') + String(e.stderr || '') }; }
};
const tree2 = path.join(work, 'phone-tree-2');
fs.mkdirSync(path.join(tree2, 'public'), { recursive: true });
fs.writeFileSync(path.join(tree2, 'package.json'), '{"name":"phone2"}');
const portableRun = runPortable(['pubkey-hex', publicPem, tree2]);
check('الأداة المنقولة: زرار نسخة الهاتف بيشتغل من مجلد بره الشجرة', portableRun.code === 0 && fs.existsSync(path.join(tree2, 'public', 'update-pubkey.txt')), portableRun.out.trim().slice(0, 200));
check('الأداة المنقولة: الملف ٦٤ حرف بالظبط', fs.existsSync(path.join(tree2, 'public', 'update-pubkey.txt')) && fs.readFileSync(path.join(tree2, 'public', 'update-pubkey.txt'), 'utf8') === expected + '\n');
const portableEmbed = runPortable(['embed', publicPem]);
check('الأداة المنقولة: أزرار الكمبيوتر بترفض برسالة مفهومة (مش خطأ Node خام)',
  portableEmbed.code !== 0 && /منقولة لوحدها/.test(portableEmbed.out), portableEmbed.out.trim().slice(0, 160));

console.log(`\n${failed === 0 ? 'ناجح' : 'فاشل'}: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
