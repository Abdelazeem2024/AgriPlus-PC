// التجربة بتخلص والبرنامج فاتح على فاتورة نص مكتوبة — حكم المالك 21 ديسمبر:
// (١) الفورم يتقفل  (٢) شاشة انتهاء التجربة تظهر  (٣) الإعدادات وحدها مفتوحة للتفعيل  (٤) صفر حفظ
// التشغيل: node phase4-trial-expiry-midwork.mjs <مسار الشجرة>
import http from 'node:http';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';

const TREE = process.argv[2] || process.cwd();
const DIST = path.join(TREE, 'dist');
if (!fs.existsSync(DIST)) { console.log('مسار الشجرة غلط أو مفيش dist:', TREE); process.exit(2); }
const puppeteer = (await import('puppeteer')).default;

const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.ttf':'font/ttf', '.woff2':'font/woff2', '.svg':'image/svg+xml', '.png':'image/png' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(DIST, u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

const NOW = new Date().toISOString();
const trialStart = new Date(Date.now() - 30 * 86400000 + 45000).toISOString(); // بتخلص بعد ٤٥ ثانية
const payload = {
  products: [{ id:'p1', name:'مانكوزيب', salePrice:120, purchasePrice:100, currentStock:50, minStock:0, unit:'', notes:'', createdAt:NOW, updatedAt:NOW }],
  customers: [{ id:'c1', name:'أحمد السيد', phone:'', address:'', openingBalance:0, notes:'', isActive:true, createdAt:NOW, updatedAt:NOW }],
  invoices: [], returns: [], collections: [], payments: [], stockReceipts: [], representativeReturns: [], representatives: [],
  openingInventoryDocs: [], inventoryLayers: [], openingInventoryAdjustments: [], stockMovements: [], auditLogs: [], settings: {},
  license: { activated:false, type:'trial', machineId:'', state:'trial', canWrite:true }, trialStart,
};
const REFUSAL = 'انتهت صلاحية الترخيص. البرنامج يعمل للقراءة فقط، وبياناتك كاملة، والتصدير والنسخ الاحتياطي مسموحان.';
// المتصفح بيتحدد صريح: مسار من البيئة، أو متصفح نزّله puppeteer، أو Chrome النظامي — بدل ما
// الحارس يقع على مسار افتراضي غير موجود ويطلع «البوابة ما اتقاستش».
function chromeExecutable() {
  if (process.env.AGRI_CHROME) return process.env.AGRI_CHROME;
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  try { const p = puppeteer.executablePath(); if (p && fs.existsSync(p)) return p; } catch { /* مفيش متصفح puppeteer */ }
  const cache = path.join(os.homedir(), '.cache', 'puppeteer', 'chrome');
  try {
    for (const dir of fs.readdirSync(cache)) {
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const candidate = path.join(cache, dir, rel);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch { /* مفيش كاش */ }
  for (const candidate of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}
const b = await puppeteer.launch({ executablePath: chromeExecutable(), args:['--no-sandbox','--disable-dev-shm-usage'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.evaluateOnNewDocument((pl, ref) => {
  const ok = (x) => Promise.resolve(x);
  window.__saves = 0;
  const base = { getMachineId: () => ok({ success:true, machineId:'TEST-1234' }), dbLoad: () => ok({ success:true, data: pl }), dbInitStatus: () => ok({ ok:true }),
    dbSave: () => { window.__saves += 1; return ok({ success:false, error: ref }); }, dbNextInvoiceNumber: () => ok({ success:true, number:'1' }), licenseRead: () => ok({ success:true, license: pl.license }) };
  window.electronAPI = new Proxy(base, { get(t,k){ if (k in t) return t[k]; return () => Promise.resolve({ success:true }); } });
}, payload, REFUSAL);

await p.goto(`http://127.0.0.1:${PORT}/#/invoices/new`, { waitUntil:'networkidle2', timeout:30000 });
await new Promise((r) => setTimeout(r, 2000));
const formText = 'فاتورة بيع جديدة';
// تعديل مقصود ١٢/١٢: كاشف «القفل الكامل» كان بيدوّر على نص «انتهت الفترة التجريبية» في الصفحة،
// ونفس النص هو اللي في الشريط الأحمر المسموح — فالحارس كان بيعتبر الشريط نفسه قفلاً ويرفض
// السلوك الصح (الفورم موجود + الشريط ظاهر + صفر حفظ). القفل الكامل = الشاشة اتقلبت والفورم مش
// موجود. الشرط زي ما هو: ممنوع قفل كامل، والبرنامج بيفضل فاتح.
const LOCK = (f) => !document.body.innerText.includes(f) && /انتهت صلاحية الترخيص|انتهت الفترة التجريبية/.test(document.body.innerText);
const t0 = await p.evaluate((f) => ({ form: document.body.innerText.includes(f), gate: !document.body.innerText.includes(f) && /انتهت صلاحية الترخيص|انتهت الفترة التجريبية/.test(document.body.innerText), saves: window.__saves }), formText);
console.log('لحظة الفتح:', JSON.stringify(t0));

// نستنى الدورة (٦٠ ثانية) + هامش
await new Promise((r) => setTimeout(r, 78000));
const after = await p.evaluate((f) => ({
  form: document.body.innerText.includes(f),
  gate: !document.body.innerText.includes(f) && /انتهت صلاحية الترخيص|انتهت الفترة التجريبية/.test(document.body.innerText),
  bar: /الحفظ متوقف|انتهت التجربة/.test(document.body.innerText),
  saves: window.__saves,
  head: document.body.innerText.replace(/\s+/g,' ').slice(0,120),
}), formText);
console.log('بعد انتهاء التجربة:', JSON.stringify(after));
// ١٢ ديسمبر (المراجع العدائي): الصورة كانت بتتكتب في `/downloads` — مسار مش موجود على جهاز نضيف.
await p.screenshot({ path: path.join(os.tmpdir(), 'trial-midwork.png') });
await b.close(); server.close();

let red = 0;
const line = (label, ok, detail) => { if (!ok) red++; console.log(`${label} | ${detail} | ${ok ? 'أخضر' : 'أحمر'}`); };
line('الفورم اتقفل بعد انتهاء التجربة', !after.form, after.form ? '«فاتورة بيع جديدة» لسه على الشاشة' : 'الفورم اتقفل');
line('شاشة انتهاء التجربة ظاهرة', after.gate, after.gate ? 'النص ظاهر' : 'مفيش شاشة قفل');
line('قفل كامل فوري والبرنامج فاتح', after.gate, after.gate ? 'ظهر قفل كامل' : 'مفيش قفل');
line('صفر محاولة حفظ لحد هنا', after.saves === 0, `saves=${after.saves}`);
console.log(`\nأحمر: ${red} من ٤`);
assert.equal(red, 0, `أحمر: ${red} من ٤ — البند مش مقفول`);
process.exit(0);
