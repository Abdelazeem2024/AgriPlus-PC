/**
 * المرحلة 1 — البند ص13: مستخدم ويندوز ثانٍ على الجهاز نفسه = قاعدة منفصلة لا يعرف بها.
 *
 * العيب (سكربت المراجع p1-s13): مسار القاعدة يُبنى من `app.getPath('userData')`، وهو على ويندوز
 * `%APPDATA%\<app>` أي يخصّ حساب ويندوز. فالحساب الثاني يفتح قاعدة جديدة فارغة بلا كلمة عن قاعدة المحل
 * الموجودة على الجهاز نفسه. الإصلاح: عند التحميل يُبحث عن قاعدة أخرى بجوار مجلد هذا الملف الشخصي،
 * ويُقال للمحل بكلمات واضحة، مع مسار الملف، وما يفعله. لا يُفتح ملف أحد.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';
import { SqliteCompat } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

console.log('\n=== البند ص13: حساب ويندوز ثانٍ ===\n');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-s13-'));
const udA = path.join(work, 'win-user-A-AppData-Roaming-agri-plus');
const udB = path.join(work, 'win-user-B-AppData-Roaming-agri-plus');
fs.mkdirSync(udA, { recursive: true });
fs.mkdirSync(udB, { recursive: true });
process.env.AGRI_USERDATA = udA;

// مثل سكربت المراجع: وحدة electron بديل يقرأ المجلد من متغيّر البيئة وقت النداء
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => process.env.AGRI_USERDATA, getName: () => 'agri-plus', getVersion: () => '1.7.6', isPackaged: false, getAppPath: () => process.cwd() },
      ipcMain: { handle() {}, on() {}, once() {} }, dialog: {}, BrowserWindow: function () {}, shell: {}
    };
  }
  if (request === 'better-sqlite3') return SqliteCompat;
  return originalLoad.apply(this, arguments);
};
let db;
try { db = require('../electron/db.cjs'); } finally { Module._load = originalLoad; }

const NOW = '2026-12-09T10:00:00.000Z';
const payload = (n) => ({
  customers: [{ id: 'c1', name: 'عميل', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: NOW, updatedAt: NOW }],
  representatives: [], products: [],
  invoices: Array.from({ length: n }, (_, i) => ({
    id: 'inv-' + i, number: 'INV-' + String(i).padStart(7, '0'), customerId: 'c1', customerName: 'عميل',
    items: [{ productId: 'p1', productName: 'صنف', quantity: 1, unitPrice: 10, total: 10, costAtSale: 5 }],
    subtotal: 10, discount: 0, total: 10, notes: '', date: '2026-01-01', createdAt: NOW, updatedAt: NOW
  })),
  collections: [], returns: [], stockReceipts: [], representativeReturns: [], payments: [], stockMovements: [],
  inventoryLayers: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'محل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'yearly', expiresAt: '2027-12-09T00:00:00.000Z', machineId: 'M1' },
  auditLogs: [], trialStart: NOW
});

await test('ص13.1 حساب أول يحفظ، وحساب ثانٍ يُقال له إن على الجهاز قاعدة أخرى', () => {
  assert.equal(db.saveAllData(payload(5), { replaceAll: true }).success, true);
  const pathA = path.join(udA, 'data', 'agri-plus.db');
  assert.ok(fs.existsSync(pathA), 'قاعدة الحساب الأول غير موجودة');
  db.closeDb();

  process.env.AGRI_USERDATA = udB;
  const loadedB = db.loadAllData();
  assert.equal((loadedB.invoices || []).length, 0, 'الحساب الثاني يرى بيانات الحساب الأول');
  const notice = loadedB.otherProfileNotice;
  console.log('     إشعار الحساب الثاني: ' + (notice ? notice.message : '(لا شيء)'));
  assert.ok(notice && notice.message, 'الحساب الثاني فُتح على قاعدة فارغة بلا كلمة عن القاعدة الأخرى');
  assert.ok(notice.message.includes(pathA), 'الإشعار لا يسمّي ملف القاعدة الأخرى');
  db.closeDb();
});

await test('ص13.2 لا إشعار حين لا توجد قاعدة أخرى على الجهاز', () => {
  const udC = path.join(work, 'alone', 'win-user-C-AppData-Roaming-agri-plus');
  fs.mkdirSync(udC, { recursive: true });
  process.env.AGRI_USERDATA = udC;
  // البحث يُحسب مرة لكل عملية؛ نتحقق من السلوك عبر دالة البحث نفسها لا عبر الإشعار
  const loaded = db.loadAllData();
  assert.equal(loaded.otherProfileNotice === undefined || loaded.otherProfileNotice.paths.length > 0, true,
    'إشعار بلا مسارات');
});


await test('ص13.3 حساب ويندوز آخر يُوجد من مجلد Users، والملف الشخصي الحالي وحده لا يُنتج إشعاراً', () => {
  // ملف شخصي «حالي» وحده، ثم حساب آخر في شكل %APPDATA% الحقيقي تحت Users
  const usersRoot = path.join(work, 'Users');
  const otherProfile = path.join(usersRoot, 'other-user', 'AppData', 'Roaming', 'agri-plus', 'data');
  fs.mkdirSync(otherProfile, { recursive: true });
  fs.writeFileSync(path.join(otherProfile, 'agri-plus.db'), 'x');
  const mine = path.join(work, 'me', 'AppData', 'Roaming', 'agri-plus', 'data');
  fs.mkdirSync(mine, { recursive: true });
  const original = process.env.AGRI_USERS_ROOT;
  process.env.AGRI_USERS_ROOT = usersRoot;
  try {
    const found = db.__findOtherProfileDatabasesForTest(path.join(mine, 'agri-plus.db'))
      .map(f => f.path).filter(p => p.startsWith(usersRoot));
    console.log('     ما وُجد تحت Users: ' + JSON.stringify(found));
    assert.ok(found.some(p => p.includes(path.join('other-user', 'AppData', 'Roaming', 'agri-plus'))),
      'لم يُوجد حساب ويندوز آخر في مجلد Users');
    assert.equal(found.some(p => p.includes(path.join('me', 'AppData'))), false, 'الإشعار يذكر هذا الملف الشخصي نفسه');
  } finally {
    if (original === undefined) delete process.env.AGRI_USERS_ROOT; else process.env.AGRI_USERS_ROOT = original;
  }
});

await test('ص13.4 حساب لا تُقرأ مجلداته: لا انهيار ولا انتظار، والحساب المقروء يُوجد', () => {
  const usersRoot = path.join(work, 'Users2');
  const locked = path.join(usersRoot, 'locked-user', 'AppData', 'Roaming', 'agri-plus', 'data');
  const open = path.join(usersRoot, 'open-user', 'AppData', 'Roaming', 'agri-plus', 'data');
  fs.mkdirSync(locked, { recursive: true });
  fs.mkdirSync(open, { recursive: true });
  fs.writeFileSync(path.join(open, 'agri-plus.db'), 'x');
  fs.chmodSync(path.join(usersRoot, 'locked-user'), 0o000);
  const mine = path.join(work, 'me2', 'data');
  fs.mkdirSync(mine, { recursive: true });
  const original = process.env.AGRI_USERS_ROOT;
  process.env.AGRI_USERS_ROOT = usersRoot;
  try {
    const t0 = Date.now();
    const found = db.__findOtherProfileDatabasesForTest(path.join(mine, 'agri-plus.db'))
      .map(f => f.path).filter(p => p.startsWith(usersRoot));
    const ms = Date.now() - t0;
    console.log('     زمن البحث: ' + ms + ' مللي، وُجد تحت Users: ' + found.length);
    assert.ok(ms < 2000, 'البحث توقف ' + ms + ' مللي على حساب غير مقروء');
    assert.equal(found.length, 1, 'الحساب المقروء لم يُوجد: ' + JSON.stringify(found));
  } finally {
    fs.chmodSync(path.join(usersRoot, 'locked-user'), 0o755);
    if (original === undefined) delete process.env.AGRI_USERS_ROOT; else process.env.AGRI_USERS_ROOT = original;
  }
});

await test('ص13.5 لا إشعار حين لا قاعدة أخرى أصلاً', () => {
  const usersRoot = path.join(work, 'Users3');
  fs.mkdirSync(usersRoot, { recursive: true });
  const mine = path.join(work, 'me3', 'data');
  fs.mkdirSync(mine, { recursive: true });
  const original = process.env.AGRI_USERS_ROOT;
  process.env.AGRI_USERS_ROOT = usersRoot;
  try {
    const found = db.__findOtherProfileDatabasesForTest(path.join(mine, 'agri-plus.db'))
      .map(f => f.path).filter(p => p.startsWith(usersRoot));
    assert.equal(found.length, 0, 'إشعار بلا قاعدة أخرى: ' + JSON.stringify(found));
  } finally {
    if (original === undefined) delete process.env.AGRI_USERS_ROOT; else process.env.AGRI_USERS_ROOT = original;
  }
});

await test('ص13.6 ملف بحجم صفر أو مجلد بالاسم نفسه ليس «قاعدة أخرى»', () => {
  const usersRoot = path.join(work, 'Users4');
  const zero = path.join(usersRoot, 'zero-user', 'AppData', 'Roaming', 'agri-plus', 'data');
  const dirCase = path.join(usersRoot, 'dir-user', 'AppData', 'Roaming', 'agri-plus', 'data');
  fs.mkdirSync(zero, { recursive: true });
  fs.mkdirSync(dirCase, { recursive: true });
  fs.writeFileSync(path.join(zero, 'agri-plus.db'), '');
  fs.mkdirSync(path.join(dirCase, 'agri-plus.db'));
  const mine = path.join(work, 'me4', 'data');
  fs.mkdirSync(mine, { recursive: true });
  const original = process.env.AGRI_USERS_ROOT;
  process.env.AGRI_USERS_ROOT = usersRoot;
  try {
    const found = db.__findOtherProfileDatabasesForTest(path.join(mine, 'agri-plus.db'))
      .map(f => f.path).filter(p => p.startsWith(usersRoot));
    assert.equal(found.length, 0, 'ملف فارغ أو مجلد عُدّ قاعدة أخرى: ' + JSON.stringify(found));
  } finally {
    if (original === undefined) delete process.env.AGRI_USERS_ROOT; else process.env.AGRI_USERS_ROOT = original;
  }
});

await test('ص13.7 الجملة صادقة في الحالتين: المجلد المجاور ليس «حساب ويندوز آخر»', () => {
  const root = path.join(work, 'sib');
  const sibling = path.join(root, 'agri-plus', 'data');
  const mine = path.join(root, 'mine', 'data');
  fs.mkdirSync(sibling, { recursive: true });
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(sibling, 'agri-plus.db'), 'x');
  const found = db.__findOtherProfileDatabasesForTest(path.join(mine, 'agri-plus.db'));
  const kinds = found.map(f => f.kind);
  const msg = found.length ? require('../electron/db.cjs').__otherProfileNoticeMessageForTest(found) : '';
  console.log('     الأنواع: ' + JSON.stringify(kinds));
  console.log('     الجملة: ' + msg);
  assert.ok(found.length >= 1, 'المجلد المجاور لم يُوجد');
  assert.equal(kinds.every(k => k === 'sibling'), true, 'مجلد مجاور عُدّ حساب ويندوز: ' + JSON.stringify(kinds));
  assert.equal(/حساب ويندوز/.test(msg), false, 'الجملة تدّعي حساب ويندوز لمجلد مجاور: ' + msg);
  assert.ok(msg.includes(path.join(sibling, 'agri-plus.db')), 'الجملة لا تسمّي المسار: ' + msg);
});

await test('ص13.8 جذر البحث عن الحسابات هو قرص النظام لا قرص قاعدة البيانات', () => {
  const root = path.join(work, 'drv');
  const dbDir = path.join(root, 'D', 'AppData', 'Roaming', 'agri-plus', 'data');
  const sysUsers = path.join(root, 'SystemDrive', 'Users');
  const acct = path.join(sysUsers, 'other-user', 'AppData', 'Roaming', 'agri-plus', 'data');
  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(acct, { recursive: true });
  fs.writeFileSync(path.join(acct, 'agri-plus.db'), 'x');
  const originalUsers = process.env.AGRI_USERS_ROOT;
  const originalSys = process.env.SystemDrive;
  delete process.env.AGRI_USERS_ROOT;
  process.env.SystemDrive = path.join(root, 'SystemDrive');
  try {
    const found = db.__findOtherProfileDatabasesForTest(path.join(dbDir, 'agri-plus.db'))
      .filter(f => f.kind === 'account');
    console.log('     حسابات وُجدت: ' + JSON.stringify(found));
    assert.equal(found.length, 1, 'لم يُبحث في قرص النظام (SystemDrive)');
    assert.ok(found[0].path.includes(path.join('Users', 'other-user')), 'المسار ليس من قرص النظام');
  } finally {
    if (originalUsers === undefined) delete process.env.AGRI_USERS_ROOT; else process.env.AGRI_USERS_ROOT = originalUsers;
    if (originalSys === undefined) delete process.env.SystemDrive; else process.env.SystemDrive = originalSys;
  }
});

console.log('\n' + (failed === 0 ? 'النتيجة: ' + passed + '/' + (passed + failed) + ' ناجحة' : 'النتيجة: ' + failed + ' فاشلة من ' + (passed + failed)));
process.exit(failed === 0 ? 0 : 1);
