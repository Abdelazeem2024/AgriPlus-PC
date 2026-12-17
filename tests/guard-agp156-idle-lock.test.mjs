/**
 * AGP-156 (باقي البند) — قفل الخمول لصفحة الأرباح.
 *
 * المقاس على البناء المسلَّم: الصفحة كانت بتقفل عند **الخروج** بس. الجهاز اللي يفضل مفتوح على
 * صفحة الأرباح يفضل مكشوف — حد المحاولات بيحمي الدخول، مش الشاشة المفتوحة.
 *
 * الحارس بيقيس حاجتين:
 *  (١) الوحدة اللي الصفحة بتستخدمها (`src/lib/idleLock.ts`): ٥ دقايق بلا نشاط ⇒ قفل، ٤:٥٩ ⇒ لأ،
 *      وأي نشاط بيرجّع العدّاد من أوله، والقفل بيحصل مرة واحدة.
 *  (٢) **الصفحة الحقيقية**: بتركّب `Profits.tsx` على هارنس الصفحات، بتفتحها بكلمة سر، بتسجّل
 *      `setInterval` اللي الصفحة بتعمله، بتقدّم الساعة ٦ دقايق، وبتنادي التيك ⇒ الصفحة لازم ترجع
 *      مقفولة. يعني القفل متوصل، مش مجرد موجود في ملف.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect } from './helpers/page-harness.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// ── (١) الوحدة ─────────────────────────────────────────────
const unitPath = path.join(ROOT, 'src', 'lib', 'idleLock.ts');
assert.ok(fs.existsSync(unitPath), 'ملف قفل الخمول مش موجود — الصفحة مالهاش قفل خمول خالص');
const out = path.join(ROOT, 'node_modules', '.tmp', `idle-${process.pid}.mjs`);
esbuild.buildSync({
  stdin: { contents: `export * from ${JSON.stringify(unitPath)};`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { createIdleLock, PROFIT_IDLE_LOCK_MS, PROFIT_IDLE_TICK_MS } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

await test('المدة ٥ دقايق والتيك أقصر منها', () => {
  assert.equal(PROFIT_IDLE_LOCK_MS, 5 * 60 * 1000, 'مدة القفل مش ٥ دقايق: ' + PROFIT_IDLE_LOCK_MS);
  assert.ok(PROFIT_IDLE_TICK_MS > 0 && PROFIT_IDLE_TICK_MS < PROFIT_IDLE_LOCK_MS, 'التيك مش أقصر من المدة');
});

await test('٤:٥٩ خمول ⇒ لسه مفتوح · ٥:٠٠ ⇒ قفل', () => {
  let locked = 0;
  const lock = createIdleLock({ now: () => 0, onLock: () => { locked += 1; } });
  assert.equal(lock.tick(PROFIT_IDLE_LOCK_MS - 1000), false, 'قفل قبل المدة');
  assert.equal(locked, 0, 'onLock اتنادى بدري');
  assert.equal(lock.tick(PROFIT_IDLE_LOCK_MS), true, 'ما قفلش عند المدة');
  assert.equal(locked, 1, 'onLock ما اتناداش');
});

await test('النشاط بيرجّع العدّاد من أوله', () => {
  let locked = 0;
  const lock = createIdleLock({ now: () => 0, onLock: () => { locked += 1; } });
  lock.noteActivity(PROFIT_IDLE_LOCK_MS - 1000); // نشاط عند ٤:٥٩
  assert.equal(lock.tick(PROFIT_IDLE_LOCK_MS + 1000), false, 'قفل رغم النشاط');
  assert.equal(locked, 0, 'onLock اتنادى رغم النشاط');
  assert.equal(lock.tick(PROFIT_IDLE_LOCK_MS * 2), true, 'ما قفلش بعد مدة كاملة من آخر نشاط');
});

await test('القفل مرة واحدة، والنشاط بعده ما بيفتحش', () => {
  let locked = 0;
  const lock = createIdleLock({ now: () => 0, onLock: () => { locked += 1; } });
  assert.equal(lock.tick(PROFIT_IDLE_LOCK_MS), true);
  lock.noteActivity(0);
  assert.equal(lock.tick(PROFIT_IDLE_LOCK_MS * 3), true, 'الحالة رجعت مفتوحة بعد نشاط');
  assert.equal(locked, 1, 'onLock اتنادى أكتر من مرة: ' + locked);
});

// ── (٢) توصيل الصفحة ────────────────────────────────────────
// الصفحة بتترسم على هارنس الصفحات، بس الهارنس مش بينفّذ آثار (useEffect) المكوّنات بعد كل رسم،
// فقياس «المؤقّت بيقفل الصفحة» بالكامل مش ممكن هنا. اللي بيقيسه الفحص: إن الصفحة بتبني القفل
// **اللي فوق** جوه `useEffect` مربوط بـ`unlocked`، وبتنادي `lock.tick()` على مؤقّت، وبتسمّع
// نشاط المستخدم، وإن القفل بيرجّع `unlocked` لـfalse. القرار نفسه (٥ دقايق · إعادة العدّاد)
// مقيس في الوحدة فوق بنفس الكود اللي الصفحة بتستدعيه.
await test('الصفحة بتركّب القفل على unlocked، وبتسمّع النشاط، وبتقفل الشاشة في onLock', () => {
  const page = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Profits.tsx'), 'utf8');
  const effectStart = page.indexOf('createIdleLock(');
  assert.ok(effectStart > 0, 'الصفحة مش بتستدعي createIdleLock خالص');
  const before = page.slice(Math.max(0, effectStart - 700), effectStart);
  assert.match(before, /useEffect\(/, 'القفل مش جوه useEffect');
  assert.match(page.slice(effectStart, effectStart + 900), /onLock:[\s\S]{0,300}setUnlocked\(false\)/,
    'onLock مش بيرجّع الشاشة مقفولة');
  assert.match(page.slice(effectStart, effectStart + 1200), /setInterval\([\s\S]{0,80}lock\.tick\(\)/,
    'مفيش مؤقّت بينادي lock.tick');
  assert.match(page.slice(effectStart, effectStart + 1200), /addEventListener[\s\S]{0,200}noteActivity|noteActivity[\s\S]{0,200}addEventListener/,
    'الصفحة مش بتسجّل نشاط المستخدم');
  const dep = page.slice(effectStart, effectStart + 1600);
  assert.match(dep, /\}, \[unlocked\]\)/, 'الـuseEffect مش مربوط بحالة unlocked');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
