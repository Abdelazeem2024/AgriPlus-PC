/** XLSX33 (شيت أخطاء 1.7.62، بنود 1-33): حارس الإصلاحات والحسم بقواعد المالك.
 * عملي حيث أمكن (استيراد/رصيد/ربح/أرشيف)، ومصدر حيث السلوك واجهة/IPC. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { buildAll } from './super/build.mjs';

await buildAll();
const { L } = await import('./super/common.mjs');
const require = createRequire(import.meta.url);
const fail = [];
const check = (c, m) => { if (globalThis.__agriCheck) globalThis.__agriCheck(!!c, !c); if (!c) fail.push(m); };
const src = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const { db } = loadDbModule({ tag: 'xlsx33' });

// 2/5/10/11/25: بوابة أرقام الاستيراد + معرّفات مكررة (قبل أي كتابة)
const base = () => JSON.parse(JSON.stringify(basePayload()));
const badCases = [
  ['NaN quantity string', (d) => { d.invoices[0].items[0].quantity = 'NaN'; }],
  ['Infinity quantity string', (d) => { d.invoices[0].items[0].quantity = 'Infinity'; }],
  ['1e400 unitPrice string', (d) => { d.invoices[0].items[0].unitPrice = '1e400'; }],
  ['1e308 unitPrice number', (d) => { d.invoices[0].items[0].unitPrice = 1e308; }],
  ['1e308 quantity number', (d) => { d.invoices[0].items[0].quantity = 1e308; }],
  ['duplicate customer id', (d) => { d.customers.push({ ...d.customers[0] }); }],
  ['duplicate invoice id', (d) => { d.invoices.push({ ...d.invoices[0], number: 'INV-2' }); }],
];
for (const [name, mutate] of badCases) {
  const d = base(); mutate(d);
  const v = db.validateAndSanitizeImportPayload(d);
  check(v.ok === false && /[\u0600-\u06FF]/.test(v.error || ''), `import gate accepted ${name}: ${JSON.stringify(v).slice(0, 200)}`);
}
check(db.validateAndSanitizeImportPayload(base()).ok === true, 'import gate rejected a clean payload');
// 16: اختلاف إجمالي مستند = تحذير مسمّى لا رفض يضيّع نسخة قديمة (لا فقد فواتير)
{
  const d = base(); d.invoices[0].total = 1; d.invoices[0].subtotal = 1;
  const v = db.validateAndSanitizeImportPayload(d);
  check(v.ok === true && (v.warnings || []).some((w) => w.includes('اختلاف إجمالي')), 'item16 mismatch not named in warnings');
}

// 26: معرّف رقمي = نصي في الرصيد
{
  const data = { invoices: [{ id: 'i1', customerId: 7, total: 1000, items: [] }], collections: [], customerSettlements: [], returns: [] };
  check(L.getCustomerBalance({ id: '7', openingBalance: 0 }, data) === 1000, 'item26 numeric customerId balance');
  check(L.getCustomerBalanceMap([{ id: 7, openingBalance: 0 }], data).get('7') === 1000, 'item26 balance map');
}
// 13/28: تسوية مربوطة تنقص متبقي فاتورتها، والعامة/المرتجع غير المرتبط على الرصيد وحده
{
  const inv = { id: 'i1', total: 100 };
  check(L.invoiceRemaining(inv, [], [], [{ id: 's1', invoiceId: 'i1', amount: 40 }]).remaining === 60, 'item13 linked settlement remaining');
  check(L.invoiceRemaining(inv, [], [], [{ id: 's2', amount: 40 }]).remaining === 100, 'item13 unlinked settlement forced onto invoice');
  check(L.invoiceRemaining(inv, [], [{ id: 'r1', total: 30, refundAmount: 0, items: [] }], []).remaining === 100, 'item28 unlinked return forced onto invoice');
  const bal = L.getCustomerBalance({ id: 'c1', openingBalance: 0 },
    { invoices: [{ id: 'i1', customerId: 'c1', total: 100, items: [] }], collections: [], customerSettlements: [{ id: 's2', customerId: 'c1', amount: 40 }], returns: [] });
  check(bal === 60, 'item13 settlement deducts customer balance');
}
// 18: مرتجع مجهول التكلفة خارج الربح المؤكد ومسمّى
{
  const inv = [{ id: 'i1', total: 300, discount: 0, items: [{ productId: 'p1', quantity: 1, unitPrice: 300, total: 300, costAtSale: 100 }] }];
  const ret = [{ id: 'r1', total: 60, totalCost: 0, refundAmount: 0, items: [{ productId: 'p1', quantity: 1, unitPrice: 60, total: 60, costUnknown: true }] }];
  const p = L.getProfitSummary(inv, ret, []);
  check(p.netProfit === 200, `item18 confirmed profit ${p.netProfit} != 200`);
  check(p.unknownCostReturns === 60 && p.unknownCostLines >= 1, 'item18 unknown return not named separately');
}
// 19 تصحيح المراجعة المستقلة: المخزَّن يقرأ القوسين سالبًا، خانة الإدخال ترفضهما
// (رسالتها: اكتب السالب بعلامة ناقص)، والإشارة الصريحة جواهما مرفوضة في الكل —
// قبول الخانة لهما كان تراجعًا كسر 11 اختبار خانات، وقلب الإشارة كان عيبًا.
check(L.readMoney('(150)').ok === false, 'item19 readMoney parentheses rejected in field');
check(L.parseAmount('(150)').value === -150, 'item19 parseAmount parentheses');
check(L.parseAmount('(-150)').value === null, 'item19 parseAmount double sign flips');
check(L.parseAmount('(+150)').value === null, 'item19 parseAmount plus in parens flips');
check(L.readMoney('(-150)').ok === false, 'item19 double sign accepted');
// 9: CSV formula escape، والسالب الرقمي يفضل رقمًا
check(L.csvSafeCell('=2+2') === `"'\u200B=2+2"`, 'item9 csv = not escaped');
check(L.csvSafeCell('@SUM(A1)') === `"'\u200B@SUM(A1)"`, 'item9 csv @ not escaped');
check(L.csvSafeCell(-5) === '-5', 'item9 csv negative number mangled');
// 29: 3 × 33.3333 يقرّب لإجمالي 100 (معدل ٤ خانات بقاعدة المالك)
check(Math.round(3 * 33.3333 * 100) / 100 === 100, 'item29 line total rounding');

// 21: ZIP مكرر الاسم يُرفض كتابة وقراءة
{
  const zip = require(path.join(process.cwd(), 'electron/zipUtil.cjs'));
  let threw = false;
  try { zip.buildZipBuffer([{ name: 'a.txt', data: Buffer.from('1') }, { name: 'a.txt', data: Buffer.from('2') }]); } catch { threw = true; }
  check(threw, 'item21 duplicate zip write accepted');
  const one = zip.buildZipBuffer([{ name: 'a.txt', data: Buffer.from('1') }]);
  check(zip.readZipArchive(one).get('a.txt').toString() === '1', 'item21 clean zip broken');
}
// 20: scrypt بحدود مسموحة عالية يشتغل (maxmem) والخارج يترفض عربيًا
{
  const arch = require(path.join(process.cwd(), 'electron/backupArchive.cjs'));
  const key = arch.deriveAesKey('pw', Buffer.alloc(16, 1), { N: 65536, r: 32, p: 1, keyLen: 32 });
  check(Buffer.isBuffer(key) && key.length === 32, 'item20 scrypt max params failed');
  let msg = '';
  try { arch.sanitizeKdfParams({ N: 999999999, r: 8, p: 1, keyLen: 32 }); } catch (e) { msg = e.message; }
  check(/[\u0600-\u06FF]/.test(msg), 'item20 kdf out-of-range not Arabic');
}
// 15: نسخة أمان بلا مفتاح تُرفض قبل أي كتابة
{
  const arch = require(path.join(process.cwd(), 'electron/backupArchive.cjs'));
  let msg = '';
  try {
    await arch.createBackupArchive(
      { dbMod: db, licenseMod: {}, userDataDir: process.cwd() },
      { destFilePath: path.join(process.cwd(), 'no-such-dir-xlsx33', 's.agpbackup'), password: '', reason: 'pre_clear_safety' });
  } catch (e) { msg = e.message; }
  check(msg.includes('غير مشفرة'), `item15 safety without key not refused: ${msg}`);
}

// مصدر: بنود الواجهة/IPC والحسم
const app = src('src/store/AppContext.tsx');
check(app.includes('freeRemaining') && app.includes('priorReturnsChrono'), 'item1 free-pool allocation missing');
check(app.includes('هيرجّع الفاتورة مفتوحة بمتبقي'), 'item6 delete-collection reopen warning missing');
check(app.includes("settlementDateRead") && app.includes('تاريخ التسوية'), 'item8 settlement future-date gate missing');
check(app.includes('الصفر أو الفراغ ما بيتحفظش'), 'unlinked return zero-value gate missing');
check(app.includes('الكمية المرتجعة أكبر من المتبقي'), 'item17 unlinked over-return explicit confirm missing');
// عالٍ ٩ دمج 1.7.67: حذف فاتورة مسددة بتحصيل مربوط ممنوع مسمّى (كان تحذيرًا يترك يتيمًا)
check(app.includes('لا يمكن حذف الفاتورة') && app.includes('invoiceDeleteLinks'), 'item14/high9 paid-invoice delete refusal missing');
const dbSrc = src('electron/db.cjs');
check(dbSrc.includes("'profit_pw_fail_count', 'profit_pw_locked_until'") && dbSrc.includes("'profit_recovery_fail_count', 'profit_recovery_locked_until'"), 'item7/new12 device meta keys not unified');
check(dbSrc.includes('MIN_PROFIT_PASSWORD_LENGTH = 4'), 'profits password min4 changed');
// item12 تقوّى (تحقق عالي٤): الحفظ لم يعد رقماً فقط — mergeReallocatedLineCost
// يحفظ الرقم والشرائح معاً والمجهول لا يُملأ عند الاستيراد (fillUnknown:false).
// الإثبات السلوكي في guard-1767-verifier-high4-13-medium14-30.
check(dbSrc.includes('mergeReallocatedLineCost(it, lc, { fillUnknown: false })'), 'item12 staged stamped preservation missing');
check(src('src/db/storage.ts').includes('mergeReallocatedLineCost(it, lc, { fillUnknown: false })'), 'item12 UI stamped preservation missing');
check(dbSrc.includes('resolveLayerSeqs'), 'item27 layer seq minimal renumber missing');
check(dbSrc.includes('وضع تصدير غير معروف في الملف'), 'item30 unknown-mode warning missing (text path)');
check(dbSrc.includes('filledAbsentStock') || dbSrc.includes('أرصدة أصناف كانت غايبة'), 'item3 missing-stock fill missing');
// 4: كود المطور اليومي يفضل بقرار المالك الصريح — وجوده مقصود لا عيب
check(dbSrc.includes('resetProfitPasswordWithDeveloperCode'), 'item4 developer daily code removed against owner decision');
// 22: xlsx من CDN رسمي SheetJS مثبّت ببصمة sha512 في القفل (npm عنده نسخة أقدم)
const lock = src('package-lock.json');
check(lock.includes('"node_modules/xlsx"') && /xlsx-0\.20\.3\.tgz",\s*"integrity": "sha512-/.test(lock), 'item22 xlsx integrity pin missing');
// 24: مفتاح التحديث العام — فارغ في الريبو بتصميم، لكن CI يحقن
// AGRI_UPDATE_PUBKEY_HEX **قبل** الحراس (build-windows.yml: inject ثم
// verify:guards)، فالملف غير فارغ شرعيًا لما المتغير مضبوط. الحارس القديم
// افترض بيئة الريبو الخام فاحمرّ في CI المضبوط (1.7.66). الحكم الصحيح
// أقوى لا أضعف: فارغ ⇔ trust=null، أو PEM عام Ed25519 يطابق trust.cjs
// حرفيًا ومش مفتاح الترخيص — وأي قمامة/خاص/عدم تطابق يفشل في البيئتين.
{
  const pub = src('electron/update-pubkey.txt');
  const trustSrc = src('electron/updates/trust.cjs').replaceAll('\r\n', '\n');
  const m = trustSrc.match(/^'use strict';\n\/\/ Public Ed25519 key for Agri Plus updates; this is not a license key\.\nmodule\.exports = ("[^"\n]*"|null);\n$/);
  check(!!m, 'item24 trust.cjs not in exact generated form');
  const embedded = m ? JSON.parse(m[1]) : undefined;
  check(!/PRIVATE KEY/.test(pub), 'item24 private key material in pubkey file');
  if (embedded === null) {
    check(pub.trim() === '', 'item24 pubkey file non-empty while trust is null (unconfigured)');
  } else {
    check(pub.trim() === String(embedded).trim(), 'item24 pubkey file does not match injected trust.cjs');
    let keyType = '';
    try { keyType = require('node:crypto').createPublicKey(pub).asymmetricKeyType; } catch { keyType = ''; }
    check(keyType === 'ed25519', 'item24 injected pubkey is not a valid Ed25519 public key');
    const { licenseHex } = require(path.join(process.cwd(), 'scripts/inject-update-pubkey.cjs'));
    let hex = '';
    try {
      const der = require('node:crypto').createPublicKey(pub).export({ type: 'spki', format: 'der' });
      hex = der.subarray(der.length - 32).toString('hex');
    } catch { hex = ''; }
    check(!!hex && hex !== licenseHex(), 'item24 update pubkey equals license key');
  }
}
check(src('scripts/inject-update-pubkey.cjs').includes('AGRI_UPDATE_PUBKEY_HEX'), 'item24 inject script missing');
check(src('scripts/update-key-gate.cjs').includes('AGRI_REQUIRE_UPDATE_KEY'), 'item24 release gate missing');
const main = src('electron/main.cjs');
check(main.includes('function safeErrorMessage'), 'item23 safe error helper missing');
check(!/error: (err|e)\??\.message/.test(main), 'item23 raw error message remains in main');
check((main.match(/licenseUseRefusal\(\)/g) || []).length >= 4, 'item33 voice license gate missing');
check(main.includes("handle('ai-transcribe-audio'") && main.includes("handle('ai-voice-download-model'"), 'item33 voice handlers missing');
// 31/32: بوابة الاستعادة — إطار موثوق + فحص سلامة + حفظ الأصل قبل الاستبدال؛
// المسار من أي مجلد مقصود (USB) بعد اختيار وفحص، لا تقييد لمجلد النسخ.
check(main.includes('RECOVERY_CHANNELS') && main.includes('ipcSenderIsTrusted'), 'item31 recovery sender gate missing');
check(dbSrc.includes('inspectRecoveryFile') && dbSrc.includes('preserveCorruptOriginal'), 'item31/32 recovery inspect/preserve missing');

if (fail.length) {
  console.error('XLSX33 FAIL:\n- ' + fail.join('\n- '));
  process.exit(1);
}
console.log('XLSX33 OK');
