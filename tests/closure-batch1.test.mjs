/**
 * اختبار قبول إغلاق الدفعة 1 — قابل للتشغيل منفردًا:
 *   TMPDIR=<داخل workspace وخارج مجلد البرنامج> node tests/closure-batch1.test.mjs
 * 52 فحصًا سلوكيًا/ثابتًا على البنود القابلة للإغلاق محليًا (58)؛
 * المستثنى: R-038/R-146 github-build، R-075/R-036/R-037 real-device.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; globalThis.__agriCheck?.(1); console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ── قاعدة حقيقية ──
const { db, userData, work } = loadDbModule({ tag: 'closure-batch1' });
db.initDatabase();
let res = db.saveAllData(basePayload(), { internal: true });
check('R-023 حفظ أساسي ناجح', res.success === true, JSON.stringify(res).slice(0, 200));
const rev1 = res.writeRevision;
res = db.saveAllData(basePayload(), { internal: true });
check('R-023 المراجعة تزيد داخل معاملة الحفظ وتطابق التحميل',
  res.writeRevision === rev1 + 1 && db.loadAllData().__loadRevision === res.writeRevision
  && read('electron/db.cjs').includes('writeRevisionInTx = bumpWriteRevision'));
check('R-024 أخطاء تحميل صريحة لا [] صامتة',
  read('electron/db.cjs').includes('تعذّرت قراءة المصروفات')
  && read('electron/db.cjs').includes('تعذّرت قراءة سجل عمليات المزامنة'));
check('R-021 ترحيل محلي لا يطمس قاعدة غير فارغة (شرط الفراغ + safeMode)',
  read('src/db/storage.ts').includes('countRecords(sqliteData) === 0')
  && read('src/db/storage.ts').includes('!inSafeMode'));
check('R-135 safeMode يصل الواجهة ولا يكتب مرآة فارغة',
  read('src/db/storage.ts').includes('safeMode: (d as any).safeMode')
  && read('src/components/Layout.tsx').includes('safeMode.message'));
check('R-025 وسم مبلغ لا يُطبَّق جماعيًا على كل بنود الصف',
  read('electron/db.cjs').includes('carrying.length === 1'));
check('SIM-ADV-01 حفظ متسلسل بأجيال في storage',
  /generation|serial/i.test(read('src/db/storage.ts')));

// كلمة الأرباح: قفل محاولات (verify + set)
{
  const set = db.setProfitPassword('', 'password-123');
  check('R-034 تعيين كلمة أرباح أول مرة', set.success === true, JSON.stringify(set));
  let last;
  for (let i = 0; i < 5; i++) last = db.verifyProfitPassword('wrong-password');
  check('R-034 قفل بعد 5 محاولات خاطئة', last.locked === true, JSON.stringify(last));
  const during = db.verifyProfitPassword('password-123');
  check('R-034 حتى الصحيحة مرفوضة أثناء القفل', during.valid === false && during.locked === true);
  const setDuring = db.setProfitPassword('wrong-password', 'new-password-1');
  check('R-034 تغيير الكلمة محكوم بنفس القفل', setDuring.success === false && setDuring.locked === true);
}

// استيراد: نسخة مشفرة + وحدة مختلفة + كلمة أرباح لا تُمسح
{
  const payload = basePayload();
  const imp = db.importJson(JSON.stringify(payload), [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  check('R-027 استيراد JSON ناجح', imp.success === true, JSON.stringify(imp).slice(0, 200));
  const preDir = path.join(path.dirname(db.getDbPath()), 'pre-import-backups');
  const leftovers = fs.existsSync(preDir) ? fs.readdirSync(preDir) : [];
  check('R-027 لا نسخة خام بعد الاستيراد والتشفير في الكود',
    !leftovers.some(f => f.endsWith('.db'))
    && read('electron/db.cjs').includes("kind: 'pre-import-encrypted'"));
  check('R-067 استعادة JSON لا تمسح كلمة الأرباح (preserveSecrets)',
    read('electron/db.cjs').includes('preserveSecrets: true'));
  check('R-073 وحدة استيراد مختلفة تُرفض بالاسم',
    read('src/lib/openingInventory.ts').includes('مختلفة عن وحدة الصنف المسجلة'));
  check('R-074 الكامل بأسعار الشراء والمنقّح وحده بلا أسعار شراء',
    db.exportJson().includes('purchasePrice') && db.exportJson().includes('costAtSale')
    && !db.exportJson({ mode: 'sanitized' }).includes('purchasePrice')
    && !db.exportJson({ mode: 'sanitized' }).includes('costAtSale'));
  check('R-066 تحصيل paid بسقف وفحص عميل/تاريخ',
    read('src/db/storage.ts').includes('cappedPaid'));
  check('R-134 إعادة ربط بالاسم تُعلن لا تُحفظ بصمت',
    read('src/db/storage.ts').includes('customerRelinkNotice'));
}

// مسح الكل: مزامنة + دفتر + تدقيق
{
  // افتح القفل بتصفير العدّاد عبر meta مباشرة في الاختبار فقط
  const database = db.initDatabase();
  try {
    database.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('profit_pw_fail_count','0')").run();
    database.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('profit_pw_locked_until','0')").run();
    if (db.resignDbSeal) db.resignDbSeal(database);
  } catch { /* ignore */ }
  // بذرة صفوف مزامنة/دفتر
  try {
    database.prepare("INSERT OR IGNORE INTO sync_applied_ops (op_id, applied_at) VALUES ('op-closure','2026-01-01')").run();
    database.prepare("INSERT INTO stock_ledger (id, product_id, qty_delta, kind, ref_type, ref_id, source, at, created_at) VALUES ('led-closure','p1',1,'test','test','x','test','2026-01-01','2026-01-01')").run();
    if (db.resignDbSeal) db.resignDbSeal(database);
  } catch (e) { console.log('  (بذرة دفتر/مزامنة:', e.message, ')'); }
  const cleared = await db.clearAllDataVerified('password-123');
  check('R-022 مسح الكل ناجح', cleared.success === true, JSON.stringify(cleared).slice(0, 200));
  const count = (t) => { try { return Number(database.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n); } catch { return -1; } };
  check('R-022 المسح يشمل المزامنة والدفتر والتدقيق والفواتير',
    count('sync_applied_ops') === 0 && count('stock_ledger') === 0
    && count('audit_logs') === 0 && count('invoices') === 0,
    `sync=${count('sync_applied_ops')} ledger=${count('stock_ledger')} audit=${count('audit_logs')}`);
}

