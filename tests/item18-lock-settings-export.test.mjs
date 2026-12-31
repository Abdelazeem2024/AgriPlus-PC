/**
 * حكم المالك (6:16 مساءً) — «البرنامج المقفول ما ياخدش أي حاجة، وصفحة الإعدادات تفضل شغالة للتفعيل»
 * ============================================================================================
 * تلات قواعد من الحكم:
 *   ١) البرنامج المقفول ما بيطلّعش أي بيانات: لا تصدير JSON، لا PDF، لا طباعة، لا نسخة احتياطية،
 *      ولا كشوف المساعد.
 *   ٢) صفحة الإعدادات بتفتح وبتشتغل وهو مقفول، وفيها كود التفعيل + حالة الترخيص + معرّف الجهاز بس.
 *   ٣) الكود بيتقبل من جوه الصفحة دي، والبرنامج بيفتح من غير ما يتقفل ويتفتح.
 *
 * الحارس بيقيس التلاتة في نفس التشغيل، على الهاندلرز الحقيقية في main.cjs (ببديل Electron)
 * وعلى مصدر الشاشة الحقيقي:
 *   أ) ترخيص منتهي ⇒ مسارات التصدير مفتوحة فعلاً، والمساعد مرفوض بقفل الاستخدام.
 *   ب) نفس الحالة ⇒ /settings و/reports مستثنيان من شاشة القفل، وبيانات الشركة وحذف
 *      البيانات مش موجودين، والتصدير فقط ظاهر، وكارت الترخيص موجود.
 *   ج) كود صالح بيتدخل من جوه الصفحة ⇒ نفس العملية بدون إعادة تشغيل: الحالة valid والتصدير شغال.
 *
 * التشغيل: node tests/item18-lock-settings-export.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { makeTestSigner } from './helpers/item36-test-license-signer.mjs';

const ROOT = process.cwd();
const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i18-'));
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-i18-out-'));
const handlers = {};
const noop = () => {};

// ── بديل Electron: بيسجّل الهاندلرز الحقيقية بدل ما يشغّل نافذة
const win = new Proxy(function () {}, {
  get: () => noop, apply: () => undefined,
  construct: () => ({ webContents: { on: noop, setWindowOpenHandler: noop, session: {}, send: noop }, on: noop, once: noop, loadFile: () => Promise.resolve(), loadURL: () => Promise.resolve(), isDestroyed: () => false, show: noop, focus: noop, maximize: noop })
});
const app = {
  requestSingleInstanceLock: () => true, quit: noop, on: noop, once: noop, whenReady: () => new Promise(() => {}),
  getPath: () => USER_DATA, getName: () => 'agri', getVersion: () => '1.7.6', isPackaged: true, getAppPath: () => ROOT,
  commandLine: { appendSwitch: noop }, setAppUserModelId: noop, setPath: noop
};
const electron = {
  app, BrowserWindow: Object.assign(win, { getAllWindows: () => [] }),
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: noop, once: noop, removeHandler: noop },
  dialog: { showSaveDialog: async () => ({ canceled: false, filePath: path.join(OUT_DIR, 'x.agpbackup') }), showOpenDialog: async () => ({ canceled: true }) },
  shell: {}, session: new Proxy({}, { get: () => new Proxy({}, { get: () => noop }) }), Menu: { setApplicationMenu: noop },
  globalShortcut: {}, nativeImage: {}, screen: {}, powerMonitor: { on: noop }, clipboard: {}
};

// ── مرساة الثقة: مفتاح اختبار في require.cache **قبل** أي تحميل (الدرس ٠٩)
const signer = makeTestSigner(ROOT);

const integrity = (await import('node:module')).createRequire(import.meta.url)(path.join(ROOT, 'electron', 'integrity.cjs'));
const cfg = {
  dir: path.join(ROOT, 'electron'),
  manifestPath: path.join(USER_DATA, 'integrity-manifest.json'),
  statePath: path.join(USER_DATA, 'integrity-state.json'),
  retryDelayMs: 1
};
integrity.generateManifest(cfg);
const origConfigure = integrity.configure;
integrity.configure = function () { return origConfigure.call(this, cfg); };

const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electron; return origLoad.apply(this, arguments); };
const { createRequire } = Module;
const req = createRequire(import.meta.url);
req(path.join(ROOT, 'electron', 'main.cjs'));
// بديل Electron بيفضل مثبّت: db.cjs بيتحمّل كسول (lazy) من getDb() بعد الإقلاع
const db = req(path.join(ROOT, 'electron', 'db.cjs'));

let passed = 0, failed = 0;
function test(name, fn) {
  // ١١ ديسمبر (كسر المدقق): كان بيعمل `fn()` بلا انتظار، فنداء `test('…', async () => …)`
  // طبع ✓ والتأكيد جوّاه ما اتنفذش — «١٥ ناجح · ٠ فاشل» وحارس مش شايف حاجة. الغلاف بقى
  // يرفض أي callback بيرجّع Promise بدل ما يعدّيه، وبيستخدم `testAsync` لما الجسم async.
  let out;
  try { out = fn(); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); return; }
  if (out && typeof out.then === 'function') {
    failed++;
    console.log('  ✗ ' + name + '\n      جسم async في غلاف متزامن — استخدم testAsync و await');
    out.catch(() => {});
    return;
  }
  console.log('  ✓ ' + name); passed++;
}
async function testAsync(name, fn) {
  try { await fn(); console.log('  ✓ ' + name); passed++; }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e)); }
}
process.on('exit', () => {
  for (const d of [USER_DATA, OUT_DIR]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
});

const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/**
 * ١١ ديسمبر (قارئ A): القايمة كانت مكتوبة بالإيد — مسار تصدير تاسع ما كانش هيتشاف.
 * القايمة بقت **مشتقة من `main.cjs` نفسه**: كل معالج فيه أي نداء بيطلّع ملف/بيانات.
 * والقايمة المكتوبة بالإيد باقية كمرجع للمقارنة — لو الاتنين اختلفوا، الحارس بيقع.
 */
