/**
 * «البرنامج اتقفل قبل ما يحفظ» — سطر للمحل بعد القطع، ومفيش تنبيه كاذب بعد إغلاق نظيف.
 *
 * المقيس على 1.7.30 (قارئ I): علامة `pending-unsaved.marker` كانت بتتكتب بس لما الإغلاق يبقى
 * من جوه البرنامج وعنده شغل معلّق. لو العملية اتقتلت أو الكهربا قطعت، المحل بيفتح ويلاقي آخر
 * فاتورة مش موجودة **ومفيش حاجة بتقوله**.
 *
 * الحارس بيشغّل عمليات منفصلة: تشغيل بيقفل نظيف، وتشغيل بيتقتل (بلا closeDb) — وبعدها إقلاع
 * بيقرا الإشعار.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const SELF = new URL(import.meta.url).pathname;

if (process.argv[2] === '--child') {
  const mode = process.argv[3];
  const userData = process.argv[4];
  const Module = (await import('node:module')).default;
  const { createRequire } = Module;
  const req = createRequire(import.meta.url);
  const noop = () => {};
  const app = { getPath: () => userData, getName: () => 'agri', getVersion: () => '1.7.30', isPackaged: true, getAppPath: () => ROOT, on: noop, once: noop, quit: noop, whenReady: () => Promise.resolve(), requestSingleInstanceLock: () => true, commandLine: { appendSwitch: noop } };
  const origLoad = Module._load;
  Module._load = function (r) { if (r === 'electron') return { app, ipcMain: { handle: noop, on: noop }, dialog: {}, BrowserWindow: function () { return {}; } }; return origLoad.apply(this, arguments); };
  const db = req(path.join(ROOT, 'electron', 'db.cjs'));
  db.initDatabase();
  if (mode === 'clean') { db.closeDb(); console.log('RESULT ' + JSON.stringify({ ok: true })); process.exit(0); }
  if (mode === 'crash') { console.log('RESULT ' + JSON.stringify({ ok: true })); process.exit(0); } // بلا closeDb = تقتيل
  if (mode === 'boot') {
    const notice = db.takePendingUnsavedNotice();
    console.log('RESULT ' + JSON.stringify({ notice, runningMarker: fs.existsSync(path.join(userData, 'running.marker')) }));
    db.closeDb();
    process.exit(0);
  }
  process.exit(1);
}

const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-unclean-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

const child = (mode, ud) => {
  const r = spawnSync(process.execPath, [SELF, '--child', mode, ud], { encoding: 'utf8', cwd: ROOT, timeout: 90000 });
  const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  if (!line) throw new Error('الطفل ما رجّعش نتيجة: ' + String(r.stderr || r.stdout).slice(0, 300));
  return JSON.parse(line.slice(7));
};

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('١) تشغيل بيتقتل بلا إغلاق ⇒ الإقلاع اللي بعده بيقول للمحل يراجع آخر فاتورة', () => {
  const ud = mk();
  child('crash', ud);
  const boot = child('boot', ud);
  assert.ok(boot.notice, 'مفيش إشعار بعد تقتيل العملية');
  assert.ok(/اتقفل قبل ما يحفظ/.test(boot.notice), 'نص الإشعار مش بيقول السبب: ' + boot.notice);
});

test('٢) ضابط: إغلاق نظيف ⇒ صفر إشعار (مفيش تنبيه كاذب)', () => {
  const ud = mk();
  child('clean', ud);
  const boot = child('boot', ud);
  assert.equal(boot.notice, null, 'إشعار كاذب بعد إغلاق نظيف: ' + boot.notice);
});

test('٣) الإشعار بيتقال مرة واحدة بس (ما بيتكررش كل فتحة)', () => {
  const ud = mk();
  child('crash', ud);
  const first = child('boot', ud);
  assert.ok(first.notice, 'أول إقلاع مفيش إشعار');
  const second = child('boot', ud);
  assert.equal(second.notice, null, 'الإشعار اتكرر في الإقلاع التاني');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