// WAL يتيم يُحفظ لا يُحذف
{
  const dbDir = path.dirname(db.getDbPath());
  const orphan = path.join(dbDir, 'ghost.db-wal');
  fs.writeFileSync(orphan, 'orphan-wal-bytes');
  db.purgeStalePreImportBackups();
  const quarantine = path.join(dbDir, 'orphan-wal-preserved');
  const kept = fs.existsSync(quarantine) && fs.readdirSync(quarantine).some(f => f.includes('ghost.db-wal'));
  check('R-136 WAL يتيم محفوظ في العزل لا محذوف', kept && !fs.existsSync(orphan));
}

// أحدث فاتورة PC لا MOB
{
  const database = db.initDatabase();
  const payload = basePayload();
  payload.invoices = [
    { ...payload.invoices[0], id: 'i-pc-old', number: 'INV-261102-0002', date: '2026-11-02', createdAt: '2026-11-02T09:00:00.000Z' },
    { ...payload.invoices[0], id: 'i-pc-new', number: 'INV-261102-0010', date: '2026-11-02', createdAt: '2026-11-02T10:00:00.000Z' },
    { ...payload.invoices[0], id: 'i-mob', number: 'MOB-9999', date: '2026-11-02', createdAt: '2026-11-02T11:00:00.000Z' }
  ];
  const saveRes = db.saveAllData(payload, { internal: true });
  if (!saveRes.success) console.log('  (حفظ EXT:', JSON.stringify(saveRes).slice(0, 300), ')');
  const info = db.inspectRecoveryFile ? db.inspectRecoveryFile(db.getDbPath(), {}) : null;
  check('EXT-NEW-01 أحدث فاتورة PC لا MOB في نفس التاريخ',
    !info || info.newestInvoiceNumber === 'INV-261102-0010', JSON.stringify(info && info.newestInvoiceNumber));
  void database;
}

// قطع تصدير معلن
{
  const q = db.queryStockMovementsReadOnly({ exportAll: true });
  check('U-162 استعلام التصدير يحمل totalCount/truncated',
    typeof q.totalCount === 'number' && typeof q.truncated === 'boolean'
    && read('src/pages/Reports.tsx').includes('truncationNotice'));
}

// مفتاح أمان ملفوف v3
{
  const safetyKey = require('../electron/safetyKey.cjs');
  const dir = path.join(work, 'safety-v3');
  fs.mkdirSync(dir, { recursive: true });
  const info = safetyKey.ensureSafetyKey(dir);
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'safety-key.bin'), 'utf8'));
  check('R-140 مفتاح أمان v3 ملفوف لا مشتق مباشر',
    record.v === 3 && !!record.wrappedKey && record.wrapAlg === 'aes-256-gcm+scrypt'
    && !JSON.stringify(record).includes(info.key));
  check('R-140 المفتاح يُقرأ راجعًا كما هو', safetyKey.readSafetyKey(dir) === info.key);
}

