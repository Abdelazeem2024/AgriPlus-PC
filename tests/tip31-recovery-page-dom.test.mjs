/**
 * tip31 — صفحة الاستعادة (`electron/recovery.html`): الأزرار الخمسة والقنوات الخمس.
 *
 * الجرد (القارئ A): ٤٦١ سطر، ٥ أزرار، ٥ قنوات IPC، **وصفر تست بيفتح الصفحة**. يعني لو
 * `pick` ما بقاش بيوصل، أو `confirmYes` ما بقاش بيفتح الاستعادة، أو `restore` بقى بيستعيد
 * على طول بلا تأكيد — كل التستات تفضل خضرا، والمالك يكتشفها ليلة ما قاعدته تتلف.
 *
 * نوع التيست: **بيشغّل المنتج** — بيفتح الصفحة الحقيقية في Chrome (DOM حقيقي)، بيحقن
 * `window.electronAPI` مزيّف قبل ما سكربت الصفحة يشتغل، ويدوس الأزرار فعلياً ويسجّل القنوات.
 *
 * حدّ القياس: الصفحة بتشتغل على `electronAPI` مزيّف، فالمقيس هو **الربط** (أي زر بينادي أي
 * قناة وبأي وسيط، وإن `restore` لوحده مش بيستعيد) — مش سلوك الاستعادة نفسه على قاعدة تالفة
 * (ده في `tip31-recovery-channels`).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const ROOT = process.cwd();
const PAGE = path.join(ROOT, 'electron', 'recovery.html');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

// ١٢ ديسمبر: كان `9300 + (pid % 60)` — تحت التزامن ٨ حراس مع بعض بيحصل تصادم منافذ، والحارس
// كان بيحمرّ مرة ويخضر مرة (مقاس في البوابة: 0 تأكيد وexit 1 جوه الدفعة، و7/0 لوحده).
// المنفذ بقى يُطلب من النظام فاضي (listen على 0) — كل تشغيل بياخد منفذ مختلف.
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.on('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const p = srv.address().port;
    srv.close(() => resolve(p));
  });
});
const PORT = await freePort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tip31cdp-'));
const chrome = spawn(process.env.AGRI_CHROME || process.env.CHROME_BIN || 'google-chrome', [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ١٢ ديسمبر: تحت التزامن (٦–٨ نسخ كروم مع بعض) كروم بيقوم أبطأ وفتح الـWebSocket بيرفض.
// الميزانية بقت أطول (٣٠ ثانية)، وبنعيد المحاولة على نفس المنفذ بدل ما الحارس يقع.
async function targetUrl() {
  for (let i = 0; i < 200; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* لسه بيقوم */ }
    await sleep(150);
  }
  throw new Error('Chrome ما فتحش منفذ التنقيح');
}

async function connectCdp(url, attempts = 8) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    const c = cdp(url);
    try { await c.ready; return c; } catch (e) { lastErr = e; await sleep(250); }
  }
  throw lastErr || new Error('تعذّر فتح CDP');
}

