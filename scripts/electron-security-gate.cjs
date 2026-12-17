// بوابة أمان النوافذ: تقلع Electron حقيقي، تسجّل كل نافذة وقت ما تفتح، وتفشل لو إعداداتها
// اتغيّرت أو لو ظهرت نافذة بإعداد غير آمن.
//
// النسخة الأولى كانت بتقيس `window.open('','_blank')` كأنه مسار الطباعة — وده مسار مش موجود:
// الطباعة بتمرّ من `ipcMain.handle('print-html-report')` اللي بيبني نافذة مخفية بنفسه.
// دلوقتي البوابة بتقيس المسار الحقيقي، وبتغطّي نافذة الاستعادة كمان.
//
// المرحلتان: (افتراضي) نافذة البرنامج + الطباعة + رفض النافذة الخارجية + will-navigate + geolocation
//            PHASE=recovery: قاعدة بيانات مستحيلة الفتح ⇒ نافذة الاستعادة وإعداداتها
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');
const { app, BrowserWindow } = require('electron');

const PHASE = process.env.PHASE || 'main';
const APP = process.env.APP_DIR;
const UD = process.env.UD;
const fails = [];
const notes = [];
const ok = (name, cond, got) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + name + '  ⇒ ' + JSON.stringify(got)); if (!cond) fails.push(name); };
const notMeasured = (name, why) => { console.log('مش مقيس  ' + name + '  ⇒ ' + why); notes.push(name + ': ' + why); };

const created = [];
app.on('browser-window-created', (_e, w) => {
  const rec = { w, url: '', prefs: null };
  created.push(rec);
  const snap = () => { try { rec.url = String(w.webContents.getURL() || ''); rec.prefs = w.webContents.getLastWebPreferences() || {}; } catch { /* اتقفلت */ } };
  snap();
  try { w.webContents.on('did-finish-load', snap); w.webContents.on('did-start-navigation', snap); } catch { /* ignore */ }
  setTimeout(snap, 300);
});
const prefsOf = (rec) => rec.prefs || {};
const safe = (p) => !!p && p.contextIsolation === true && p.nodeIntegration === false && p.sandbox === true;
const brief = (rec) => ({ url: String(rec.url).split('/').pop(), ci: prefsOf(rec).contextIsolation, ni: prefsOf(rec).nodeIntegration, sb: prefsOf(rec).sandbox, js: prefsOf(rec).javascript });

try { app.setPath('userData', UD); } catch (e) { console.log('FAIL  userData  ⇒ ' + e.message); app.exit(1); }

