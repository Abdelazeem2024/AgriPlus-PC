#!/usr/bin/env node
/**
 * عدّاد ذروة الذاكرة لعملية تُراقَب من الأب.
 *
 * السبب: VmHWM داخل العملية لا يُقرأ بعد SIGKILL. الأب يقرأ /proc/<pid>/status كل
 * 10 مللي ثانية ويكتب آخر ذروة رآها إلى ملف، فيبقى الرقم موجوداً حتى لو مات الطفل.
 *
 * الاستخدام:
 *   node tools/watch-vmhwm.mjs --out /tmp/peak.json -- node script.mjs arg1 arg2
 *   node tools/watch-vmhwm.mjs --out /tmp/peak.json --max-old-space-size=96 -- node script.mjs
 * كل ما بعد `--` يُنفَّذ كما هو (أي علم قبل `node` يُمرَّر إلى node نفسه).
 */
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const outIdx = argv.indexOf('--out');
if (outIdx === -1 || !argv[outIdx + 1]) {
  console.error('مطلوب --out <path> قبل --');
  process.exit(2);
}
const outPath = argv[outIdx + 1];
const sepIdx = argv.indexOf('--');
if (sepIdx === -1) {
  console.error('مطلوب -- قبل الأمر المراد تشغيله');
  process.exit(2);
}
const cmd = argv.slice(sepIdx + 1);
if (cmd.length === 0) {
  console.error('لا أمر بعد --');
  process.exit(2);
}

const startedAt = Date.now();
const proc = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' });
let peakKb = 0;
let samples = 0;
let lastWritten = 0;

function write(final, extra = {}) {
  const payload = {
    child_pid: proc.pid,
    peak_mb: peakKb ? Math.round((peakKb / 1024) * 10) / 10 : null,
    samples,
    final,
    exit_code: proc.exitCode,
    signal: proc.signalCode || null,
    ms: Date.now() - startedAt,
    ...extra
  };
  try { fs.writeFileSync(outPath, JSON.stringify(payload, null, 2)); } catch { /* ignore */ }
  lastWritten = Date.now();
}

const timer = setInterval(() => {
  if (!proc.pid) return;
  try {
    const status = fs.readFileSync(`/proc/${proc.pid}/status`, 'utf8');
    const m = status.match(/VmHWM:\s*(\d+) kB/);
    if (m) { peakKb = Math.max(peakKb, Number(m[1])); samples++; }
    // كتابة دورية: لو الأب نفسه اتقتل، آخر رقم يفضل على القرص.
    if (Date.now() - lastWritten > 500) write(false);
  } catch { /* انتهت العملية */ }
}, 10);

proc.on('exit', (code, signal) => {
  clearInterval(timer);
  write(true);
  const peak = peakKb ? Math.round(peakKb / 1024) : 'غير مقروء';
  console.log(`[watch-vmhwm] الذروة: ${peak} م.ب | خروج: code=${code} signal=${signal} | الملف: ${outPath}`);
  process.exit(code === null ? 137 : code);
});