function cdp(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const waiting = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(new Error('WS: ' + (e && e.message))));
  });
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    }
  });
  const send = async (method, params = {}) => {
    await ready;
    const myId = ++id;
    return new Promise((resolve, reject) => {
      waiting.set(myId, { resolve, reject });
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
  };
  return { send, close: () => ws.close() };
}

// السكربت اللي بيتحقن قبل سكربت الصفحة: electronAPI مزيّف بيسجّل كل نداء
const FAKE = `
  window.__calls = [];
  const rec = (ch, args) => { window.__calls.push({ ch, args }); };
  window.electronAPI = {
    dbRecoveryOptions: async () => { rec('options', []); return { success: true, candidates: [], liveDbPath: '/tmp/live.db' }; },
    dbRecoveryPickFile: async () => { rec('pick-file', []); return { canceled: false, filePath: '/tmp/pick.db' }; },
    dbRecoveryInspectFile: async (p, pw) => { rec('inspect-file', [p, pw]); return { success: true, candidate: { usable: true, path: p, invoices: 3, customers: 2, sizeBytes: 2048, modifiedAt: null, createdAt: null } }; },
    dbRecoverFromFile: async (p) => { rec('recover-from-file', [p]); return { success: true }; },
    dbRecoverFromArchive: async (p, pw) => { rec('recover-from-archive', [p, pw]); return { success: true }; }
  };
`;

let client;
try {
  const wsUrl = await targetUrl();
  client = await connectCdp(wsUrl);
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE });
  await client.send('Page.navigate', { url: 'file://' + PAGE });
  await sleep(900);

  const evalJs = async (expr) => {
    const r = await client.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r && r.exceptionDetails) throw new Error('استثناء في الصفحة: ' + (r.exceptionDetails.text || ''));
    return r && r.result ? r.result.value : undefined;
  };
  const calls = async () => evalJs('JSON.stringify(window.__calls)').then((s) => JSON.parse(s || '[]'));

  const atLoad = await calls();
  test('١) الصفحة بتحمّل وبتنادي dbRecoveryOptions أول حاجة', () => {
    assert.equal(atLoad[0] && atLoad[0].ch, 'options', 'أول نداء مش options: ' + JSON.stringify(atLoad));
  });

  // زرار pick ⇒ pick-file ثم inspect-file على نفس المسار
  await evalJs("document.getElementById('pick').click(); true");
  await sleep(500);
  const afterPick = await calls();
  test('٢) زر «اختر ملف نسخة» بينادي dbRecoveryPickFile', () => {
    assert.ok(afterPick.some((c) => c.ch === 'pick-file'), 'pick ما ناداش pick-file: ' + JSON.stringify(afterPick.map((c) => c.ch)));
  });
  test('٣) بعد الاختيار بينادي dbRecoveryInspectFile على نفس المسار', () => {
    const insp = afterPick.filter((c) => c.ch === 'inspect-file');
    assert.ok(insp.length >= 1, 'مفيش inspect-file بعد الاختيار');
    assert.equal(insp[insp.length - 1].args[0], '/tmp/pick.db', 'الفحص على مسار غلط: ' + insp[insp.length - 1].args[0]);
  });

  // زرار restore لوحده ما بيستعيدش — بيفتح تأكيد بس
  await evalJs("document.getElementById('restore').click(); true");
  await sleep(300);
  const afterRestore = await calls();
  test('٤) زر «استعادة» لوحده ما بيناديش الاستعادة (تأكيد أولاً)', () => {
    assert.equal(afterRestore.some((c) => c.ch === 'recover-from-file'), false, 'restore استعاد بلا تأكيد');
  });

  // confirmNo ⇒ مفيش استعادة
  await evalJs("document.getElementById('confirmNo').click(); true");
  await sleep(200);
  const afterNo = await calls();
  test('٥) «تراجع» ما بيناديش أي استعادة', () => {
    assert.equal(afterNo.some((c) => c.ch.startsWith('recover-')), false, 'تراجع استعاد');
  });

  // confirmYes ⇒ recover-from-file
  await evalJs("document.getElementById('restore').click(); document.getElementById('confirmYes').click(); true");
  await sleep(600);
  const afterYes = await calls();
  test('٦) «نعم، استعد» بينادي dbRecoverFromFile بالمسار المختار', () => {
    const rec = afterYes.filter((c) => c.ch === 'recover-from-file');
    assert.equal(rec.length, 1, 'عدد نداءات الاستعادة: ' + rec.length);
    assert.equal(rec[0].args[0], '/tmp/pick.db', 'الاستعادة من مسار غلط: ' + rec[0].args[0]);
  });

  // زرار pwGo ⇒ inspect-file بكلمة المرور
  await evalJs("document.getElementById('pw').value = 'secret'; document.getElementById('pwGo').click(); true");
  await sleep(400);
  const afterPw = await calls();
  test('٧) زر «افحص النسخة» بينادي inspect-file بكلمة المرور المكتوبة', () => {
    const insp = afterPw.filter((c) => c.ch === 'inspect-file');
    const last = insp[insp.length - 1];
    assert.equal(last.args[1], 'secret', 'كلمة المرور ما وصلتش: ' + JSON.stringify(last.args));
  });
} finally {
  if (client) client.close();
  chrome.kill('SIGKILL');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