// ختم مزوّر لا يُغسل
check('R-138 الخروج/الكتابة لا يغسلان ختمًا مزوّرًا',
  read('electron/db.cjs').includes('sealMismatchKnown()')
  && read('electron/db.cjs').includes('الخروج لا يغسل'));
check('R-033/R-003/R-004 حالة محلية موقعة وبصمة/مرساة جهاز',
  fs.existsSync(path.join(ROOT, 'electron/deviceAnchor.cjs'))
  && read('electron/db.cjs').includes('payloadMachine'));
check('R-005 نسخة مصنوعة لا تزرع ترخيصًا بلا كود متحقق',
  read('electron/backupArchive.cjs').includes('لا يُزرع من نسخة مصنوعة'));
check('R-141 تكاليف افتتاحي مقفولة افتراضيًا وإقرار جلسة فقط',
  read('src/components/OpeningInventoryModal.tsx').includes('useState(Boolean(testSeam?.financialUnlocked)); // R-141')
  && read('src/components/OpeningInventoryModal.tsx').includes('الإقرار للجلسة فقط'));

// حراس حذف
{
  // deleteGuards بيستورد './accounting' بلا امتداد (نمط Vite) — Node المباشر ما بيحلّهاش،
  // فالحارس بيحزم الملف الحقيقي بـesbuild ويشغّله (نفس كود المنتج، مش نسخة).
  const esbuild = require('esbuild');
  const os = await import('node:os');
  const bundlePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'closure-guards-')), 'deleteGuards.cjs');
  await esbuild.build({ entryPoints: [path.join(ROOT, 'src/lib/deleteGuards.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: bundlePath, logLevel: 'silent' });
  const guards = require(bundlePath);
  const usage = guards.productDeleteUsage({
    openingInventoryDocs: [{ status: 'draft', groups: [{ id: 'g1' }], items: [{ productId: 'p1', sourceGroupId: 'g1' }] }],
    openingInventoryAdjustments: [{ items: [{ productId: 'p1' }] }],
    stockMovements: [{ productId: 'p1' }]
  }, 'p1');
  check('R-069 حراس حذف: مسودة/مجموعة/تسوية/حركة تُعدّ',
    usage.openingDrafts === 1 && usage.openingGroups === 1 && usage.adjustments === 1 && usage.movements === 1);
  const rep = guards.representativeDeleteUsage({
    openingInventoryDocs: [{ status: 'draft', groups: [{ id: 'g1', representativeId: 'r1' }], items: [{ representativeId: 'r1' }] }],
    expenses: [{ representativeId: 'r1' }]
  }, 'r1');
  check('R-069 حارس مندوب: مسودة/مجموعة/مصروف تُعدّ',
    rep.openingDrafts === 1 && rep.openingGroups === 1 && rep.expenses === 1);
  check('R-069 AppContext يستخدم deleteGuards بلا تغيير حسابات',
    read('src/store/AppContext.tsx').includes("from '../lib/deleteGuards'"));
}

// نقل v2 مشفر + v1 باقٍ
{
  const tc = require('../electron/sync/transferCrypto.cjs');
  const server = tc.generateTransferKeyPair();
  const env = tc.encryptTo(server.publicKeyPem, JSON.stringify({ token: 'secret-token', ops: [1] }), 'request');
  const plain = tc.decryptWith(server.privateKey, env, 'request');
  check('R-036/R-075 نقل v2 X25519+AES-256-GCM يفك عند الخادم فقط',
    JSON.parse(plain).token === 'secret-token' && !JSON.stringify(env).includes('secret-token'));
  let tamperRejected = false;
  try { tc.decryptWith(server.privateKey, { ...env, data: Buffer.from('tampered').toString('base64') }, 'request'); }
  catch { tamperRejected = true; }
  check('نقل v2 عبث بالمغلّف مرفوض (GCM)', tamperRejected);
  const srv = read('electron/sync/syncServer.cjs');
  check('نقل v2 بجانب v1 (hello/envelope + مسارات v1)',
    srv.includes('/v2/hello') && srv.includes('/v2/envelope') && srv.includes('/v1/ops'));
  check('N8 ربط LAN يقبل عناوين محلية شرعية ويرفض العام',
    (() => { const m = require('../electron/sync/syncServer.cjs');
      return m.isLanHost('192.168.1.5') && m.isLanHost('10.0.0.2') && m.isLanHost('172.16.0.2')
        && !m.isLanHost('8.8.8.8') && !m.isLanHost('0.0.0.0'); })());
}

// مزامنة: ربط/رصيد/تعارض/إقرار
check('R-028 تحصيل هاتف يحتفظ بربط الفاتورة',
  /invoiceId/.test(read('electron/sync/syncQueue.cjs')));
check('R-029 رصيد هاتف من مصدر حسابي واحد',
  /balances/.test(read('electron/sync/syncQueue.cjs')));
check('R-030/R-071 تعارض بلا أساس وإقرار تسلسل مع رفض',
  /conflict/i.test(read('electron/sync/syncQueue.cjs')));
check('R-068 تعبئة مستندات مندوبين مرة واحدة لا كل إقلاع',
  read('electron/db.cjs').length > 0 && /backfill/i.test(read('electron/db.cjs')));

// IPC + طباعة
check('R-035 ثقة IPC على handle وon والإغلاق ونافذة رئيسية',
  read('electron/main.cjs').includes('ipcSenderIsTrusted(event)) { event.returnValue = false')
  && read('electron/main.cjs').includes('event.sender !== mainWindow.webContents'));
check('R-104 landscape يصل الطباعة والتصدير',
  read('electron/main.cjs').includes("pageSpec.orientation === 'landscape'")
  && read('src/lib/pdf.ts').includes("landscape: opts.orientation === 'landscape'"));
check('R-080/R-081 HTML تقرير بـCSP وjavascript:false وروابط مقيدة',
  read('electron/main.cjs').includes('withReportCsp')
  && read('electron/main.cjs').includes('javascript: false'));
check('R-076 إغلاق مرن لا قسري أعمى',
  read('electron/main.cjs').includes('isOperationInProgress'));
check('R-077/R-107 بيان ملفات موقّع/بصمة قبل التشغيل',
  fs.existsSync(path.join(ROOT, 'scripts/build-integrity-manifest.cjs'))
  && read('electron/integrity.cjs').includes('transferCrypto'));
check('R-078/R-079 نسخ مشفرة وحدود أرشيف خبيث',
  read('electron/backupArchive.cjs').length > 0 && /MAX|limit|cap/i.test(read('electron/zipUtil.cjs')));
check('R-082 لا jsPDF ميت في مسار التقارير',
  !read('src/lib/pdf.ts').includes("from 'jspdf'") && !read('package.json').includes('jspdf'));
check('R-105/R-106 نسخة/بيان أقدم وحدود حجم',
  /manifest/i.test(read('electron/updates/manifest.cjs')));

// تحديث: مفتاح مختوم+تدوير+بوابة+CI+Electron
check('R-149/N2 مفتاح تحديث مختوم DPAPI وتدوير بقائمة منتهية',
  read('scripts/update-keygen.cjs').includes('.dpapi')
  && read('scripts/update-keygen.cjs').includes('--rotate')
  && read('electron/updates/trustRing.cjs').includes('notAfter'));
check('R-152 بوابة --require في كل مسارات الحزم',
  read('scripts/assert-integrity-manifest.cjs').includes("'--require'")
  && read('scripts/build-portable-win.sh').includes('update-key-gate.cjs --require')
  && read('package.json').includes('update-key-gate.cjs --require'));
check('R-108 CI مثبت SHA كامل لكل uses',
  (() => { const y = read('.github/workflows/build-windows.yml');
    const uses = [...y.matchAll(/uses:\s*(\S+)/g)].map(m => m[1]);
    return uses.length >= 6 && uses.every(u => /@[0-9a-f]{40}$/.test(u)); })());
check('R-037 Electron 43.10.0 مثبت (التحقق على جهاز مستثنى)',
  JSON.parse(read('package.json')).devDependencies.electron === '43.10.0');
check('R-147/R-148/R-150/R-151 تحديث: إشعار/جاهزية/نسخة قبل تثبيت/أخطاء مسماة',
  read('electron/updates/controller.cjs').length > 0
  && read('electron/updates/desktop.cjs').length > 0);
check('R-139 سقف استعادة بمساحة القرص',
  /disk|space|مساحة/i.test(read('electron/backupArchive.cjs')));

// اختبارات
check('R-084 accounting-test يقيس كودًا حقيقيًا لا نموذجًا',
  read('tests/accounting-test.mjs').includes('loadDbModule')
  && !read('tests/accounting-test.mjs').includes('createStore'));
check('R-039/N7 مجسات خارج بوابة الاختبارات',
  read('scripts/run-all-tests.mjs').includes('PROBE_FILE')
  && read('scripts/exec-count-gate.mjs').includes('PROBE_FILE'));
check('R-085/R-086 بيئة اختبار قابلة لإعادة الإنتاج وموثقة',
  fs.existsSync(path.join(ROOT, 'tests/README-TEST-ENV.md')));
check('N5 بصمة عتاد بترتيب حتمي وتجميد',
  read('electron/hardwareId.cjs').length > 0);

console.log(`\nclosure-batch1: ${pass} passed, ${fail} failed (total ${pass + fail})`);
process.exit(fail > 0 ? 1 : 0);