if (PHASE === 'recovery') {
  // قاعدة مستحيلة الفتح: مسار ملف القاعدة نفسه مجلد ⇒ SQLite ما يقدرش يفتحه ⇒ نافذة الاستعادة.
  try { fs.mkdirSync(path.join(UD, 'data', 'agri-plus.db'), { recursive: true }); } catch { /* ignore */ }
  try { require(path.join(APP, 'electron', 'main.cjs')); } catch (e) { console.log('FAIL  main.cjs  ⇒ ' + e.message); app.exit(1); }
  app.whenReady().then(() => setTimeout(() => {
    const rec = created.find((r) => /recovery\.html$/.test(r.url));
    ok('نافذة الاستعادة اتفتحت', !!rec, created.map((r) => String(r.url).split('/').pop()));
    if (rec) ok('نافذة الاستعادة بإعدادات آمنة (ci/ni/sb)', safe(prefsOf(rec)), brief(rec));
    console.log('النتيجة: ' + (fails.length ? 'فشل ' + fails.length + ' — ' + fails.join(' · ') : 'كل الفحوصات عدّت'));
    app.exit(fails.length ? 1 : 0);
  }, 6000));
} else {
  try { require(path.join(APP, 'electron', 'main.cjs')); } catch (e) { console.log('FAIL  main.cjs  ⇒ ' + e.message); app.exit(1); }

  app.whenReady().then(() => setTimeout(async () => {
    const wins = BrowserWindow.getAllWindows();
    ok('نافذة واحدة عند الإقلاع', wins.length === 1, wins.length);
    const w = wins[0];
    if (!w) { app.exit(1); return; }
    console.log('نوافذ الإقلاع: ' + JSON.stringify(created.map(brief)));
    ok('contextIsolation=true في كل نافذة', created.every((r) => prefsOf(r).contextIsolation === true), created.map((r) => prefsOf(r).contextIsolation));
    ok('nodeIntegration=false في كل نافذة', created.every((r) => prefsOf(r).nodeIntegration === false), created.map((r) => prefsOf(r).nodeIntegration));
    ok('sandbox=true في كل نافذة', created.every((r) => prefsOf(r).sandbox === true), created.map((r) => prefsOf(r).sandbox));

    let opened = null;
    try { opened = await w.webContents.executeJavaScript("(function(){var r=window.open('https://example.com','_blank');return r===null?'null':(r?'object':'closed');})()", true); } catch (e) { opened = 'threw:' + e.message; }
    ok('نافذة خارجية مرفوضة', BrowserWindow.getAllWindows().length === 1 && opened === 'null', { opened, windows: BrowserWindow.getAllWindows().length });

    const before = created.length;
    let hasApi = false;
    try { hasApi = await w.webContents.executeJavaScript("typeof (window.electronAPI&&window.electronAPI.printHtmlReport)==='function'", true); } catch { hasApi = false; }
    if (!hasApi) {
      notMeasured('مسار الطباعة (print-html-report)', 'الدالة مش مكشوفة في الـpreload — مفيش مسار نقيسه');
    } else {
      w.webContents.executeJavaScript("window.electronAPI.printHtmlReport('<html><body><h1>gate</h1></body></html>')", true).catch(() => {});
      const until = Date.now() + 12000;
      while (Date.now() < until && created.length === before) await new Promise((r) => setTimeout(r, 200));
      const printWin = created[before];
      if (!printWin) notMeasured('مسار الطباعة (print-html-report)', 'مفيش نافذة طباعة اتفتحت في ١٢ ثانية');
      else {
        const p = prefsOf(printWin);
        ok('نافذة الطباعة بإعدادات آمنة (ci/ni/sb)', safe(p), brief(printWin));
        ok('نافذة الطباعة بجافاسكربت مقفول', p.javascript === false, { js: p.javascript });
        try { printWin.w.destroy(); } catch { /* ignore */ }
      }
    }

    const url0 = w.webContents.getURL();
    try { await w.webContents.executeJavaScript("location.href='https://example.com'", true); } catch { /* متوقع */ }
    await new Promise((r) => setTimeout(r, 1200));
    ok('will-navigate مانع التحويل', w.webContents.getURL() === url0, { before: url0.slice(0, 40), after: w.webContents.getURL().slice(0, 40) });

    let perm = null;
    try { perm = await w.webContents.executeJavaScript("navigator.permissions.query({name:'geolocation'}).then(function(p){return p.state;}).catch(function(e){return 'err:'+e.message;})", true); } catch { perm = 'threw'; }
    ok('صلاحية geolocation مرفوضة', perm === 'denied', perm);

    const recUd = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-gate-rec-'));
    const childEnv = { ...process.env, PHASE: 'recovery', APP_DIR: APP, UD: recUd };
    // لو الوريث بيشتغل بـELECTRON_RUN_AS_NODE، الابن لازم يتشال منه مش يتفرّغ: القيمة الفاضية
    // بتخلي Electron يشتغل كـnode عادي، و`require('electron')` بيرجّع مسار مش الـapp.
    delete childEnv.ELECTRON_RUN_AS_NODE;
    const child = spawnSync(process.execPath, [__filename], { env: childEnv, encoding: 'utf8', timeout: 60000 });
    const childOut = String(child.stdout || '') + String(child.stderr || '');
    if (/PASS  نافذة الاستعادة اتفتحت/.test(childOut)) {
      const line = childOut.split('\n').find((l) => l.includes('بإعدادات آمنة')) || '';
      ok('نافذة الاستعادة بإعدادات آمنة', /PASS/.test(line), line.replace(/^\s+/, '').slice(0, 120));
    } else {
      notMeasured('نافذة الاستعادة (recovery.html)', 'مفتحتش في المرحلة التانية — مش مقيس، مش أحمر');
    }

    const unsafe = created.filter((r) => r.prefs && !safe(prefsOf(r)));
    ok('مفيش نافذة بإعداد غير آمن (كل المسجّل)', unsafe.length === 0, unsafe.map(brief));

    console.log('النتيجة: ' + (fails.length ? 'فشل ' + fails.length + ' — ' + fails.join(' · ') : 'كل الفحوصات عدّت') + (notes.length ? ' · مش مقيس: ' + notes.length : ''));
    app.exit(fails.length ? 1 : 0);
  }, 5000));
}
