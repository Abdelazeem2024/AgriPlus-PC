/**
 * زرار «حفظ فاتورة البيع» لازم يبقى جوه الشاشة عند 1093×614 (نافذة 1100×700 على شاشة 1366×768
 * بتكبير 125%). المقيس على 1.7.30 (قارئ M): الزرار آخر الفورم ⇒ تحت حرف الشاشة والمحل مش بيحفظ.
 *
 * القياس حقيقي: تشغيل Vite على الشجرة، ثم Chrome headless بحجم نافذة 1093×614، وصفحة قياس
 * بتقرا getBoundingClientRect للزرار من داخل الصفحة نفسها. مفيش قياس = أحمر (مش أخضر).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const PORT = Number(process.env.AGRI_MEASURE_PORT || (5300 + Math.floor(Math.random() * 300)));
const HARNESS = path.join(ROOT, 'public', '__measure-invoice.html');
const CHROME = process.env.AGRI_CHROME || process.env.CHROME_BIN || 'google-chrome-stable';

const html = `<!doctype html><html><head><meta charset="utf-8"><title>measure</title></head>
<body style="margin:0"><iframe id="f" src="/#/invoices/new" style="width:100%;height:100vh;border:0"></iframe>
<pre id="out">pending</pre>
<script>
  const f = document.getElementById('f');
  f.addEventListener('load', () => { setTimeout(() => {
    try {
      const d = f.contentDocument;
      const bar = d.querySelector('[data-invoice-save-bar="1"]');
      const btn = d.querySelector('[data-invoice-save-button="1"]');
      const r = btn ? btn.getBoundingClientRect() : null;
      document.getElementById('out').textContent = 'MEASURE ' + JSON.stringify({
        hasBar: !!bar, hasButton: !!btn,
        top: r ? Math.round(r.top) : null, bottom: r ? Math.round(r.bottom) : null,
        viewportH: f.contentWindow.innerHeight, viewportW: f.contentWindow.innerWidth
      });
    } catch (e) { document.getElementById('out').textContent = 'MEASURE_ERR ' + e.message; }
  }, 2500); });
</script></body></html>`;

const cleanup = () => { try { fs.unlinkSync(HARNESS); } catch { /* ignore */ } };

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

fs.mkdirSync(path.join(ROOT, 'public'), { recursive: true });
fs.writeFileSync(HARNESS, html, 'utf8');

// ١٢ ديسمبر: `npx vite` بيسيب عملية vite حية بعد قتل npx، فحارس تاني بياخد المنفذ القديم
// ويقيس شجرة تانية. بنشغّل ملف vite التنفيذي مباشرةً عشان القتل يقتله.
const viteBin = path.join(ROOT, 'node_modules', '.bin', 'vite');
const vite = spawn(viteBin, ['--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });

const waitForPort = async () => {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    const probe = spawnSync('bash', ['-lc', `curl -sf -o /dev/null http://localhost:${PORT}/__measure-invoice.html`], { encoding: 'utf8' });
    if (probe.status === 0) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

let result = null;
try {
  const up = await waitForPort();
  if (!up) throw new Error(`سيرفر المعاينة ما فتحش على المنفذ ${PORT}`);
  const run = spawnSync(CHROME, ['--headless', '--disable-gpu', '--no-sandbox', '--window-size=1093,614',
    '--virtual-time-budget=9000', '--dump-dom', `http://localhost:${PORT}/__measure-invoice.html`], { encoding: 'utf8', timeout: 60000 });
  const out = `${run.stdout || ''}${run.stderr || ''}`;
  const m = /MEASURE (\{[^<]*\})/.exec(out);
  if (!m) throw new Error('القياس ما رجعش رقم من Chrome: ' + out.slice(0, 300));
  result = JSON.parse(m[1]);
} catch (e) {
  result = { error: e.message };
} finally {
  try { vite.kill('SIGKILL'); } catch { /* ignore */ }
  cleanup();
}

test('٠) القياس اشتغل فعلاً (مفيش قياس = أحمر)', () => {
  assert.ok(result && !result.error, result && result.error ? result.error : 'مفيش نتيجة');
});

test('١) الزرار موجود وشريط الحفظ موجود', () => {
  assert.equal(result.hasBar, true, 'مفيش شريط حفظ ثابت');
  assert.equal(result.hasButton, true, 'مفيش زرار حفظ');
});

test('٢) عند 1093×614 الزرار جوه الشاشة بالكامل', () => {
  assert.ok(result.bottom <= result.viewportH, `الزرار تحت حرف الشاشة: bottom=${result.bottom} viewport=${result.viewportH}`);
  assert.ok(result.top >= 0, `الزرار فوق الشاشة: top=${result.top}`);
});

test('٣) الزرار بعرض معقول (مش متصغّر لصفر)', () => {
  assert.ok(result.viewportW >= 1000, 'عرض المعاينة غلط: ' + result.viewportW);
  assert.ok(result.bottom - result.top >= 30, 'ارتفاع الزرار أقل من 30 بكسل');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
