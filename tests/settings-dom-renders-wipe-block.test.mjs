/**
 * قياس على DOM حقيقي: بلوك «حذف جميع البيانات» لازم **يترسم**، وكارت الترخيص فوقه.
 * السبب (١٣ ديسمبر): نقل الكارت فوق البلوك الأحمر حطّ البلوك بعد `return` بتاع الكارت ⇒ كود ميت.
 * الخاصية اختفت من البرنامج، وحارسين «أخضر» كانوا بيقيسوا نص في الملف مش سلوك.
 *
 * الطريقة: بناء `dist` (لو مش مبني) + سيرفر محلي + Chrome headless `--dump-dom` على
 * `#/settings`. مفيش jsdom ومفيش قراءة مصدر.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const ROOT = process.cwd();
// البناء في مجلد مؤقت خاص بالحارس: بناء dist المشترك جوّه بوابة متوازية بيتسابق
// مع حراس البيان/النضارة اللي بتقرا نفس المجلد.
const DIST = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-settings-dist-'));
const PORT = 8791 + (process.pid % 200);

execFileSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' });
assert.ok(fs.existsSync(path.join(DIST, 'index.html')), 'مفيش index.html بعد البناء المؤقت');

const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: DIST, stdio: 'ignore' });
process.on('exit', () => { try { server.kill('SIGKILL'); } catch { /* ignore */ } });
await new Promise((r) => setTimeout(r, 1200));

const dom = execFileSync(process.env.AGRI_CHROME || process.env.CHROME_BIN || 'google-chrome-stable', [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--virtual-time-budget=10000', '--dump-dom',
  `http://127.0.0.1:${PORT}/index.html#/settings`
], { encoding: 'utf8', timeout: 60000 });
server.kill('SIGKILL');

const text = dom.replace(/<[^>]+>/g, ' ');
assert.ok(dom.length > 5000, 'الصفحة ما اترسمتش أصلاً (' + dom.length + ' حرف)');
assert.match(text, /الإعدادات/, 'شاشة الإعدادات ما ظهرتش');

const wipeIdx = text.indexOf('حذف جميع البيانات');
const cardIdx = text.indexOf('معرف الجهاز') >= 0 ? text.indexOf('معرف الجهاز') : text.indexOf('Machine ID');
assert.ok(cardIdx >= 0, 'كارت الترخيص (معرّف الجهاز) مش في الـDOM');
assert.ok(wipeIdx >= 0, 'بلوك «حذف جميع البيانات» مش في الـDOM — كود ميت أو اتشال');
assert.ok(cardIdx < wipeIdx, 'كارت الترخيص لازم يكون قبل بلوك الحذف (كارت ' + cardIdx + ' · حذف ' + wipeIdx + ')');
assert.match(dom, /type="password"/, 'خانة كلمة مرور الحذف مش في الـDOM');

console.log('\nالنتيجة: نجح · DOM ' + dom.length + ' حرف · كارت@' + cardIdx + ' · حذف@' + wipeIdx);
process.exit(0);