const EXPORT_SIGNS = /printToPDF|writeFileSync|writeFile\(|showSaveDialog|createBackupArchive|exportJson|buildReportHtml|exportTo/;

function handlerBodies(src) {
  const out = new Map();
  // AGP-157: القنوات بقت تتسجل بالغلاف `handle('name', …)` اللي بيتحقق من إطار المرسل، مش
  // `ipcMain.handle(...)`. الحارس كان بيقرا الشكل القديم بس، فباقي القنوات كانت بتظهر «مش
  // محمية» وهي محمية — القايمة بقت من مصدر واحد: الشكلين.
  const marks = [...src.matchAll(/(?:ipcMain\.)?handle\('([^']+)'/g)];
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index;
    const end = i + 1 < marks.length ? marks[i + 1].index : src.length;
    out.set(marks[i][1], src.slice(start, end));
  }
  return out;
}

const MAIN_SRC = readSrc('electron/main.cjs');
// `save-file-dialog` بيظهر هنا لأنه بينادي `dialog.showSaveDialog` — بس **مش مسار تصدير**:
// بيرجّع مسار بس، ومفيش بايت واحد بيعدّي منه، والشاشة مش بتستخدمه أصلاً (مقيس: صفر نداء في `src`).
// استثناؤه **مش سكوت**: التأكيد اللي تحته بيتأكد إنه ما بيكتبش حاجة — لو بقى بيكتب، الحارس بيقع.
const NOT_AN_EXPORT = new Set(['save-file-dialog']);

const DERIVED_EXPORT_HANDLERS = [...handlerBodies(MAIN_SRC)]
  .filter(([name, body]) => !NOT_AN_EXPORT.has(name) && EXPORT_SIGNS.test(body))
  .map(([name]) => name);

const EXPORT_HANDLERS = [
  'db-export-json', 'db-export-json-file', 'print-to-pdf', 'print-html-report', 'export-html-to-pdf',
  'backup-export-archive', 'backup-run-now', 'ai-query-stock-movements', 'ai-query-audit-logs', 'save-report-binary'
];

/** يرجّع { success:false, licenseReadOnly:true } لأي مسار بيطلّع بيانات. */
function refusalOf(r) {
  return r && r.success === false && r.licenseReadOnly === true;
}

console.log('\n=== A2/A11: الاستخدام مقفول والتصدير مفتوح · صفحة الإعدادات شغالة · التفعيل من جوّه ===\n');

// ── الحالة: تجربة منتهية (٤٠ يوم على trial_start)
const h = db.initDatabase();
h.prepare("UPDATE license SET activated=0, type='trial', expires_at=NULL, activated_at=NULL, license_code='' WHERE id=1").run();
const started = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
h.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('trial_start', ?)").run(started);

const gateLocked = db.licenseGate();
console.log(`  الحالة المقاسة: state=${gateLocked.state} canWrite=${gateLocked.canWrite} locked=${gateLocked.locked}`);

test('أ-قايمة: قايمة مسارات التصدير في الحارس = اللي في main.cjs، مش مكتوبة بالإيد', () => {
  const missing = DERIVED_EXPORT_HANDLERS.filter((h2) => !EXPORT_HANDLERS.includes(h2));
  assert.deepEqual(missing, [], 'مسارات تصدير في main.cjs مش في الحارس: ' + missing.join(' · '));
  // الاتجاه التاني مش «تساوي عدّاد»: الحارس بيراقب كمان مسارات بترجّع بيانات للشاشة/المساعد
  // مش بتحفظ ملف (`backup-run-now` بينده الحفظ من جوه دالة، و`ai-query-*` بترجّع للمساعد).
  // فالمطلوب فيهم إنهم **كمان** يمرّوا من الحارس — وده اللي بيتأكد هنا.
  const bodies = handlerBodies(MAIN_SRC);
  const extra = EXPORT_HANDLERS.filter((h2) => !DERIVED_EXPORT_HANDLERS.includes(h2));
  const extraUnguarded = extra.filter((h2) => !/license(Export|Use)Refusal\(\)/.test(bodies.get(h2) || ''));
  assert.deepEqual(extraUnguarded, [], 'مسارات في الحارس مش تصدير ومش محمية: ' + extraUnguarded.join(' · '));
  assert.ok(DERIVED_EXPORT_HANDLERS.length >= 5,
    'الاشتقاق بقى شايف مسارات قليلة أوي — يمكن التوقيع اتغيّر: ' + DERIVED_EXPORT_HANDLERS.join(' · '));
});

test('أ-قايمة-٣: `save-file-dialog` لسه مش بيكتب — الاستثناء سليم', () => {
  const body = handlerBodies(MAIN_SRC).get('save-file-dialog') || '';
  assert.equal(body !== '', true, 'الهاندلر اختفى — راجع الاستثناء');
  assert.equal(/writeFileSync|writeFile\(|createWriteStream|printToPDF/.test(body), false,
    'save-file-dialog بقى بيكتب ملف — يبقى مسار تصدير ولازم يمرّ من الحارس');
});

test('أ-قايمة-٢: كل مسار تصدير في main.cjs بينادي الحارس نفسه (مش الشاشة)', () => {
  const bodies = handlerBodies(MAIN_SRC);
  const unguarded = DERIVED_EXPORT_HANDLERS.filter((h2) => !/licenseExportRefusal\(\)/.test(bodies.get(h2) || ''));
  assert.deepEqual(unguarded, [], 'مسار تصدير بلا حارس في العملية الرئيسية: ' + unguarded.join(' · '));
});

test('أ-٠: الترخيص المنتهي = مقفول (وهو نفس شرط شاشة القفل)', () => {
  assert.equal(gateLocked.locked, true, 'licenseGate ما اعتبرهوش مقفول: ' + JSON.stringify(gateLocked));
  assert.equal(gateLocked.state, 'expired');
});

// ── أ) التصدير مفتوح وهو مقفول، والمساعد (استخدام) مرفوض
for (const name of EXPORT_HANDLERS) {
  const isAi = name.startsWith('ai-query-');
  await testAsync(`أ-${name}: ${isAi ? 'بيرفض بقفل الاستخدام' : 'التصدير مفتوح'} وهو مقفول`, async () => {
    assert.equal(typeof handlers[name], 'function', 'الهاندلر ' + name + ' مش مسجّل');
    const r = await handlers[name]({}, {});
    if (isAi) assert.ok(refusalOf(r), 'رجع: ' + JSON.stringify(r).slice(0, 300));
    else assert.equal(refusalOf(r), false, 'اترفض بقفل الترخيص: ' + JSON.stringify(r).slice(0, 300));
  });
}

await testAsync('أ-بيانات: تصدير JSON وهو مقفول بيرجّع بيانات العميل فعلاً', async () => {
  const r = await handlers['db-export-json']({});
  assert.equal(r && r.success, true, JSON.stringify(r).slice(0, 300));
  assert.ok(/customers|invoices|products/.test(JSON.stringify(r)), 'التصدير فاضي');
  assert.equal(gateLocked.canBackupExport, true);
});

// ── ب) صفحة الإعدادات فاتحة وشغالة، وقسم التصدير مش موجود
const appSrc = readSrc('src/App.tsx');
const settingsSrc = readSrc('src/pages/Settings.tsx').replaceAll('\r\n', '\n');

test('ب-١: شاشة القفل ما بتمنعش /settings (الحكم: الصفحة تفضل تعمل)', () => {
  const lines = appSrc.split('\n');
  const idx = lines.findIndex((l) => /location\.pathname\s*!==\s*'\/settings'/.test(l) && l.includes('&&'));
  assert.ok(idx >= 0, 'مفيش استثناء لـ/settings في شرط شاشة القفل');
  // الاستثناء لازم يكون مربوط بقرار قفل ترخيص — مش أي شرط تاني في الملف
  const windowSrc = lines.slice(Math.max(0, idx - 30), idx + 1).join('\n');
  assert.ok(/licenseBlocksWork|locksWorkNow|startupLockDecision|licenseState\s*===/.test(windowSrc),
    'الاستثناء مش مربوط بقرار قفل ترخيص: ' + lines[idx].trim());
  assert.ok(/#\/settings/.test(appSrc), 'شاشة القفل مش بتوصل لصفحة الإعدادات');
});

test('ب-٢: الصفحة بتعرض الترخيص والتصدير فقط لما تقفل — وأقسام التغيير مش موجودة', () => {
  // ١٣ ديسمبر (قرار القائد): كارت الترخيص انتقل **فوق** بلوك «حذف جميع البيانات» عشان العميل
  // المقفول يلاقي التفعيل من غير ما ينزل تحت الأحمر. القياس بقى: كل قسم بيطلّع/بيغيّر بيانات
  // لازم يكون جوه منطقة مقفولة بـ`!licenseLocked` (سواء البلوك الكبير أو البلوك المنفصل اللي
  // اتنقل تحته)، والكارت لازم يكون برّه أي منطقة مقفولة + فوق الأحمر.
  const gatedRegions = [];
  const bigOpen = settingsSrc.indexOf('{!licenseLocked && (<>');
  const bigClose = settingsSrc.indexOf('</>)}', bigOpen);
  assert.ok(bigOpen > 0 && bigClose > bigOpen, 'مفيش بلوك {!licenseLocked && (<> ... </>)}');
  gatedRegions.push(settingsSrc.slice(bigOpen, bigClose));
  const redOpen = settingsSrc.indexOf('{!licenseLocked && (\n      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-red-200');
  if (redOpen > 0) {
    const redClose = settingsSrc.indexOf(')}', settingsSrc.indexOf('</div>', redOpen));
    gatedRegions.push(settingsSrc.slice(redOpen, redClose > redOpen ? redClose : undefined));
  }
  for (const marker of ['بيانات الشركة', '<BackupRestoreSection />', '<AIVoiceSettings />', 'حذف جميع البيانات']) {
    assert.ok(gatedRegions.some((r) => r.includes(marker)), marker + ' مش جوه أي بلوك مقفول (يعني بيظهر وهو مقفول)');
  }
  const cardIdx = settingsSrc.indexOf('data-license-card');
  assert.ok(cardIdx > 0, 'مفيش كارت ترخيص بـdata-license-card');
  for (const r of gatedRegions) {
    const start = settingsSrc.indexOf(r);
    assert.equal(cardIdx >= start && cardIdx < start + r.length, false, 'كارت الترخيص جوه بلوك مقفول');
  }
  assert.ok(settingsSrc.includes('<BackupRestoreSection exportOnly />'), 'التصدير فقط مش ظاهر وهو مقفول');
  assert.ok(cardIdx < settingsSrc.indexOf('حذف جميع البيانات'), 'كارت الترخيص لسه تحت بلوك «حذف جميع البيانات»');
  assert.ok(settingsSrc.slice(cardIdx).includes('<Key className'), 'كارت الترخيص مش ظاهر في الحالة المقفولة');
  assert.ok(/معرّف الجهاز/.test(settingsSrc.slice(cardIdx)), 'معرّف الجهاز مش في الكارت');
  assert.ok(/كود التفعيل/.test(settingsSrc.slice(cardIdx)) || /activateLicenseSecure/.test(settingsSrc.slice(cardIdx)), 'خانة كود التفعيل مش في الكارت');
});

test('ب-٣: شرط القفل في الشاشة وفي الحارس واحد، و`tampered` مش قفل (حكم 21:00)', () => {
  const block = settingsSrc.slice(settingsSrc.indexOf('const licenseState'), settingsSrc.indexOf('useEffect', settingsSrc.indexOf('const licenseState')));
  assert.ok(/'expired'/.test(block), 'expired مش في شرط القفل: ' + block);
  assert.ok(/needs_reactivation/.test(block), 'needs_reactivation مش في شرط القفل');
  assert.equal(/tampered/.test(block), false, 'tampered اتحوّل لقفل — محل مدفوع بيخسر فواتيره');
  assert.ok(/'expired'/.test(dbSrcGate()), 'licenseGate مش بيعتبر expired قفل');
  assert.equal(/tampered/.test(dbSrcGate()), false, 'licenseGate بيعتبر tampered قفل');
});
function dbSrcGate() {
  const src = readSrc('electron/db.cjs');
  const i = src.indexOf('function licenseGate()');
  return src.slice(i, src.indexOf('function computeLicenseSnapshot', i));
}

// ── ج) التفعيل من جوه الصفحة بيفتح البرنامج من غير إعادة تشغيل
await testAsync('ج-١: كود صالح بيتقبل من صفحة الإعدادات والبرنامج بيتفتح في نفس العملية', async () => {
  const machineId = signer.mod.getMachineId();
  const code = signer.sign({ machineId, type: 'PERM' });
  const validate = handlers['license-validate'];
  assert.equal(typeof validate, 'function', 'هاندلر license-validate مش مسجّل');
  const r = await validate({}, code, machineId);
  // رد license-validate الحقيقي: valid/reason/state/persisted — مش success
  assert.equal(r && r.valid, true, 'الكود اترفض: ' + JSON.stringify(r).slice(0, 300));
  assert.equal(r && r.state, 'valid', 'الحالة بعد التفعيل: ' + JSON.stringify(r).slice(0, 200));
  const after = db.licenseGate();
  assert.equal(after.locked, false, 'لسه مقفول بعد التفعيل: ' + JSON.stringify(after));
  const exp = await handlers['db-export-json']({});
  assert.equal(refusalOf(exp), false, 'التصدير لسه مرفوض بعد التفعيل');
  assert.equal(exp && exp.success, true, 'التصدير فشل بعد التفعيل: ' + JSON.stringify(exp).slice(0, 300));
});

console.log('\n  النتيجة: ' + passed + ' ناجح · ' + failed + ' فاشل\n');
process.exit(failed ? 1 : 0);
